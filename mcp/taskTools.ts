// What the MCP server can do with a vault's to-do lists. Plain async functions like noteTools.ts; the rules for lists,
// tasks and their files are the app's own (src/lib/tasks/taskStore.ts, src/lib/tasks/taskFiles.ts), so both sides agree.
// What an assistant may delete: a task (one at a time), a list only when it is empty, a group (its lists stay). Nothing that other people
// share: that is for the user to delete in Graphene.
import { nanoid } from "nanoid";
import { searchTasks } from "../src/lib/search";
import {
  changeIndex,
  changeTasks,
  dropTasks,
  readAll,
  readIndex,
} from "../src/lib/tasks/taskFiles";
import {
  addGroup,
  addList,
  addStep,
  addTask,
  type ColorKey,
  cleanTitle,
  compareTasks,
  DEFAULT_LIST_ID,
  localDate,
  makeTask,
  openCount,
  orderedLists,
  removeGroup,
  removeList,
  removeStep,
  removeTask,
  renameGroup,
  setDone,
  smartList,
  sortedGroups,
  sortedLists,
  type Task,
  type TaskGroup,
  type TaskIndex,
  type TaskList,
  topLevel,
  updateList,
  updateStep,
  updateTask,
  withRanks,
} from "../src/lib/tasks/taskStore";
import { checkIds, rankFirst } from "./ranking";
import { sharedPlaces } from "./shareTools";
import { nodeTaskFs } from "./taskFsNode";

const fs = nodeTaskFs;
const now = () => new Date().toISOString();

const row = (task: Task, list: TaskList, today: string) => ({
  id: task.id,
  list: list.name,
  title: task.title,
  done: task.done,
  due: task.due ?? null,
  important: task.important === true,
  my_day: task.myDay === today,
  ...(task.note ? { note: task.note } : {}),
  steps: task.steps,
  created: task.createdAt,
  updated: task.updatedAt,
});

/** A list by id, or by name (any case). Without one, the default list. */
function pickList(index: TaskIndex, wanted: string | undefined): TaskList {
  const name = wanted?.trim();
  if (!name) {
    const list = index.lists.find((l) => l.id === DEFAULT_LIST_ID);
    if (list) return list;
    throw new Error("This vault has no default list.");
  }
  const byId = index.lists.find((l) => l.id === name);
  if (byId) return byId;
  const named = index.lists.filter(
    (l) => l.name.toLowerCase() === name.toLowerCase(),
  );
  if (named.length === 1) return named[0];
  const names = index.lists.map((l) => l.name).join(", ");
  throw new Error(
    named.length > 1
      ? `Several lists are called "${name}". Use a list id from list_task_lists.`
      : `There is no list called "${name}". Lists: ${names}.`,
  );
}

/** A group by id, or by name (any case). ponytail: two groups with one name (possible by hand) pick the first. */
function pickGroup(index: TaskIndex, wanted: string): TaskGroup {
  const name = wanted.trim();
  const found =
    index.groups.find((g) => g.id === name) ??
    index.groups.find((g) => g.name.toLowerCase() === name.toLowerCase());
  if (found) return found;
  throw new Error(
    `There is no group called "${wanted}". Groups: ${index.groups.map((g) => g.name).join(", ") || "none"}.`,
  );
}

async function findTask(vault: string, id: string) {
  const { index, tasks } = await readAll(fs, vault);
  for (const list of index.lists) {
    const task = tasks[list.id]?.find((t) => t.id === id);
    if (task) return { index, list, task, tasks };
  }
  throw new Error(`No task with id "${id}". Use list_tasks to find one.`);
}

// ── Read ──────────────────────────────────────────────────────────────────────

export async function listTaskLists(vault: string) {
  const { index, tasks } = await readAll(fs, vault);
  const shared = (await sharedPlaces(vault)).lists;
  const today = localDate();
  const lists = orderedLists(index);
  const groupName = (id?: string) =>
    index.groups.find((g) => g.id === id)?.name ?? null;
  return {
    my_day: openCount(
      smartList("my-day", lists, tasks, today).map((p) => p.task),
    ),
    important: openCount(
      smartList("important", lists, tasks, today).map((p) => p.task),
    ),
    open: lists.reduce((n, l) => n + openCount(tasks[l.id] ?? []), 0),
    groups: sortedGroups(index).map((g) => ({ id: g.id, name: g.name })),
    lists: lists.map((l) => ({
      id: l.id,
      name: l.name,
      group: groupName(l.groupId),
      color: l.color ?? null,
      open: openCount(tasks[l.id] ?? []),
      // Other people can read and write this list's tasks
      ...(shared.includes(l.id) ? { shared: true } : {}),
    })),
  };
}

/** Tasks across the lists (or one), soonest due first; those without a due date come last. */
export async function listTasks(
  vault: string,
  {
    list,
    due_by,
    important,
    my_day,
    include_done = false,
    limit = 100,
    query,
  }: {
    list?: string;
    due_by?: string;
    important?: boolean;
    my_day?: boolean;
    include_done?: boolean;
    limit?: number;
    query?: string;
  },
): Promise<{
  total: number;
  tasks: (ReturnType<typeof row> & { snippet?: string })[];
}> {
  const { index, tasks } = await readAll(fs, vault);
  const today = localDate();
  const lists = list ? [pickList(index, list)] : orderedLists(index);
  const rows = lists.flatMap((l) =>
    (tasks[l.id] ?? [])
      .filter(
        (t) =>
          (include_done || !t.done) &&
          (!due_by || (t.due !== undefined && t.due <= due_by)) &&
          (important === undefined || (t.important === true) === important) &&
          (my_day === undefined || (t.myDay === today) === my_day),
      )
      .sort(compareTasks)
      .map((t) => ({ task: t, list: l })),
  );
  rows.sort((a, b) =>
    (a.task.due ?? "9999").localeCompare(b.task.due ?? "9999"),
  ); // stable: the lists' own order is kept within a day
  const needle = query?.trim();
  if (needle) {
    // The app's own task search (title, note and steps; in:list), best match first
    const hits = searchTasks(
      rows.map((r) => ({
        listId: r.list.id,
        listName: r.list.name,
        task: r.task,
      })),
      needle,
      Math.max(rows.length, 1),
    );
    return {
      total: hits.length,
      tasks: hits.slice(0, limit).map((h) => ({
        ...row(
          h.entry.task,
          { id: h.entry.listId, name: h.entry.listName },
          today,
        ),
        ...(h.snippet
          ? { snippet: h.snippet.before + h.snippet.match + h.snippet.after }
          : {}),
      })),
    };
  }
  return {
    total: rows.length,
    tasks: rows.slice(0, limit).map((r) => row(r.task, r.list, today)),
  };
}

// ── Write ─────────────────────────────────────────────────────────────────────

export async function addTaskTo(
  vault: string,
  {
    list,
    title,
    due,
    note,
    important,
    my_day,
    steps = [],
  }: {
    list?: string;
    title: string;
    due?: string;
    note?: string;
    important?: boolean;
    my_day?: boolean;
    steps?: string[];
  },
) {
  const target = pickList(await readIndex(fs, vault), list);
  const at = now();
  const task = makeTask({
    id: nanoid(),
    title,
    now: at,
    due,
    note,
    important,
    myDay: my_day ? localDate() : undefined,
    steps: steps
      .map((s) => ({ id: nanoid(), title: s.trim(), done: false }))
      .filter((s) => s.title),
  });
  if (!task.title) throw new Error("A task needs a title.");
  await changeTasks(fs, vault, target.id, (t) => addTask(t, task));
  return row(task, target, localDate());
}

export async function updateTaskIn(
  vault: string,
  {
    id,
    title,
    due,
    note,
    important,
    my_day,
    list,
    add_steps = [],
    edit_steps = [],
    remove_steps = [],
  }: {
    id: string;
    title?: string;
    due?: string | null;
    note?: string | null;
    important?: boolean;
    my_day?: boolean;
    list?: string;
    add_steps?: string[];
    edit_steps?: { id: string; title: string }[];
    remove_steps?: string[];
  },
) {
  const found = await findTask(vault, id);
  // The step ids are checked before anything is written
  for (const s of [...edit_steps.map((e) => e.id), ...remove_steps])
    if (!found.task.steps.some((x) => x.id === s))
      throw new Error(
        `The task has no step "${s}". Step ids are in list_tasks.`,
      );
  if (edit_steps.some((e) => !cleanTitle(e.title)))
    throw new Error("A step needs a title.");
  const today = localDate();
  const at = now();
  const to = list ? pickList(found.index, list) : found.list;
  if (to.id !== found.list.id) {
    const shared = (await sharedPlaces(vault)).lists;
    const one = [found.list, to].find((l) => shared.includes(l.id));
    if (one)
      throw new Error(
        `The list "${one.name}" is shared with other people, so moving the task changes who can read it: move it in Graphene.`,
      );
  }
  const patch = {
    title,
    due,
    note,
    important,
    myDay: my_day === undefined ? undefined : my_day ? today : null,
  };
  const steps = add_steps.filter((s) => s.trim());
  const change = (tasks: Task[]) => {
    let next = updateTask(tasks, id, patch, at);
    for (const e of edit_steps)
      next = updateStep(next, id, e.id, { title: e.title }, at);
    for (const s of remove_steps) next = removeStep(next, id, s, at);
    for (const s of steps)
      next = addStep(next, id, { id: nanoid(), title: s, done: false }, at);
    return next;
  };
  const tasks = await changeTasks(fs, vault, found.list.id, change);
  const task = tasks.find((t) => t.id === id) ?? found.task;
  if (to.id !== found.list.id) {
    // Into the new list first, then out of the old one: a crash in between leaves two copies, never none
    await changeTasks(fs, vault, to.id, (t) => addTask(t, task));
    await changeTasks(fs, vault, found.list.id, (t) => removeTask(t, id));
  }
  return row(task, to, today);
}

export async function completeTaskIn(
  vault: string,
  { id, done = true, step }: { id: string; done?: boolean; step?: string },
) {
  const found = await findTask(vault, id);
  const at = now();
  if (step !== undefined && !found.task.steps.some((s) => s.id === step))
    throw new Error(
      `The task has no step "${step}". Step ids are in list_tasks.`,
    );
  const tasks = await changeTasks(fs, vault, found.list.id, (t) =>
    step === undefined
      ? setDone(t, id, done, at)
      : updateStep(t, id, step, { done }, at),
  );
  const task = tasks.find((t) => t.id === id) ?? found.task;
  return row(task, found.list, localDate());
}

export async function createTaskList(
  vault: string,
  { name, group }: { name: string; group?: string },
) {
  const index = await readIndex(fs, vault);
  const clean = name.trim();
  if (!clean) throw new Error("A list needs a name.");
  if (index.lists.some((l) => l.name.toLowerCase() === clean.toLowerCase()))
    throw new Error(`There is a list called "${clean}" already.`);
  const target = group?.trim() ? pickGroup(index, group) : undefined;
  const list: TaskList = {
    id: nanoid(),
    name: clean,
    ...(target ? { groupId: target.id } : {}),
  };
  await changeIndex(fs, vault, (i) => addList(i, list));
  return { id: list.id, name: list.name, group: target?.name ?? null };
}

export async function createTaskGroup(
  vault: string,
  { name }: { name: string },
) {
  const index = await readIndex(fs, vault);
  const clean = cleanTitle(name);
  if (!clean) throw new Error("A group needs a name.");
  if (index.groups.some((g) => g.name.toLowerCase() === clean.toLowerCase()))
    throw new Error(`There is a group called "${clean}" already.`);
  const group: TaskGroup = { id: nanoid(), name: clean };
  await changeIndex(fs, vault, (i) => addGroup(i, group));
  return { id: group.id, name: group.name };
}

export async function renameTaskGroup(
  vault: string,
  { group, name }: { group: string; name: string },
) {
  const index = await readIndex(fs, vault);
  const target = pickGroup(index, group);
  const clean = cleanTitle(name);
  if (!clean) throw new Error("A group needs a name.");
  if (
    index.groups.some(
      (g) => g.id !== target.id && g.name.toLowerCase() === clean.toLowerCase(),
    )
  )
    throw new Error(`There is a group called "${clean}" already.`);
  await changeIndex(fs, vault, (i) => renameGroup(i, target.id, clean));
  return { id: target.id, name: clean };
}

/** Renames a list and/or puts it into a group (null takes it out of its group). Its tasks stay where they are. */
export async function updateTaskList(
  vault: string,
  {
    list,
    name,
    group,
    color,
  }: {
    list: string;
    name?: string;
    group?: string | null;
    color?: ColorKey | null;
  },
) {
  const index = await readIndex(fs, vault);
  const target = pickList(index, list);
  const clean = name === undefined ? undefined : cleanTitle(name);
  if (clean !== undefined) {
    if (!clean) throw new Error("A list needs a name.");
    if (
      index.lists.some(
        (l) =>
          l.id !== target.id && l.name.toLowerCase() === clean.toLowerCase(),
      )
    )
      throw new Error(`There is a list called "${clean}" already.`);
  }
  const groupId =
    group === undefined || group === null ? group : pickGroup(index, group).id;
  const after = await changeIndex(fs, vault, (i) =>
    updateList(i, target.id, { name: clean, groupId, color }),
  );
  const saved = after.lists.find((l) => l.id === target.id) ?? target;
  return {
    id: saved.id,
    name: saved.name,
    group: after.groups.find((g) => g.id === saved.groupId)?.name ?? null,
    color: saved.color ?? null,
  };
}

// ── Delete ────────────────────────────────────────────────────────────────────

const sharedWithOthers = (what: string) =>
  new Error(`${what} is shared with other people: delete it in Graphene.`);

/** Removes one task, with its steps. It is gone for good: the app's undo is only for what the user deletes there. */
export async function deleteTaskIn(vault: string, { id }: { id: string }) {
  const found = await findTask(vault, id);
  if ((await sharedPlaces(vault)).lists.includes(found.list.id))
    throw sharedWithOthers(`The list "${found.list.name}"`);
  await changeTasks(fs, vault, found.list.id, (t) => removeTask(t, id));
  return { deleted: found.task.title, list: found.list.name };
}

/** Removes a list that has no task in it (ticked ones count). Not the default list. */
export async function deleteTaskList(
  vault: string,
  { list }: { list: string },
) {
  const { index, tasks } = await readAll(fs, vault);
  const target = pickList(index, list);
  if (target.id === DEFAULT_LIST_ID)
    throw new Error("The default list cannot be deleted.");
  if ((await sharedPlaces(vault)).lists.includes(target.id))
    throw sharedWithOthers(`The list "${target.name}"`);
  const held = tasks[target.id]?.length ?? 0;
  if (held > 0)
    throw new Error(
      `The list "${target.name}" still has ${held} task${held === 1 ? "" : "s"}. Move them with update_task, or delete them with delete_task, first.`,
    );
  await changeIndex(fs, vault, (i) => removeList(i, target.id));
  await dropTasks(fs, vault, target.id);
  return { deleted: target.name };
}

/** Removes a group. Its lists stay, outside any group. */
export async function deleteTaskGroup(
  vault: string,
  { group }: { group: string },
) {
  const index = await readIndex(fs, vault);
  const target = pickGroup(index, group);
  const kept = index.lists.filter((l) => l.groupId === target.id).length;
  await changeIndex(fs, vault, (i) => removeGroup(i, target.id));
  return { deleted: target.name, lists_kept: kept };
}

// ── Order ──────────────────────────────────────────────────
// Each puts the ones named first, in that order; the others follow as they were (mcp/ranking.ts).

/** Tasks first in a list. */
export async function orderTasks(
  vault: string,
  { list, ids }: { list?: string; ids: string[] },
) {
  const { index, tasks } = await readAll(fs, vault);
  const target = pickList(index, list);
  const siblings = tasks[target.id] ?? [];
  checkIds(
    ids,
    siblings.map((t) => t.id),
    `the tasks of "${target.name}"`,
  );
  const named = new Set(ids);
  const ranks = rankFirst(
    ids,
    siblings.filter((t) => !named.has(t.id)).map((t) => t.order),
  );
  await changeTasks(fs, vault, target.id, (t) => withRanks(t, ranks));
  return { list: target.name, first: ids };
}

/** Lists first among the lists of one group (or of those outside any group). The default list has its own row and no rank. */
export async function orderTaskLists(
  vault: string,
  { group, ids }: { group?: string; ids: string[] },
) {
  const index = await readIndex(fs, vault);
  const place = group?.trim() ? pickGroup(index, group) : null;
  const siblings = sortedLists(index, place?.id ?? null);
  const picked = ids.map((w) => {
    const l = pickList(index, w);
    if (l.id === DEFAULT_LIST_ID)
      throw new Error(
        `The default list (${l.name}) has its own row and cannot be ordered.`,
      );
    return l.id;
  });
  checkIds(
    picked,
    siblings.map((l) => l.id),
    place ? `the lists of "${place.name}"` : "the lists outside any group",
  );
  const named = new Set(picked);
  // Once groups and lists share one order, "first" means first of all of them
  const pool: { id: string; order?: number }[] =
    place || !index.mixed ? siblings : topLevel(index);
  const ranks = rankFirst(
    picked,
    pool.filter((l) => !named.has(l.id)).map((l) => l.order),
  );
  await changeIndex(fs, vault, (i) => ({
    ...i,
    lists: withRanks(i.lists, ranks),
  }));
  return { group: place?.name ?? null, first: picked };
}

/** Groups first among the groups. */
export async function orderTaskGroups(
  vault: string,
  { ids }: { ids: string[] },
) {
  const index = await readIndex(fs, vault);
  const picked = ids.map((w) => pickGroup(index, w).id);
  checkIds(
    picked,
    index.groups.map((g) => g.id),
    "the groups",
  );
  const named = new Set(picked);
  const pool: { id: string; order?: number }[] = index.mixed
    ? topLevel(index)
    : index.groups;
  const ranks = rankFirst(
    picked,
    pool.filter((g) => !named.has(g.id)).map((g) => g.order),
  );
  await changeIndex(fs, vault, (i) => ({
    ...i,
    groups: withRanks(i.groups, ranks),
  }));
  return { first: picked };
}
