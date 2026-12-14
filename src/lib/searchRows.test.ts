import assert from "node:assert/strict";
import { test } from "vitest";
import type { Folder, Item } from "../types";
import { RECENT_COUNT, rowView, searchResults } from "./searchRows";
import { dueLabel } from "./tasks/taskDates";
import { makeTask } from "./tasks/taskStore";
import { formatDate } from "./utils";

const at = (day: number) =>
  `2026-06-${String(day).padStart(2, "0")}T10:00:00.000Z`;
const note = (
  id: string,
  title: string,
  day: number,
  folderId: string | null = null,
  body = "",
): Item => ({
  id,
  title,
  body,
  folderId,
  createdAt: at(day),
  updatedAt: at(day),
});
const entry = (id: string, title: string, day: number, due?: string) => ({
  listId: "l1",
  listName: "Home",
  task: makeTask({ id, title, now: at(day), due }),
});
const folders: Folder[] = [
  { id: "work", name: "Work", parentId: null, createdAt: at(1) },
  { id: "plans", name: "Plans", parentId: "work", createdAt: at(1) },
];

test("with no query the newest notes and tasks come first, and no list", () => {
  const items = [note("a", "Old", 1), note("b", "New", 5)];
  const tasks = [entry("t", "Middle task", 3)];
  const lists = [{ id: "l1", name: "Home", groupName: "" }];
  const rows = searchResults(items, tasks, lists, "  ");
  assert.deepEqual(
    rows.map((r) => r.id),
    ["b", "t", "a"],
  );
  assert.ok(rows.every((r) => r.kind !== "list"));
});

test("with no query only the newest few are listed", () => {
  const items = Array.from({ length: RECENT_COUNT + 5 }, (_, i) =>
    note(`n${i}`, `Note ${i}`, 1 + (i % 28)),
  );
  assert.equal(searchResults(items, [], [], "").length, RECENT_COUNT);
});

test("a query ranks a list above a note or task that fits as well", () => {
  const items = [note("a", "Plan", 5)];
  const tasks = [entry("t", "Plan", 4)];
  const lists = [{ id: "l9", name: "Plan", groupName: "Work" }];
  const rows = searchResults(items, tasks, lists, "plan");
  assert.equal(rows[0].kind, "list");
  assert.deepEqual(
    rows.map((r) => r.kind),
    ["list", "note", "task"],
  );
  // an equal score: the newer one first
  assert.equal(rows[1].id, "a");
});

test("a note's row shows its folder path, date and kind", () => {
  const items = [note("a", "Trip", 5, "plans", "```js\nlet x\n```")];
  const [row] = searchResults(items, [], [], "trip");
  const view = rowView(row, folders, "2026-06-10");
  assert.equal(view.title, "Trip");
  assert.equal(view.path, "Work / Plans");
  assert.equal(view.date, formatDate(at(5)));
  assert.equal(view.tag, null);
  assert.equal(view.icon, "code");
  assert.equal(view.isTask, false);
});

test("a task's row shows its list, due date, tag and tick", () => {
  const tasks = [entry("t", "Pay rent", 2, "2026-06-12")];
  const [row] = searchResults([], tasks, [], "rent");
  const view = rowView(row, folders, "2026-06-10");
  assert.equal(view.path, "Home");
  assert.equal(view.date, dueLabel("2026-06-12", "2026-06-10"));
  assert.equal(view.tag, "Task");
  assert.equal(view.icon, "task");
  assert.equal(view.isTask, true);
  assert.equal(view.done, false);
  const none = searchResults([], [entry("u", "Pay tax", 2)], [], "tax")[0];
  assert.equal(rowView(none, folders, "2026-06-10").date, "");
});

test("a list's row shows its group and no date", () => {
  const lists = [{ id: "l9", name: "Garden", groupName: "House" }];
  const [row] = searchResults([], [], lists, "garden");
  const view = rowView(row, folders, "2026-06-10");
  assert.equal(view.title, "Garden");
  assert.equal(view.path, "House");
  assert.equal(view.date, "");
  assert.equal(view.tag, "List");
  assert.equal(view.icon, "list");
});
