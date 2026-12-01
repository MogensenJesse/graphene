// src/lib/sync/engine.test.ts
// The engine over an in-memory server and in-memory vaults, including a randomised run of several devices.
import assert from "node:assert/strict";
import { test } from "vitest";
import { type SyncDeps, SyncIncomplete, sha256, syncVault } from "./engine";
import {
  imagesOf,
  type NotePayload,
  normalizePayload,
  noteJson,
  parseNotePayload,
  trashedPayload,
} from "./payload";
import type {
  Change,
  DocKind,
  LocalDoc,
  LocalStore,
  PushResult,
  Remote,
  RemoteDoc,
  SyncState,
} from "./types";

// ── Fakes ───────────────────────────────────────────────────────────────────────────────────────────────────────────────────

/** The server: the same rules as server/migrations/001_sync.sql (revision check, seq, kept old revisions, tombstones). */
class FakeServer {
  docs = new Map<string, RemoteDoc>();
  revs = new Map<string, string>();
  blobs = new Map<string, string>();
  seq = 0;
  /** Runs before a push is applied: a test uses it to make another device get there first. */
  beforePush?: () => void;
  /** Makes the next push land on the server but fail for the caller, like a lost answer. */
  loseNextAnswer = false;
  pageSize = 3;

  remote(): Remote {
    return {
      pull: async (since) => {
        const all = [...this.docs.values()]
          .filter((d) => d.seq > since)
          .sort((a, b) => a.seq - b.seq);
        return {
          docs: all.slice(0, this.pageSize),
          more: all.length > this.pageSize,
        };
      },
      push: async (changes: Change[]): Promise<PushResult> => {
        this.beforePush?.();
        this.beforePush = undefined;
        const res: PushResult = { accepted: [], conflicts: [] };
        for (const c of changes) {
          const d = this.docs.get(c.id);
          if (!d || d.rev === c.base_rev) {
            if (d) this.revs.set(`${c.id}@${d.rev}`, d.payload);
            const rev = d ? d.rev + 1 : 1;
            this.docs.set(c.id, {
              id: c.id,
              kind: c.kind,
              rev,
              seq: ++this.seq,
              deleted: c.deleted,
              payload: c.payload,
            });
            res.accepted.push({ id: c.id, rev, seq: this.seq });
          } else res.conflicts.push({ id: c.id });
        }
        if (this.loseNextAnswer) {
          this.loseNextAnswer = false;
          throw new Error("network");
        }
        return res;
      },
      getRev: async (id, rev) => {
        const d = this.docs.get(id);
        return d && d.rev === rev
          ? d.payload
          : (this.revs.get(`${id}@${rev}`) ?? null);
      },
      missingBlobs: async (names) => names.filter((n) => !this.blobs.has(n)),
      putBlob: async (n, data) => {
        if (!this.blobs.has(n)) this.blobs.set(n, data);
      },
      getBlob: async (n) => this.blobs.get(n) ?? null,
    };
  }
}

/** A vault in memory. `state` is what the device keeps between rounds. */
class FakeVault implements LocalStore {
  docs = new Map<string, LocalDoc>();
  images = new Map<string, string>();
  state: SyncState = { scope: "s", cursor: 0, docs: {} };
  writes: string[] = [];

  async changes(state: SyncState, hash: (p: string) => Promise<string>) {
    const changed: LocalDoc[] = [];
    for (const d of this.docs.values())
      if ((await hash(d.payload)) !== state.docs[d.id]?.hash) changed.push(d);
    const gone = Object.entries(state.docs)
      .filter(([id, s]) => s.hash !== "" && !this.docs.has(id))
      .map(([id, s]) => ({ id, kind: s.kind }));
    return { changed, gone };
  }
  async read(id: string) {
    return this.docs.get(id) ?? null;
  }
  async write(doc: LocalDoc) {
    const payload = this.normalize(doc.kind, doc.payload);
    this.docs.set(doc.id, { ...doc, payload });
    this.writes.push(doc.id);
    return payload;
  }
  async remove(id: string) {
    this.docs.delete(id);
  }
  normalize = normalizePayload;
  imagesIn = imagesOf;
  async readImage(n: string) {
    return this.images.get(n) ?? null;
  }
  async hasImage(n: string) {
    return this.images.has(n);
  }
  async writeImage(n: string, d: string) {
    this.images.set(n, d);
  }
  async save() {}

  // helpers for the tests
  put(id: string, p: Partial<NotePayload> = {}, kind: DocKind = "note") {
    const base: NotePayload = {
      title: id,
      folderId: null,
      body: "",
      createdAt: "c",
      updatedAt: "u",
      ...p,
    };
    this.docs.set(id, { id, kind, payload: noteJson(base) });
  }
  note(id: string): NotePayload {
    const d = this.docs.get(id);
    const p = d && parseNotePayload(d.payload);
    assert.ok(p, `no note ${id}`);
    return p;
  }
  edit(id: string, fn: (p: NotePayload) => NotePayload) {
    this.docs.set(id, {
      id,
      kind: "note",
      payload: noteJson(fn(this.note(id))),
    });
  }
}

let copyCounter = 0;
const newId = () => `copy${++copyCounter}`;

function device(server: FakeServer) {
  const v = new FakeVault();
  const deps: SyncDeps = { remote: server.remote(), local: v, newId };
  return { v, sync: () => syncVault(deps, v.state) };
}

// ── Scenarios ───────────────────────────────────────────────────────────────────────────────────────────────────────────────

test("a vault goes up from one device and comes down on another, paged", async () => {
  const server = new FakeServer();
  const a = device(server);
  const b = device(server);
  for (const id of ["n1", "n2", "n3", "n4", "n5"])
    a.v.put(id, { body: `text ${id}` });
  assert.equal((await a.sync()).pushed, 5);
  assert.equal((await b.sync()).pulled, 5); // two pages of three
  assert.deepEqual([...b.v.docs.keys()].sort(), ["n1", "n2", "n3", "n4", "n5"]);
  assert.equal(b.v.note("n4").body, "text n4");
  // nothing left to do on either side
  assert.deepEqual(await a.sync(), {
    pulled: 5,
    pushed: 0,
    merged: 0,
    copies: 0,
  });
  assert.equal((await b.sync()).pushed, 0);
});

test("an edit travels both ways and nothing echoes back", async () => {
  const server = new FakeServer();
  const a = device(server);
  const b = device(server);
  a.v.put("n1", { body: "one" });
  await a.sync();
  await b.sync();
  b.v.edit("n1", (p) => ({ ...p, body: "one\ntwo", updatedAt: "u2" }));
  await b.sync();
  await a.sync();
  assert.equal(a.v.note("n1").body, "one\ntwo");
  assert.equal(server.seq, 2); // the pull of an own push wrote nothing new
});

test("edits to different lines of one note merge; the same line leaves a conflict copy", async () => {
  const server = new FakeServer();
  const a = device(server);
  const b = device(server);
  a.v.put("n1", { body: "1\n2\n3\n4\n5\n6" });
  await a.sync();
  await b.sync();
  a.v.edit("n1", (p) => ({ ...p, body: "A\n2\n3\n4\n5\n6" }));
  b.v.edit("n1", (p) => ({ ...p, body: "1\n2\n3\n4\n5\nB" }));
  await a.sync();
  const r = await b.sync();
  assert.equal(r.merged, 1);
  assert.equal(r.copies, 0);
  assert.equal(b.v.note("n1").body, "A\n2\n3\n4\n5\nB");
  await a.sync();
  assert.equal(a.v.note("n1").body, "A\n2\n3\n4\n5\nB");

  // now the same line
  a.v.edit("n1", (p) => ({ ...p, body: "A\nfrom a\n3\n4\n5\nB" }));
  b.v.edit("n1", (p) => ({ ...p, body: "A\nfrom b\n3\n4\n5\nB" }));
  await a.sync();
  const r2 = await b.sync();
  assert.equal(r2.copies, 1);
  assert.equal(b.v.note("n1").body, "A\nfrom b\n3\n4\n5\nB"); // this device's text stays
  await a.sync();
  const copies = [...a.v.docs.values()].filter((d) => d.id.startsWith("copy"));
  assert.equal(copies.length, 1);
  assert.equal(
    parseNotePayload(copies[0].payload)?.title,
    "n1 (conflict copy)",
  );
  assert.equal(
    parseNotePayload(copies[0].payload)?.body,
    "A\nfrom a\n3\n4\n5\nB",
  );
  assert.equal(a.v.note("n1").body, "A\nfrom b\n3\n4\n5\nB");
});

test("a delete reaches the other device; a note edited there while it was deleted stays, in the trash", async () => {
  const server = new FakeServer();
  const a = device(server);
  const b = device(server);
  a.v.put("n1", { body: "keep" });
  a.v.put("n2", { body: "old" });
  await a.sync();
  await b.sync();
  a.v.docs.delete("n1");
  a.v.docs.delete("n2");
  await a.sync(); // tombstones
  b.v.edit("n2", (p) => ({ ...p, body: "edited meanwhile" }));
  await b.sync();
  assert.equal(b.v.docs.has("n1"), false);
  assert.equal(b.v.note("n2").trashed, true);
  assert.equal(b.v.note("n2").body, "edited meanwhile");
  await a.sync();
  assert.equal(a.v.note("n2").trashed, true); // and it came back to the first device, in its trash
});

test("deleted here and edited there: the delete wins", async () => {
  const server = new FakeServer();
  const a = device(server);
  const b = device(server);
  a.v.put("n1", { body: "x" });
  await a.sync();
  await b.sync();
  b.v.edit("n1", (p) => ({ ...p, body: "x!" }));
  await b.sync();
  a.v.docs.delete("n1");
  await a.sync();
  assert.equal(a.v.docs.has("n1"), false);
  assert.equal(server.docs.get("n1")?.deleted, true);
  await b.sync();
  assert.equal(b.v.docs.has("n1"), false);
});

test("task lists: a tick on one device and a new task on the other both survive", async () => {
  const server = new FakeServer();
  const a = device(server);
  const b = device(server);
  const task = (id: string, over: object = {}) => ({
    id,
    title: id,
    done: false,
    steps: [],
    createdAt: "c",
    updatedAt: "u",
    ...over,
  });
  const file = (...tasks: object[]) => JSON.stringify({ version: 1, tasks });
  a.v.docs.set("l1", { id: "l1", kind: "tasklist", payload: file(task("t1")) });
  await a.sync();
  await b.sync();
  a.v.docs.set("l1", {
    id: "l1",
    kind: "tasklist",
    payload: file(task("t1", { done: true, updatedAt: "u2" })),
  });
  b.v.docs.set("l1", {
    id: "l1",
    kind: "tasklist",
    payload: file(task("t1"), task("t2")),
  });
  await a.sync();
  await b.sync();
  await a.sync();
  for (const d of [a, b]) {
    const tasks = JSON.parse(d.v.docs.get("l1")?.payload ?? "{}").tasks;
    assert.deepEqual(
      tasks.map((t: { id: string; done: boolean }) => [t.id, t.done]),
      [
        ["t1", true],
        ["t2", false],
      ],
    );
  }
});

test("images go up before the note that uses them, and come down before it is written", async () => {
  const server = new FakeServer();
  const a = device(server);
  const b = device(server);
  a.v.images.set("abcDEF1234.png", "QUJD");
  a.v.put("n1", { body: "![](attachments/abcDEF1234.png)" });
  await a.sync();
  assert.equal(server.blobs.get("abcDEF1234.png"), "QUJD");
  await b.sync();
  assert.equal(b.v.images.get("abcDEF1234.png"), "QUJD");
});

test("a push that lost the race is refused, then merged on the next round of the same call", async () => {
  const server = new FakeServer();
  const a = device(server);
  const b = device(server);
  a.v.put("n1", { body: "1\n2\n3\n4\n5" });
  await a.sync();
  await b.sync();
  a.v.edit("n1", (p) => ({ ...p, body: "A\n2\n3\n4\n5" }));
  b.v.edit("n1", (p) => ({ ...p, body: "1\n2\n3\n4\nB" }));
  // b pulls (nothing new yet), then a gets its change in before b's push arrives
  server.beforePush = () => {
    server.beforePush = undefined;
    void a.sync();
  };
  await b.sync().catch(() => {});
  await a.sync();
  await b.sync();
  await a.sync();
  assert.equal(a.v.note("n1").body, "A\n2\n3\n4\nB");
  assert.equal(b.v.note("n1").body, "A\n2\n3\n4\nB");
});

test("a push whose answer was lost does not become a conflict with itself", async () => {
  const server = new FakeServer();
  const a = device(server);
  a.v.put("n1", { body: "x" });
  server.loseNextAnswer = true;
  await assert.rejects(a.sync(), /network/);
  const r = await a.sync();
  assert.equal(r.copies, 0);
  assert.equal(a.v.docs.size, 1); // no conflict copy of itself
  assert.equal(server.docs.get("n1")?.rev, 1);
});

test("a server that never settles ends the call instead of looping", async () => {
  const server = new FakeServer();
  const a = device(server);
  a.v.put("n1", { body: "x" });
  const real = server.remote();
  const deps: SyncDeps = {
    remote: {
      ...real,
      push: async (c) => ({
        accepted: [],
        conflicts: c.map((x) => ({ id: x.id })),
      }),
    },
    local: a.v,
    newId,
  };
  await assert.rejects(syncVault(deps, a.v.state), SyncIncomplete);
});

test("a payload's normal form is stable, and a hash is", async () => {
  const p = noteJson({
    title: "t",
    folderId: null,
    body: "b",
    createdAt: "c",
    updatedAt: "u",
  });
  assert.equal(
    normalizePayload("note", normalizePayload("note", p)),
    normalizePayload("note", p),
  );
  assert.equal(await sha256("a"), await sha256("a"));
  assert.notEqual(await sha256("a"), await sha256("b"));
  assert.equal(trashedPayload("tasklist", "{}"), null);
});

// ── Random devices ──────────────────────────────────────────────────────────────────────────────────────────────────────────

function rng(seed: number) {
  let t = seed;
  return () => {
    t += 0x6d2b79f5;
    let x = Math.imul(t ^ (t >>> 15), 1 | t);
    x ^= x + Math.imul(x ^ (x >>> 7), 61 | x);
    return ((x ^ (x >>> 14)) >>> 0) / 4294967296;
  };
}

/** Three devices make random edits and sync in random order; at the end they must agree, and no typed line may be lost. */
function randomRun(seed: number, withDeletes: boolean) {
  return async () => {
    const rand = rng(seed);
    const pick = <T>(xs: T[]): T => xs[Math.floor(rand() * xs.length)];
    const server = new FakeServer();
    server.pageSize = 2;
    const devs = [device(server), device(server), device(server)];
    const typed = new Set<string>(); // lines typed and not removed on purpose
    let tok = 0;
    let stamp = 0;
    devs[0].v.put("n1", { body: "a\nb\nc\nd" });
    devs[0].v.put("n2", { body: "e\nf\ng\nh" });
    await devs[0].sync();
    for (const d of devs) await d.sync();

    for (let step = 0; step < 60; step++) {
      const d = pick(devs);
      const ids = [...d.v.docs.keys()].filter((id) => !d.v.note(id).trashed);
      const roll = rand();
      if (roll < 0.55 && ids.length) {
        const id = pick(ids);
        d.v.edit(id, (p) => {
          const lines = p.body.split("\n");
          const at = Math.floor(rand() * lines.length);
          const line = `t${++tok}`;
          const kind = rand();
          if (kind < 0.4) lines.splice(at, 0, line);
          else if (kind < 0.8) {
            typed.delete(lines[at]);
            lines[at] = line;
          } else {
            if (lines.length < 2) return p; // nothing to take out of a one-line note
            typed.delete(lines[at]);
            lines.splice(at, 1);
            return { ...p, body: lines.join("\n"), updatedAt: `u${++stamp}` };
          }
          typed.add(line);
          return { ...p, body: lines.join("\n"), updatedAt: `u${++stamp}` };
        });
      } else if (roll < 0.65 && ids.length) {
        const id = pick(ids);
        d.v.edit(id, (p) => ({
          ...p,
          title: `T${++tok}`,
          updatedAt: `u${++stamp}`,
        }));
      } else if (roll < 0.72 && ids.length) {
        d.v.edit(pick(ids), (p) => ({
          ...p,
          trashed: true,
          updatedAt: `u${++stamp}`,
        }));
      } else if (roll < 0.8) {
        const id = `${d === devs[0] ? "x" : d === devs[1] ? "y" : "z"}${++tok}`;
        const line = `t${++tok}`;
        d.v.put(id, { body: `${line}\nm\nn`, updatedAt: `u${++stamp}` });
        typed.add(line);
      } else if (withDeletes && roll < 0.84 && d.v.docs.size > 1) {
        d.v.docs.delete(pick([...d.v.docs.keys()]));
      } else await d.sync();
    }

    // everyone settles: rounds until a whole round pushes nothing
    for (let round = 0; round < 10; round++) {
      let pushed = 0;
      for (const d of devs) pushed += (await d.sync()).pushed;
      if (pushed === 0) break;
    }

    const view = (d: ReturnType<typeof device>) =>
      JSON.stringify(
        [...d.v.docs.entries()].sort(([x], [y]) => (x < y ? -1 : 1)),
      );
    assert.equal(view(devs[1]), view(devs[0]), `devices differ (seed ${seed})`);
    assert.equal(view(devs[2]), view(devs[0]), `devices differ (seed ${seed})`);
    const onServer = [...server.docs.values()].filter((x) => !x.deleted);
    assert.equal(
      onServer.length,
      devs[0].v.docs.size,
      `server differs (seed ${seed})`,
    );
    for (const x of onServer)
      assert.equal(
        devs[0].v.docs.get(x.id)?.payload,
        normalizePayload("note", x.payload),
        `payload (seed ${seed})`,
      );
    if (!withDeletes) {
      const text = [...devs[0].v.docs.values()]
        .map((x) => parseNotePayload(x.payload)?.body)
        .join("\n");
      for (const line of typed)
        assert.ok(
          text.split("\n").includes(line),
          `lost ${line} (seed ${seed})`,
        );
    }
  };
}

test("random edits on three devices converge and lose no line", async () => {
  for (let seed = 1; seed <= 40; seed++) await randomRun(seed, false)();
});

test("random edits, deletes and trash converge", async () => {
  for (let seed = 100; seed < 130; seed++) await randomRun(seed, true)();
});
