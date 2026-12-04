// src/lib/sync/folderSync.test.ts
// Folder ids on the wire (plan 05 P1): the engine, the store and an in-memory vault per device, over a fake server. A rename of a folder
// is one change to the folder list, two devices that rename the same folder end with one folder, and a vault from before folder ids
// (notes and a folder list that hold paths) still syncs and moves on to ids.
import assert from "node:assert/strict";
import { writeFileSync } from "node:fs";
import { test } from "vitest";
import { itemFileName } from "../itemPaths";
import { syncVault } from "./engine";
import { FakeIo } from "./fakeIo";
import { FakeServer } from "./fakeServer";
import { isFid } from "./folderIds";
import { noteJson, parseFolders, parseNotePayload } from "./payload";
import type { SyncState } from "./types";
import { createVaultStore, loadSyncState } from "./vaultStore";

const V = "/v";

/** A device: a vault in memory and its sync state. Every sync makes a new store, as the app does. */
function device(server: FakeServer) {
  const io = new FakeIo();
  const state: SyncState = { scope: "s", cursor: 0, docs: {} };
  let copies = 0;
  return {
    io,
    state,
    sync: () =>
      syncVault(
        {
          remote: server.remote(),
          local: createVaultStore(V, io, state),
          newId: () => `copy${++copies}`,
        },
        state,
      ),
    /** The files, as "path". */
    paths: () => [...io.files.keys()].sort(),
    dirs: () => [...io.folderList].sort(),
  };
}

const file = (id: string, dir = "", title = `Note ${id}`) =>
  `${dir ? `${dir}/` : ""}${itemFileName({ id, title } as never)}`;

const folderDoc = (server: FakeServer) =>
  parseFolders(server.docs.get("folders")?.payload ?? '{"folders":[]}');

const push = (
  server: FakeServer,
  id: string,
  kind: "note" | "folders",
  payload: string,
) => server.remote().push([{ id, kind, base_rev: 0, payload, deleted: false }]);

test("a folder goes up with an id, a note points at it, and a rename changes the folder list and no note", async () => {
  const server = new FakeServer();
  const a = device(server);
  a.io.folderList.add("Work");
  a.io.note("n1", {}, "Work");
  a.io.note("n2", {}, "Work");
  a.io.note("n3");
  await a.sync();

  const [entry] = folderDoc(server);
  assert.ok(isFid(entry.id));
  assert.equal(entry.name, "Work");
  assert.equal(entry.parent, null);
  const at = (id: string) =>
    parseNotePayload(server.docs.get(id)?.payload ?? "")?.folderId;
  assert.equal(at("n1"), entry.id);
  assert.equal(at("n2"), entry.id);
  assert.equal(at("n3"), null);

  // a rename on this device: one doc goes up, and no note
  const seq = server.seq;
  a.io.renameFolder("Work", "Projects");
  await a.sync();
  assert.equal(server.seq, seq + 1);
  const [renamed] = folderDoc(server);
  assert.deepEqual([renamed.id, renamed.name], [entry.id, "Projects"]);
  assert.equal(server.docs.get("n1")?.rev, 1);

  // another device gets it as it is, and has nothing to send back
  const b = device(server);
  await b.sync();
  assert.deepEqual(b.paths(), a.paths());
  assert.deepEqual(b.dirs(), ["Projects"]);
  assert.equal(server.seq, seq + 1);

  // and a rename there reaches this one as a rename of the directory, with the notes in it
  await b.sync();
  b.io.renameFolder("Projects", "Docs");
  await b.sync();
  await a.sync();
  assert.deepEqual(
    a.paths(),
    [file("n1", "Docs"), file("n2", "Docs"), file("n3")].sort(),
  );
  assert.deepEqual(a.io.renamed[a.io.renamed.length - 1], ["Projects", "Docs"]);
  assert.equal(server.docs.get("n1")?.rev, 1);
});

test("a folder renamed right after the sync that sent it, or that brought it, keeps its id", async () => {
  const server = new FakeServer();
  const a = device(server);
  a.io.folderList.add("Work");
  a.io.note("n1", {}, "Work");
  a.io.note("n2", {}, "Work");
  await a.sync();
  const [first] = folderDoc(server);

  a.io.renameFolder("Work", "Projects"); // no sync since the first upload: the notes have no stamp from an earlier look
  await a.sync();
  assert.deepEqual(
    folderDoc(server).map((f) => [f.id, f.name]),
    [[first.id, "Projects"]],
  );
  assert.equal(server.docs.get("n1")?.rev, 1);

  const b = device(server);
  await b.sync();
  b.io.renameFolder("Projects", "Docs"); // the same on a device that has only just received the folder
  await b.sync();
  assert.deepEqual(
    folderDoc(server).map((f) => [f.id, f.name]),
    [[first.id, "Docs"]],
  );
  assert.equal(server.docs.get("n2")?.rev, 1);
});

test("a folder renamed under another name on two devices ends as one folder with every note in it, new ones too", async () => {
  const server = new FakeServer();
  const a = device(server);
  const b = device(server);
  a.io.folderList.add("Work");
  for (const id of ["n1", "n2", "n3"]) a.io.note(id, {}, "Work");
  await a.sync();
  await b.sync();
  await a.sync();
  await b.sync(); // both have looked at every file twice

  a.io.renameFolder("Work", "Projects");
  a.io.note("n4", {}, "Projects"); // made in the folder under its new name
  b.io.renameFolder("Work", "Docs");
  b.io.note("n5", {}, "Docs");
  for (let round = 0; round < 4; round++) {
    await a.sync();
    await b.sync();
  }

  assert.deepEqual(a.paths(), b.paths());
  assert.deepEqual(a.dirs(), b.dirs());
  assert.equal(a.dirs().length, 1);
  const dir = a.dirs()[0];
  assert.deepEqual(
    a.paths(),
    ["n1", "n2", "n3", "n4", "n5"].map((id) => file(id, dir)).sort(),
  );
  assert.equal(folderDoc(server).length, 1);
});

test("a note that comes before its folder waits at the root, is not sent back from there, and goes in when the folder arrives", async () => {
  const server = new FakeServer();
  const fid = "f~lateFolder1";
  const note = noteJson({
    title: "Early",
    folderId: fid,
    body: "text",
    createdAt: "",
    updatedAt: "",
  });
  await push(server, "n1", "note", note);
  const a = device(server);
  await a.sync();
  assert.deepEqual(a.paths(), [file("n1", "", "Early")]);
  assert.deepEqual(a.state.limbo, { n1: fid });
  const seq = server.seq;
  await a.sync();
  assert.equal(server.seq, seq); // not pushed as a note that moved to the root

  await push(
    server,
    "folders",
    "folders",
    JSON.stringify({
      v: 2,
      folders: [{ id: fid, name: "Late", parent: null }],
    }),
  );
  await a.sync();
  assert.deepEqual(a.paths(), [file("n1", "Late", "Early")]);
  assert.deepEqual(a.state.limbo, {});
  assert.equal(server.seq, seq + 1); // only what we pushed for the list itself: nothing
  assert.equal(
    parseNotePayload(server.docs.get("n1")?.payload ?? "")?.folderId,
    fid,
  );
});

test("the folder list is applied before the notes of the same page, so none waits", async () => {
  const server = new FakeServer();
  server.pageSize = 5;
  const fid = "f~sameWindow1";
  await push(
    server,
    "n1",
    "note",
    noteJson({
      title: "A",
      folderId: fid,
      body: "",
      createdAt: "",
      updatedAt: "",
    }),
  );
  await push(
    server,
    "folders",
    "folders",
    JSON.stringify({ v: 2, folders: [{ id: fid, name: "Sub", parent: null }] }),
  );
  const a = device(server);
  await a.sync();
  assert.deepEqual(a.dirs(), ["Sub"]);
  assert.equal(a.paths().length, 1);
  assert.ok(a.paths()[0].startsWith("Sub/"));
  assert.deepEqual(a.state.limbo ?? {}, {});
});

test("a vault from before folder ids (paths in the notes and the list) still syncs, and goes on to ids", async () => {
  const server = new FakeServer();
  await push(
    server,
    "folders",
    "folders",
    JSON.stringify({
      v: 1,
      folders: [{ id: "Work" }, { id: "Work/sub", order: 2 }],
    }),
  );
  await push(
    server,
    "n1",
    "note",
    noteJson({
      title: "Old",
      folderId: "Work/sub",
      body: "x",
      createdAt: "",
      updatedAt: "",
    }),
  );
  const a = device(server);
  await a.sync();
  assert.deepEqual(a.dirs(), ["Work", "Work/sub"]);
  assert.deepEqual(a.paths(), [file("n1", "Work/sub", "Old")]);
  // what it sends back is in the new form, and two devices that did this agree on the ids
  const entries = folderDoc(server);
  assert.deepEqual(entries.map((e) => e.name).sort(), ["Work", "sub"]);
  assert.ok(entries.every((e) => isFid(e.id)));
  assert.equal(entries.find((e) => e.name === "sub")?.order, 2);
  const note = parseNotePayload(server.docs.get("n1")?.payload ?? "");
  assert.equal(note?.folderId, entries.find((e) => e.name === "sub")?.id);
  const b = device(server);
  await b.sync();
  assert.deepEqual(b.paths(), a.paths());
  const seq = server.seq;
  await a.sync();
  await b.sync();
  assert.equal(server.seq, seq);
});

test("a folder renamed onto the name of another becomes that folder: its notes go in, and the old directory goes", async () => {
  const [R, A, B] = ["f~rootfolder1", "f~renamedfld1", "f~samepathfld"];
  const io = new FakeIo();
  const state: SyncState = {
    scope: "s",
    cursor: 0,
    docs: {},
    folders: { [R]: "R21", [A]: "S5", [B]: "R21/S5" },
  };
  for (const dir of ["S5", "R21", "R21/S5"]) io.folderList.add(dir);
  io.note("n1", {}, "S5");
  io.note("n2", {}, "R21/S5");
  const store = createVaultStore(V, io, state);
  await store.write({
    id: "folders",
    kind: "folders",
    payload: JSON.stringify({
      v: 2,
      folders: [
        { id: R, name: "R21", parent: null },
        { id: A, name: "S5", parent: R },
      ],
    }),
  });
  assert.deepEqual(
    [...io.files.keys()].sort(),
    [file("n1", "R21/S5"), file("n2", "R21/S5")].sort(),
  );
  assert.deepEqual([...io.folderList].sort(), ["R21", "R21/S5"]);
  // both ids stand for the folder now, and both are sent
  assert.equal(state.folders?.[A], "R21/S5");
  assert.equal(state.folders?.[B], "R21/S5");
});

test("a folder deleted on one device goes from the other when nothing is left in it", async () => {
  const server = new FakeServer();
  const a = device(server);
  const b = device(server);
  a.io.folderList.add("Gone");
  a.io.folderList.add("Stays");
  a.io.note("n1", {}, "Stays");
  await a.sync();
  await b.sync();
  await a.sync();
  a.io.folderList.delete("Gone");
  await a.sync();
  await b.sync();
  assert.deepEqual(b.dirs(), ["Stays"]);
  assert.equal(folderDoc(server).length, 1);
});

test("an entry with no name whose id is a folder id is not a folder of that name", async () => {
  const server = new FakeServer();
  await push(
    server,
    "folders",
    "folders",
    JSON.stringify({
      v: 1,
      folders: [{ id: "f~fromoldbuild" }, { id: "Fine" }],
    }),
  );
  const a = device(server);
  await a.sync();
  assert.deepEqual(a.dirs(), ["Fine"]);
});

test("the folder ids and the waiting notes are part of the saved state", async () => {
  const server = new FakeServer();
  const a = device(server);
  a.io.folderList.add("Work");
  await a.sync();
  const saved = JSON.parse(a.io.state ?? "{}");
  assert.deepEqual(Object.values(saved.folders), ["Work"]);
  const back = await loadSyncState(a.io);
  assert.deepEqual(back?.folders, saved.folders);
  a.io.state = JSON.stringify({
    ...saved,
    limbo: { n1: "f~waiting0001" },
    folders: [1],
  });
  assert.deepEqual((await loadSyncState(a.io))?.limbo, { n1: "f~waiting0001" });
  assert.equal("folders" in ((await loadSyncState(a.io)) ?? {}), false);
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

/** Three devices make and rename folders and add notes to them, and sync in random order; at the end they must have the same folders and files. */
function randomRun(seed: number) {
  return async () => {
    const rand = rng(seed);
    const pick = <T>(xs: T[]): T => xs[Math.floor(rand() * xs.length)];
    const server = new FakeServer();
    server.pageSize = 2;
    const devs = [device(server), device(server), device(server)];
    let tok = 0;
    for (const f of ["Work", "Home"]) devs[0].io.folderList.add(f);
    devs[0].io.note("n0", {}, "Work");
    devs[0].io.note("n1", {}, "Home");
    await devs[0].sync();
    for (const d of devs) await d.sync();
    for (const d of devs) await d.sync();

    const made = new Set(["n0", "n1"]);
    const trace: string[] = []; // what each device did, for finding out why a seed fails: set FOLDER_TRACE to a file name to get it
    const dump = () => {
      if (process.env.FOLDER_TRACE)
        writeFileSync(
          process.env.FOLDER_TRACE,
          [
            ...trace,
            ...devs.map(
              (d, i) =>
                `device ${i}: ${d.paths().join(" ")} | map ${JSON.stringify(d.state.folders)} | limbo ${JSON.stringify(d.state.limbo)}`,
            ),
            `server folders ${server.docs.get("folders")?.payload}`,
          ].join("\n"),
        );
    };
    for (let step = 0; step < 50; step++) {
      const d = pick(devs);
      const roll = rand();
      const dirs = d.dirs();
      const dir = dirs.length ? pick(dirs) : "";
      if (roll < 0.2 && dir) {
        // rename a folder (its last name), at any depth
        const up = dir.includes("/")
          ? `${dir.slice(0, dir.lastIndexOf("/"))}/`
          : "";
        const to = `${up}R${++tok}`;
        d.io.renameFolder(dir, to);
        trace.push(`${devs.indexOf(d)} rename ${dir} -> ${to}`);
      } else if (roll < 0.45 && dir) {
        const id = `${["x", "y", "z"][devs.indexOf(d)]}${++tok}`;
        d.io.note(id, {}, dir);
        trace.push(`${devs.indexOf(d)} note ${id} in ${dir}`);
        made.add(id);
      } else if (roll < 0.52) {
        // a new folder, at the root or under one that is there
        const made1 = dir && rand() < 0.5 ? `${dir}/S${++tok}` : `N${++tok}`;
        d.io.folderList.add(made1);
        trace.push(`${devs.indexOf(d)} folder ${made1}`);
      } else if (roll < 0.6 && dirs.length) {
        // a note moved to another folder, or out of every folder
        const file = pick(
          [...d.io.files.keys()].filter((p) => !p.startsWith(".")),
        );
        if (file) {
          const text = d.io.files.get(file)?.text ?? "";
          const id = /-([A-Za-z0-9_]+).md$/.exec(file)?.[1] ?? "";
          const to = rand() < 0.2 ? "" : pick(dirs);
          const body = text.replace(
            /^folderId: .*$/m,
            `folderId: ${to || "null"}`,
          );
          trace.push(`${devs.indexOf(d)} move ${file} -> ${to || "root"}`);
          d.io.files.delete(file);
          d.io.put(
            `${to ? `${to}/` : ""}${file.slice(file.lastIndexOf("/") + 1)}`,
            body,
          );
          assert.ok(id);
        }
      } else if (roll < 0.66 && dir) {
        // a folder with nothing in it deleted
        const empty =
          ![...d.io.files.keys()].some((p) => p.startsWith(`${dir}/`)) &&
          !dirs.some((x) => x.startsWith(`${dir}/`));
        if (empty) {
          d.io.folderList.delete(dir);
          trace.push(`${devs.indexOf(d)} delete folder ${dir}`);
        }
      } else {
        await d.sync();
        trace.push(`${devs.indexOf(d)} sync`);
      }
    }

    for (let round = 0; round < 12; round++) {
      let pushed = 0;
      for (const d of devs) pushed += (await d.sync()).pushed;
      if (pushed === 0) break;
    }
    // one more look at each, so a left-over change would show
    for (const d of devs) {
      const pushed = (await d.sync()).pushed;
      if (pushed !== 0) dump();
      assert.equal(pushed, 0, `seed ${seed}`);
    }

    assert.deepEqual(
      devs[1].paths(),
      devs[0].paths(),
      `files differ (seed ${seed})`,
    );
    assert.deepEqual(
      devs[2].paths(),
      devs[0].paths(),
      `files differ (seed ${seed})`,
    );
    assert.deepEqual(
      devs[1].dirs(),
      devs[0].dirs(),
      `folders differ (seed ${seed})`,
    );
    assert.deepEqual(
      devs[2].dirs(),
      devs[0].dirs(),
      `folders differ (seed ${seed})`,
    );
    for (const id of made)
      assert.ok(
        devs[0].paths().some((p) => p.endsWith(`-${id}.md`)),
        `note ${id} is gone (seed ${seed})`,
      );
    // every note is in a folder that exists
    for (const p of devs[0].paths()) {
      const dir = p.includes("/") ? p.slice(0, p.lastIndexOf("/")) : "";
      if (dir) assert.ok(devs[0].dirs().includes(dir), `${p} (seed ${seed})`);
    }
  };
}

test("random folder renames, new folders and notes on three devices converge", async () => {
  for (let seed = 1; seed <= 60; seed++) await randomRun(seed)();
}, 30_000); // about a second alone; a busy machine (a build running) needs more than the default 5 s
