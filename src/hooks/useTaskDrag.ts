// What dropping a dragged task, to-do list or group comes to. The drag itself is the notes' (useDragToFolder);
// the rows carry data-sort-kind "task" | "taskList" | "taskGroup" and the sidebar's lists and groups are drop targets.
import { useCallback } from "react";
import { placeNear } from "../lib/order";
import {
  compareTasks,
  sortedLists,
  type Task,
  type TaskGroup,
  type TaskIndex,
  type TaskList,
  topLevel,
} from "../lib/tasks/taskStore";
import type { DragView } from "../lib/ui/dragStore";
import { useDragToFolder } from "./useDragToFolder";
import type { TasksApi } from "./useTasks";

/**
 * The row of the sidebar's lists a drag is over that a drop there would do something to, for the tint (`undefined`: none,
 * `null`: the area outside every group): a task goes onto a list, a list onto a group or out of one.
 */
export function taskDragOver(
  { source, overId }: DragView,
  index: TaskIndex,
): string | null | undefined {
  if (source?.kind === "task")
    return typeof overId === "string" &&
      index.lists.some((l) => l.id === overId)
      ? overId
      : undefined;
  if (source?.kind === "taskList")
    return overId === null ||
      (typeof overId === "string" && index.groups.some((g) => g.id === overId))
      ? overId
      : undefined;
  return undefined;
}

export function useTaskDrag(api: TasksApi) {
  const { drag, startDrag } = useDragToFolder((source, target, near) => {
    const { index, tasks } = api;
    const listOf = (taskId: string) =>
      Object.keys(tasks).find((id) => tasks[id].some((t) => t.id === taskId));

    if (source.kind === "task") {
      if (near) {
        // Next to another task of the list's own view: the open ones, in the order shown
        const listId = listOf(near.id);
        if (!listId) return;
        const shown = tasks[listId].filter((t) => !t.done).sort(compareTasks);
        api.rankTasks(listId, placeNear(shown, source.id, near.id, near.after));
      } else if (
        typeof target === "string" &&
        index.lists.some((l) => l.id === target)
      ) {
        const from = listOf(source.id);
        if (from) api.moveTask(from, target, source.id);
      }
    } else if (source.kind === "taskList") {
      const moved = index.lists.find((l) => l.id === source.id);
      if (!moved) return;
      const aboveGroup = near && index.groups.some((g) => g.id === near.id);
      if (near && aboveGroup) {
        // Next to a group (its header's edge): outside any group, among the groups and lists there
        const ranks = placeNear(
          topLevel(index),
          source.id,
          near.id,
          near.after,
          !index.mixed,
        );
        if (moved.groupId) api.updateList(source.id, { groupId: null });
        api.rankTop(ranks);
      } else if (near) {
        // Next to another list: it takes that list's group. Outside any group it is placed among the groups too (`topLevel`)
        const anchor = index.lists.find((l) => l.id === near.id);
        if (!anchor) return;
        const groupId = anchor.groupId ?? null;
        const place = (siblings: { id: string; order?: number }[]) =>
          placeNear(
            siblings,
            source.id,
            near.id,
            near.after,
            groupId === null && !index.mixed,
          );
        const ranks = place(
          groupId === null ? topLevel(index) : sortedLists(index, groupId),
        );
        if ((moved.groupId ?? null) !== groupId)
          api.updateList(source.id, { groupId });
        if (groupId === null) api.rankTop(ranks);
        else api.rankLists(ranks);
      } else if (
        target === null ||
        (typeof target === "string" &&
          index.groups.some((g) => g.id === target))
      ) {
        // On a group: into it. On the empty space of the lists: out of its group.
        api.updateList(source.id, { groupId: target });
      }
    } else if (source.kind === "taskGroup" && near) {
      // Next to a group or to a list outside any group
      api.rankTop(
        placeNear(
          topLevel(index),
          source.id,
          near.id,
          near.after,
          !index.mixed,
        ),
      );
    }
  });

  // Stable, so the memoised rows that start a drag are not rendered again for a new function
  const startTask = useCallback(
    (e: React.PointerEvent, task: Task) =>
      startDrag(e, { kind: "task", id: task.id, label: task.title }),
    [startDrag],
  );
  const startList = useCallback(
    (e: React.PointerEvent, list: TaskList) =>
      startDrag(e, { kind: "taskList", id: list.id, label: list.name }),
    [startDrag],
  );
  const startGroup = useCallback(
    (e: React.PointerEvent, group: TaskGroup) =>
      startDrag(e, {
        kind: "taskGroup",
        id: group.id,
        label: group.name,
        parent: "",
      }),
    [startDrag],
  );

  return { drag, startTask, startList, startGroup };
}
