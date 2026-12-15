// What an assistant may delete, and what it may not: a note goes to the trash, a folder or list only when empty, nothing that is shared.
import assert from "node:assert/strict";
import {
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  writeFileSync,
} from "node:fs";
import { test } from "vitest";
import { serializeItem } from "../src/lib/fileFormat";
import { joinPath } from "../src/lib/paths";
import { itemFilePath } from "../src/lib/vault/itemPaths";
import type { Item } from "../src/types";
import {
  createFolder,
  deleteFolder,
  deleteNote,
  listFolders,
  readNote,
} from "./noteTools";
import {
  addTaskTo,
  createTaskGroup,
  createTaskList,
  deleteTaskGroup,
  deleteTaskIn,
  deleteTaskList,
  listTaskLists,
  listTasks,
  updateTaskList,
} from "./taskTools";
import { withScratchDir } from "./testVault";

const note = (id: string, title: string, folderId: string | null): Item => ({
  id,
  title,
  folderId,
  body: "text",
  createdAt: "2026-01-01T00:00:00.000Z",
  updatedAt: "2026-01-02T00:00:00.000Z",
});

function put(vault: string, item: Item) {
  const path = itemFilePath(vault, item);
  mkdirSync(path.slice(0, path.lastIndexOf("/")), { recursive: true });
  writeFileSync(path, serializeItem(item));
}

/** A share record as the app writes it (see shareTools.test). */
function share(vault: string, scope: string, extra: Record<string, unknown>) {
  const dir = joinPath(vault, ".graphene", "shares");
  mkdirSync(dir, { recursive: true });
  writeFileSync(
    joinPath(dir, `${scope}.json`),
    JSON.stringify({
      v: 1,
      scope,
      name: "Trip",
      role: "owner",
      user: "me",
      state: { scope, cursor: 0, docs: {} },
      ...extra,
    }),
  );
}

const trash = (vault: string) => readdirSync(joinPath(vault, ".trash"));

test("a note goes to the trash with its file, and is no longer found", () =>
  withScratchDir("delete", async (vault) => {
    const n = note("n1", "Plan", "Work");
    put(vault, n);
    const answer = await deleteNote(vault, { id: "n1" });
    assert.equal(answer.trashed, true);
    assert.equal(existsSync(itemFilePath(vault, n)), false);
    assert.deepEqual(trash(vault), ["plan-n1.md"]);
    assert.match(
      readFileSync(joinPath(vault, ".trash", "plan-n1.md"), "utf8"),
      /text/,
    );
    await assert.rejects(readNote(vault, { id: "n1" }), /No note with id/);
    await assert.rejects(deleteNote(vault, { id: "n1" }), /No note with id/);
  }));

test("a note whose name is taken in the trash keeps both", () =>
  withScratchDir("delete", async (vault) => {
    put(vault, note("n1", "Plan", null));
    await deleteNote(vault, { id: "n1" });
    put(vault, note("n1", "Plan", null)); // the same file name again (restored, then deleted again)
    await deleteNote(vault, { id: "n1" });
    assert.equal(trash(vault).length, 2);
  }));

test("a note in a shared folder, or shared by itself, is not deleted", () =>
  withScratchDir("delete", async (vault) => {
    put(vault, note("n1", "Spain", "Trips/Spain"));
    put(vault, note("n2", "Alone", null));
    share(vault, "s1", { root: "Trips" });
    share(vault, "s2", { note: "n2" });
    await assert.rejects(
      deleteNote(vault, { id: "n1" }),
      /shared with other people/,
    );
    await assert.rejects(
      deleteNote(vault, { id: "n2" }),
      /shared with other people/,
    );
    assert.equal(
      existsSync(itemFilePath(vault, note("n1", "Spain", "Trips/Spain"))),
      true,
    );
    assert.equal(existsSync(joinPath(vault, ".trash")), false);
  }));

test("a folder is deleted only when it is empty, and not when it is shared", () =>
  withScratchDir("delete", async (vault) => {
    await createFolder(vault, { path: "Old/Inner" });
    put(vault, note("n1", "A", "Old/Inner"));
    await assert.rejects(
      deleteFolder(vault, { path: "Old" }),
      /still holds 1 note/,
    );
    await assert.rejects(
      deleteFolder(vault, { path: "Old/Inner" }),
      /still holds 1 note/,
    );
    await deleteNote(vault, { id: "n1" });
    await assert.rejects(
      deleteFolder(vault, { path: "Old" }),
      /has folders inside it/,
    );
    assert.deepEqual(await deleteFolder(vault, { path: "old/inner" }), {
      deleted: "Old/Inner",
    });
    assert.deepEqual(await deleteFolder(vault, { path: "Old" }), {
      deleted: "Old",
    });
    assert.deepEqual((await listFolders(vault)).folders, []);
    await assert.rejects(
      deleteFolder(vault, { path: "Old" }),
      /There is no folder/,
    );
    await assert.rejects(deleteFolder(vault, { path: "../x" }), /not a usable/);
    await createFolder(vault, { path: "Trips/Spain" });
    share(vault, "s1", { root: "Trips" });
    await assert.rejects(
      deleteFolder(vault, { path: "Trips/Spain" }),
      /shared with other people/,
    );
  }));

test("a task is deleted for good, with its steps, and the others stay", () =>
  withScratchDir("delete", async (vault) => {
    const a = await addTaskTo(vault, { title: "A", steps: ["one"] });
    const b = await addTaskTo(vault, { title: "B" });
    assert.deepEqual(await deleteTaskIn(vault, { id: a.id }), {
      deleted: "A",
      list: "Tasks",
    });
    assert.deepEqual(
      (await listTasks(vault, { include_done: true })).tasks.map((t) => t.id),
      [b.id],
    );
    await assert.rejects(deleteTaskIn(vault, { id: a.id }), /No task with id/);
  }));

test("a task in a shared list is not deleted", () =>
  withScratchDir("delete", async (vault) => {
    const trip = await createTaskList(vault, { name: "Trip" });
    const t = await addTaskTo(vault, { title: "Pack", list: trip.id });
    share(vault, "s1", { list: trip.id });
    await assert.rejects(
      deleteTaskIn(vault, { id: t.id }),
      /shared with other people/,
    );
    await assert.rejects(
      deleteTaskList(vault, { list: "Trip" }),
      /shared with other people/,
    );
    assert.equal((await listTasks(vault, { list: "Trip" })).tasks.length, 1);
  }));

test("a list is deleted only when it has no task, never the default list", () =>
  withScratchDir("delete", async (vault) => {
    const home = await createTaskList(vault, { name: "Home" });
    const t = await addTaskTo(vault, { title: "Mop", list: "Home" });
    await assert.rejects(
      deleteTaskList(vault, { list: "home" }),
      /still has 1 task/,
    );
    await assert.rejects(
      deleteTaskList(vault, { list: "Tasks" }),
      /default list/,
    );
    await deleteTaskIn(vault, { id: t.id });
    assert.deepEqual(await deleteTaskList(vault, { list: home.id }), {
      deleted: "Home",
    });
    assert.deepEqual(
      (await listTaskLists(vault)).lists.map((l) => l.name),
      ["Tasks"],
    );
    assert.equal(
      existsSync(joinPath(vault, ".tasks", `${home.id}.json`)),
      false,
    );
    await assert.rejects(
      deleteTaskList(vault, { list: "Home" }),
      /no list called/,
    );
  }));

test("a group is deleted and its lists stay outside any group", () =>
  withScratchDir("delete", async (vault) => {
    const g = await createTaskGroup(vault, { name: "Work" });
    await createTaskList(vault, { name: "Plans" });
    await updateTaskList(vault, { list: "Plans", group: g.id });
    assert.deepEqual(await deleteTaskGroup(vault, { group: "work" }), {
      deleted: "Work",
      lists_kept: 1,
    });
    const after = await listTaskLists(vault);
    assert.deepEqual(after.groups, []);
    assert.equal(after.lists.find((l) => l.name === "Plans")?.group, null);
    await assert.rejects(
      deleteTaskGroup(vault, { group: "Work" }),
      /no group called/,
    );
  }));
