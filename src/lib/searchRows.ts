// What the search palette (Ctrl+K) lists, apart from how it draws it: the notes, tasks and task lists that fit a query, in the order of
// the rows, and for each row the words it shows. Pure, so it can be tested without a screen.
import type { Folder, Item, ItemKind } from "../types";
import {
  type Hit,
  type ListEntry,
  type ListHit,
  searchItems,
  searchLists,
  searchTasks,
  type TaskEntry,
  type TaskHit,
} from "./search";
import { dueLabel } from "./tasks/taskDates";
import { formatDate, getFolderPath, itemKind } from "./utils";

/** With no query the palette lists this many of the newest notes and tasks. */
export const RECENT_COUNT = 12;

/** A note, a task or a task list, as one row of the results. */
export type Result =
  | { kind: "note"; id: string; updatedAt: string; hit: Hit }
  | { kind: "task"; id: string; updatedAt: string; hit: TaskHit }
  | { kind: "list"; id: string; updatedAt: string; hit: ListHit };

const noteResult = (hit: Hit): Result => ({
  kind: "note",
  id: hit.item.id,
  updatedAt: hit.item.updatedAt,
  hit,
});
const taskResult = (hit: TaskHit): Result => ({
  kind: "task",
  id: hit.entry.task.id,
  updatedAt: hit.entry.task.updatedAt,
  hit,
});
// A list has no date: it ranks by its score, which is one above an equal note or task
const listResult = (hit: ListHit): Result => ({
  kind: "list",
  id: hit.entry.id,
  updatedAt: "",
  hit,
});
const byRecent = (a: Result, b: Result) =>
  b.updatedAt.localeCompare(a.updatedAt);

/**
 * The rows for `query`: best match first, the newer one first among equals. With no query: the newest few of each kind, taken in one
 * pass (the search itself lists newest first when it has no terms), then merged, so a vault of thousands of notes is not sorted whole.
 * Task lists have no date, so they are left out of that list.
 */
export function searchResults(
  items: Item[],
  tasks: TaskEntry[],
  lists: ListEntry[],
  query: string,
): Result[] {
  if (query.trim())
    return [
      ...searchItems(items, query).map(noteResult),
      ...searchTasks(tasks, query).map(taskResult),
      ...searchLists(lists, query).map(listResult),
    ].sort((a, b) => b.hit.score - a.hit.score || byRecent(a, b));
  return [
    ...searchItems(items, "", RECENT_COUNT).map(noteResult),
    ...searchTasks(tasks, "", RECENT_COUNT).map(taskResult),
  ]
    .sort(byRecent)
    .slice(0, RECENT_COUNT);
}

/** The words and marks of one row. */
export interface RowView {
  /** Empty when the note or task has no title: the row says "Untitled" */
  title: string;
  titleMarks: number[];
  snippet: Hit["snippet"];
  isTask: boolean;
  /** A ticked task */
  done: boolean;
  /** "Task" or "List"; a note has no tag */
  tag: "Task" | "List" | null;
  /** A note's folder path, a task's list, a list's group */
  path: string;
  /** A note's last edit, a task's due date; a list has none */
  date: string;
  /** What the icon shows: a note or code, the check of a task, the list icon */
  icon: ItemKind | "task" | "list";
}

/** What a row of the results shows. `today` is the local date, for a due date's words. */
export function rowView(r: Result, folders: Folder[], today: string): RowView {
  const { titleMarks, snippet } = r.hit;
  switch (r.kind) {
    case "note":
      return {
        title: r.hit.item.title,
        titleMarks,
        snippet,
        isTask: false,
        done: false,
        tag: null,
        path: getFolderPath(folders, r.hit.item.folderId).join(" / "),
        date: formatDate(r.hit.item.updatedAt),
        icon: itemKind(r.hit.item),
      };
    case "task": {
      const { task, listName } = r.hit.entry;
      return {
        title: task.title,
        titleMarks,
        snippet,
        isTask: true,
        done: task.done,
        tag: "Task",
        path: listName,
        date: task.due ? dueLabel(task.due, today) : "",
        icon: "task",
      };
    }
    case "list":
      return {
        title: r.hit.entry.name,
        titleMarks,
        snippet,
        isTask: false,
        done: false,
        tag: "List",
        path: r.hit.entry.groupName,
        date: "",
        icon: "list",
      };
  }
}
