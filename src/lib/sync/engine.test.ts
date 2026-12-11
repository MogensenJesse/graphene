// The engine over an in-memory server and in-memory vaults, including a randomised run of several devices.
import assert from "node:assert/strict";
import { test } from "vitest";
import { mulberry32 } from "../testRng";
import { type SyncDeps, SyncIncomplete, sha256, syncVault } from "./engine";
import { ApiError } from "./neonApi";
import {
  imagesOf,
  type NotePayload,
  normalizePayload,
  noteJson,
  parseNotePayload,
  trashedPayload,
} from "./payload";
import { FakeServer } from "./testing/fakeServer";
import type {
  Change,
  DocKind,
  LocalDoc,
  LocalStore,
  SyncProgress,
  SyncState,
} from "./types";

// ── Fakes ───────────────────────────────────────────────────────────────────────────────────────────────────────────────────

/** A vault in memory. `state` is what the device keeps between rounds. */
class FakeVault implements LocalStore {
  docs = new Map<string, LocalDoc>();
  images = new Map<string, string>();
  state: SyncState = { scope: "s", cursor: 0, docs: {} };
  writes: string[] = [];
  /** What the device has on disk: the state as of the last `save`. A `dead` device saves nothing more (the app was closed). */
  saved: SyncState | null = null;
  dead = false;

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
  async save(state: SyncState) {
    if (this.dead) throw new Error("closed");
    this.saved = structuredClone(state);
  }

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

/** The server's remote, but the pulls and pushes numbered in `fail` (counting from 1) fail before they reach it: a cut connection, a 500. */
function flaky(
  server: FakeServer,
  fail: { pull?: number[]; push?: number[] },
  error: () => Error = () => new Error("network"),
) {
  const real = server.remote();
  let pulls = 0;
  let pushes = 0;
  return {
    ...real,
    pull: async (since: number) => {
      if (fail.pull?.includes(++pulls)) throw error();
      return real.pull(since);
    },
    push: async (changes: Change[]) => {
      if (fail.push?.includes(++pushes)) throw error();
      return real.push(changes);
    },
  };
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
    pulled: 0, // its own five do not come back down, and so nothing here is read again
    pushed: 0,
    merged: 0,
    copies: 0,
    skippedImages: 0,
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

test("different words of one paragraph merge on two devices, the same word leaves a conflict copy", async () => {
  const server = new FakeServer();
  const a = device(server);
  const b = device(server);
  a.v.put("n1", { body: "We meet on Monday at noon in room 4" });
  await a.sync();
  await b.sync();
  a.v.edit("n1", (p) => ({
    ...p,
    body: "We meet on Tuesday at noon in room 4",
  }));
  b.v.edit("n1", (p) => ({ ...p, body: "We meet on Monday at one in room 4" }));
  await a.sync();
  const r = await b.sync();
  assert.equal(r.merged, 1);
  assert.equal(r.copies, 0);
  assert.equal(b.v.note("n1").body, "We meet on Tuesday at one in room 4");
  await a.sync();
  assert.equal(a.v.note("n1").body, "We meet on Tuesday at one in room 4");
  assert.equal(a.v.docs.size, 1); // no copy anywhere

  // the same word, two ways
  a.v.edit("n1", (p) => ({
    ...p,
    body: "We meet on Tuesday at one in room 5",
  }));
  b.v.edit("n1", (p) => ({
    ...p,
    body: "We meet on Tuesday at one in room 7",
  }));
  await a.sync();
  assert.equal((await b.sync()).copies, 1);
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

/** Three devices make random edits and sync in random order; at the end they must agree, and no typed line may be lost. */
function randomRun(seed: number, withDeletes: boolean) {
  return async () => {
    const rand = mulberry32(seed);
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
}, 30_000); // about a second alone; a busy machine needs more than the default 5 s

test("random edits, deletes and trash converge", async () => {
  for (let seed = 100; seed < 130; seed++) await randomRun(seed, true)();
}, 30_000);

test("a push over the storage limit stores nothing, keeps what was synced, and goes through when there is room", async () => {
  const server = new FakeServer();
  const a = device(server);
  a.v.put("n1", { body: "first" });
  await a.sync();
  server.quota = (server.docs.get("n1")?.payload.length ?? 0) + 10;
  a.v.put("n2", { body: "second ".repeat(40) });
  await assert.rejects(a.sync(), /storage limit/);
  assert.equal(server.docs.has("n2"), false);
  assert.equal(a.v.state.docs.n2, undefined);
  assert.ok(a.v.state.docs.n1);
  server.quota = Number.POSITIVE_INFINITY;
  await a.sync();
  assert.equal(server.docs.get("n2")?.rev, 1);
  assert.equal(a.v.docs.size, 2); // no conflict copy, nothing doubled
});

// ── Failure injection: in each, no note is lost or doubled and the next sync finishes the job ────────────────────

const bulk = (a: ReturnType<typeof device>, n: number) => {
  for (let i = 0; i < n; i++) a.v.put(`n${i}`, { body: `body ${i}` });
};
const allFirstRevision = (server: FakeServer) =>
  [...server.docs.values()].every((d) => d.rev === 1);

test("a connection cut between two pushes keeps the first and the next sync sends only the rest", async () => {
  const server = new FakeServer();
  const a = device(server);
  bulk(a, 250); // pushed 100 at a time
  const cut: SyncDeps = {
    remote: flaky(server, { push: [2] }),
    local: a.v,
    newId,
  };
  await assert.rejects(syncVault(cut, a.v.state), /network/);
  assert.equal(server.docs.size, 100);
  assert.equal(Object.keys(a.v.state.docs).length, 100); // the device knows what got through
  const r = await a.sync();
  assert.equal(r.pushed, 150);
  assert.equal(r.copies, 0);
  assert.equal(server.docs.size, 250);
  assert.ok(allFirstRevision(server));
  const b = device(server);
  await b.sync();
  assert.equal(b.v.docs.size, 250);
});

test("a connection cut in the middle of a download keeps the pages that came, and the next sync takes the rest", async () => {
  const server = new FakeServer();
  const a = device(server);
  bulk(a, 10);
  await a.sync();
  const b = device(server);
  const cut: SyncDeps = {
    remote: flaky(server, { pull: [3] }), // pages of 3: the third never comes
    local: b.v,
    newId,
  };
  await assert.rejects(syncVault(cut, b.v.state), /network/);
  assert.equal(b.v.docs.size, 6);
  assert.equal(b.v.state.cursor, 6);
  await b.sync();
  assert.equal(b.v.docs.size, 10);
  assert.equal(b.v.writes.length, 10); // nothing written twice
});

test("a server that answers 500 twice fails those syncs, and the third finishes the job", async () => {
  const server = new FakeServer();
  const a = device(server);
  a.v.put("n1", { body: "x" });
  const deps: SyncDeps = {
    remote: flaky(
      server,
      { push: [1, 2] },
      () => new ApiError("boom", 500, "XX000"),
    ),
    local: a.v,
    newId,
  };
  await assert.rejects(syncVault(deps, a.v.state), ApiError);
  await assert.rejects(syncVault(deps, a.v.state), ApiError);
  assert.equal(server.docs.size, 0);
  const r = await syncVault(deps, a.v.state);
  assert.equal(r.pushed, 1);
  assert.equal(server.docs.get("n1")?.rev, 1);
  assert.equal(a.v.docs.size, 1);
});

test("an app closed after the server took a push but before the state was saved starts again without a conflict copy", async () => {
  const server = new FakeServer();
  const a = device(server);
  bulk(a, 250);
  const real = server.remote();
  let pushes = 0;
  const closing: SyncDeps = {
    remote: {
      ...real,
      push: async (changes) => {
        if (++pushes === 2) a.v.dead = true; // the second push lands, and the app is gone before it can save
        return real.push(changes);
      },
    },
    local: a.v,
    newId,
  };
  await assert.rejects(syncVault(closing, a.v.state), /closed/);
  assert.equal(server.docs.size, 200);
  assert.ok(a.v.saved);
  assert.equal(Object.keys(a.v.saved.docs).length, 100); // on disk: only the first push

  a.v.dead = false;
  a.v.state = structuredClone(a.v.saved); // the next start reads what was saved
  const r = await a.sync();
  assert.equal(r.copies, 0);
  assert.equal(a.v.docs.size, 250);
  assert.equal(server.docs.size, 250);
  assert.ok(allFirstRevision(server));
});

test("a write that fails in the middle of a download stops it there, and the next sync finishes it", async () => {
  const server = new FakeServer();
  const a = device(server);
  bulk(a, 7);
  await a.sync();
  const b = device(server);
  const write = b.v.write.bind(b.v);
  let writes = 0;
  b.v.write = async (doc) => {
    if (++writes === 5) throw new Error("disk is gone");
    return write(doc);
  };
  await assert.rejects(b.sync(), /disk is gone/);
  assert.equal(b.v.docs.size, 4);
  b.v.write = write;
  await b.sync();
  assert.equal(b.v.docs.size, 7);
  assert.equal(b.v.writes.length, 7);
  assert.equal(b.v.state.cursor, 7);
});

test("a first upload does not come back down, and the vault is not read again for it", async () => {
  const server = new FakeServer();
  const a = device(server);
  bulk(a, 250);
  const real = server.remote();
  let sent = 0;
  const counting: SyncDeps = {
    remote: {
      ...real,
      pull: async (since: number) => {
        const page = await real.pull(since);
        sent += page.docs.length;
        return page;
      },
    },
    local: a.v,
    newId,
  };
  assert.equal((await syncVault(counting, a.v.state)).pushed, 250);
  assert.equal(a.v.state.cursor, 250);
  const again = await syncVault(counting, a.v.state);
  assert.deepEqual(again, {
    pulled: 0,
    pushed: 0,
    merged: 0,
    copies: 0,
    skippedImages: 0,
  });
  assert.equal(sent, 0);
});

test("a change another device got in between our batches is still pulled", async () => {
  const server = new FakeServer();
  const a = device(server);
  const b = device(server);
  a.v.put("n1");
  a.v.put("n2");
  b.v.put("other", { body: "from b" });
  // b's change takes seq 1 just before a's push, so a's two take 2 and 3: not the seqs right after a's cursor
  server.beforePush = () => {
    server.beforePush = undefined;
    server.remote().push([
      {
        id: "other",
        kind: "note",
        base_rev: 0,
        payload: noteJson({
          title: "other",
          folderId: null,
          body: "from b",
          createdAt: "c",
          updatedAt: "u",
        }),
        deleted: false,
      },
    ]);
  };
  await a.sync();
  assert.equal(a.v.state.cursor, 0);
  const r = await a.sync();
  assert.equal(r.pulled, 1); // b's note; its own two are known
  assert.equal(a.v.note("other").body, "from b");
  assert.equal(a.v.state.cursor, 3);
});

test("a picture over the server's limit is left out, and the notes of the vault still sync", async () => {
  const server = new FakeServer();
  const a = device(server);
  a.v.put("big", { body: "![](attachments/BigImage01.png)" });
  a.v.put("small", { body: "![](attachments/SmallImg01.png)" });
  a.v.put("other", { body: "text" });
  a.v.images.set("BigImage01.png", "x".repeat(8_000_001));
  a.v.images.set("SmallImg01.png", "QUJD");
  const r = await a.sync();
  assert.equal(r.pushed, 3); // the note that uses the big picture went up too
  assert.equal(r.skippedImages, 1);
  assert.equal(server.docs.size, 3);
  assert.ok(server.blobs.has("SmallImg01.png"));
  assert.ok(!server.blobs.has("BigImage01.png"));
  // it is not sent again, and an edit of another note is not held back by it
  a.v.edit("other", (p) => ({ ...p, body: "changed" }));
  a.v.edit("big", (p) => ({ ...p, body: `${p.body} edited` }));
  const again = await a.sync();
  assert.equal(again.pushed, 2);
  assert.equal(again.skippedImages, 1);
  assert.equal(server.docs.get("other")?.rev, 2);
});

// ── Polls and progress ──────────────────────────────────────────────────────────────────────────────────────────────────────

test("a poll with nothing changed here and nothing new there is one head call and writes no state, and anything else is a full sync", async () => {
  const server = new FakeServer();
  const a = device(server);
  const b = device(server);
  a.v.put("n1");
  await a.sync();
  const real = server.remote();
  let pulls = 0;
  let pushes = 0;
  const remote = {
    ...real,
    pull: async (since: number) => {
      pulls++;
      return real.pull(since);
    },
    push: async (changes: Change[]) => {
      pushes++;
      return real.push(changes);
    },
  };
  const poll = () =>
    syncVault({ remote, local: a.v, newId }, a.v.state, { quick: true });
  server.heads = 0;
  a.v.saved = null;

  assert.deepEqual(await poll(), {
    pulled: 0,
    pushed: 0,
    merged: 0,
    copies: 0,
    skippedImages: 0,
  });
  assert.deepEqual([server.heads, pulls, pushes], [1, 0, 0]);
  assert.equal(a.v.saved, null); // the state file is not rewritten for a look

  // another device got there: the head has moved, so the poll syncs for real
  b.v.put("n2");
  await b.sync();
  assert.equal((await poll()).pulled, 1);
  assert.equal(pulls > 0, true);
  assert.ok(a.v.saved); // a real sync saves
  assert.ok(a.v.docs.has("n2"));

  // a change here is sent without asking for the head at all
  const heads = server.heads;
  a.v.edit("n1", (p) => ({ ...p, body: "changed" }));
  assert.equal((await poll()).pushed, 1);
  assert.equal(server.heads, heads);

  // and our own push left the cursor at the head, so the next poll is a head call again
  const before = pulls;
  await poll();
  assert.equal(pulls, before);
});

test("a long sync tells how far it is, once per page and per batch", async () => {
  const server = new FakeServer();
  server.pageSize = 100;
  const a = device(server);
  const b = device(server);
  for (let i = 0; i < 250; i++) a.v.put(`n${i}`);
  const seen: string[] = [];
  const progress = (p: SyncProgress) =>
    seen.push(`${p.phase} ${p.done}/${p.total}`);
  await syncVault(
    { remote: server.remote(), local: a.v, newId, progress },
    a.v.state,
  );
  assert.deepEqual(seen, [
    "sending 100/250",
    "sending 200/250",
    "sending 250/250",
  ]);

  seen.length = 0;
  await syncVault(
    { remote: server.remote(), local: b.v, newId, progress },
    b.v.state,
  );
  // the last page says nothing: the sync is over
  assert.deepEqual(seen, ["receiving 100/250", "receiving 200/250"]);

  // a short sync is quiet
  seen.length = 0;
  a.v.put("extra");
  await syncVault(
    { remote: server.remote(), local: a.v, newId, progress },
    a.v.state,
  );
  assert.deepEqual(seen, []);
});
