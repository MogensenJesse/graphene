// What the tools say about shares: read from the records the app keeps on this device, never changed.
import assert from "node:assert/strict";
import { mkdirSync, writeFileSync } from "node:fs";
import { test } from "vitest";
import { joinPath } from "../src/lib/paths";
import {
  createFolder,
  createNote,
  listFolders,
  moveFolder,
  moveNote,
  renameFolder,
} from "./noteTools";
import { listShares } from "./shareTools";
import {
  addTaskTo,
  createTaskList,
  listTaskLists,
  listTasks,
  updateTaskIn,
} from "./taskTools";
import { withScratchDir } from "./testVault";

const record = (scope: string, extra: Record<string, unknown>) => ({
  v: 1,
  scope,
  name: "Trip",
  role: "owner",
  user: "me",
  state: { scope, cursor: 0, docs: {} },
  ...extra,
});

function write(vault: string, scope: string, content: unknown) {
  const dir = joinPath(vault, ".graphene", "shares");
  mkdirSync(dir, { recursive: true });
  writeFileSync(
    joinPath(dir, `${scope}.json`),
    typeof content === "string" ? content : JSON.stringify(content),
  );
}

test("a vault with no shares lists none", () =>
  withScratchDir("share", async (vault) => {
    assert.deepEqual(await listShares(vault), { shares: [] });
    await createFolder(vault, { path: "Plans" });
    assert.deepEqual((await listFolders(vault)).folders, [
      { path: "Plans", notes: 0 },
    ]);
  }));

test("shares are listed, and the folders and lists in them are marked", () =>
  withScratchDir("share", async (vault) => {
    write(
      vault,
      "scope-one",
      record("scope-one", { root: "Trips", name: "Spain" }),
    );
    write(
      vault,
      "scope-two",
      record("scope-two", {
        list: "tasks",
        name: "Groceries",
        role: "editor",
        from: "anna",
      }),
    );
    write(vault, "broken", "{ not json");
    write(
      vault,
      "scope-bad",
      record("scope-bad", { name: "Neither folder nor list" }),
    );
    for (const p of ["Trips", "Trips/Spain", "Trips2", "Plans"])
      await createFolder(vault, { path: p });

    const { shares } = await listShares(vault);
    assert.deepEqual(
      shares.sort((a, b) => a.name.localeCompare(b.name)),
      [
        {
          kind: "task_list",
          name: "Groceries",
          list: "Tasks",
          role: "editor",
          shared_by: "anna",
        },
        { kind: "folder", name: "Spain", folder: "Trips", role: "owner" },
      ],
    );

    const folders = (await listFolders(vault)).folders;
    assert.deepEqual(
      folders.map((f) => [f.path, "shared" in f]),
      [
        ["Plans", false],
        ["Trips", true],
        ["Trips/Spain", true], // inside a shared folder
        ["Trips2", false], // a name that only starts the same way
      ],
    );
    const lists = (await listTaskLists(vault)).lists;
    assert.equal("shared" in lists[0], true);
  }));

test("a share of one note is listed as a note", () =>
  withScratchDir("share", async (vault) => {
    write(
      vault,
      "scope-note",
      record("scope-note", { note: "abc123", name: "Plan", place: "From Ann" }),
    );
    write(
      vault,
      "scope-two-things",
      record("scope-two-things", { note: "abc123", root: "Trips" }),
    );
    const { shares } = await listShares(vault);
    assert.deepEqual(shares, [
      { kind: "note", name: "Plan", note: "abc123", role: "owner" },
    ]);
  }));

test("nothing is moved into or out of a share, and a shared folder is not moved or renamed: the user does that in Graphene", () =>
  withScratchDir("share", async (vault) => {
    for (const p of ["Work/Plans/Sub", "Other/Inner"])
      await createFolder(vault, { path: p });
    write(vault, "s1", record("s1", { root: "Work/Plans" }));
    const own = await createNote(vault, { title: "Own", body: "x" });
    const theirs = await createNote(vault, {
      title: "Theirs",
      body: "x",
      folder: "Work/Plans",
    });
    const alone = await createNote(vault, { title: "Alone", body: "x" });
    write(vault, "s2", record("s2", { note: alone.id }));

    const no = /in Graphene/;
    await assert.rejects(
      moveNote(vault, { id: own.id, folder: "work/plans" }),
      no,
    );
    await assert.rejects(moveNote(vault, { id: theirs.id, folder: null }), no);
    // inside the share, outside every share, and a note that is a share of its own
    await moveNote(vault, { id: theirs.id, folder: "Work/Plans/Sub" });
    await moveNote(vault, { id: own.id, folder: "Work" });
    await moveNote(vault, { id: alone.id, folder: "Other" });

    await assert.rejects(
      moveFolder(vault, { path: "Work", into: "Other" }),
      no,
    );
    await assert.rejects(moveFolder(vault, { path: "Work/Plans" }), no);
    await assert.rejects(moveFolder(vault, { path: "Work/Plans/Sub" }), no);
    await assert.rejects(
      moveFolder(vault, { path: "Other", into: "Work/Plans" }),
      no,
    );
    await assert.rejects(
      renameFolder(vault, { path: "Work", name: "Job" }),
      no,
    );
    await renameFolder(vault, { path: "Work/Plans/Sub", name: "Later" });
    await moveFolder(vault, { path: "Other/Inner", into: "Work" });
    assert.deepEqual(
      (await listFolders(vault)).folders.map((f) => f.path),
      ["Other", "Work", "Work/Inner", "Work/Plans", "Work/Plans/Later"],
    );
  }));

test("a task is not moved into or out of a shared list, and nothing else of the change is made either", () =>
  withScratchDir("share", async (vault) => {
    const trip = await createTaskList(vault, { name: "Trip" });
    const own = await createTaskList(vault, { name: "Own" });
    write(vault, "s1", record("s1", { list: trip.id }));
    const t = await addTaskTo(vault, { title: "Pack", list: own.id });
    await assert.rejects(
      updateTaskIn(vault, { id: t.id, title: "Pack bags", list: "Trip" }),
      /"Trip" is shared with other people/,
    );
    assert.equal(
      (await listTasks(vault, { list: "Own" })).tasks[0].title,
      "Pack",
    );
    await updateTaskIn(vault, { id: t.id, list: "Tasks" });
    assert.equal((await listTasks(vault, { list: "Tasks" })).tasks.length, 1);
  }));
