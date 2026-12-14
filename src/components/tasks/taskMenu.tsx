import type { TasksApi } from "../../hooks/useTasks";
import { addDays } from "../../lib/calendar";
import { placeNear } from "../../lib/order";
import type { orderedLists, Placed } from "../../lib/tasks/taskStore";
import type { MenuEntry } from "../ui/ContextMenu";
import { pickDate } from "../ui/DatePick";
import {
  CalendarIcon,
  ChevronDownIcon,
  ChevronRightIcon,
  ChevronUpIcon,
  CircleCheckIcon,
  CopyIcon,
  FolderInputIcon,
  StarIcon,
  SunIcon,
  TextCursorInputIcon,
  TrashIcon,
} from "../ui/Icon";

/** What a task's menu needs to know about the pane it is opened in, and what it asks the pane to do. */
export interface TaskMenuContext {
  api: TasksApi;
  today: string;
  /** The view is My Day or Important: its order is not the list's own, so Move up / down are not offered */
  smart: boolean;
  /** The open tasks of the view, in the order shown */
  open: Placed[];
  lists: ReturnType<typeof orderedLists>;
  /** Opens the details pane on a task, with the focus (as the keyboard does) */
  onOpen: (id: string) => void;
  /** Opens the details pane with the title selected, ready to type over */
  onRename: (id: string) => void;
  onCopy: (text: string) => void;
  onDelete: (p: Placed) => void;
}

/** The due date choices of a task: Today, Tomorrow, a date from the picker, or none. `row` is the row the picker opens beside. */
function dueEntry(
  { api, today }: TaskMenuContext,
  p: Placed,
  row: Element | null,
): MenuEntry {
  const { task, listId: from } = p;
  const set = (due: string | null) => () =>
    api.updateTask(from, task.id, { due });
  return {
    label: "Due date",
    icon: <CalendarIcon size={14} />,
    submenu: [
      {
        label: "Today",
        checked: task.due === today,
        onSelect: set(today),
      },
      {
        label: "Tomorrow",
        checked: task.due === addDays(today, 1),
        onSelect: set(addDays(today, 1)),
      },
      {
        label: "Pick a date…",
        onSelect: () =>
          pickDate(row, task.due ?? "", today, (due) =>
            api.updateTask(from, task.id, { due }),
          ),
      },
      "separator",
      {
        label: "Remove due date",
        disabled: !task.due,
        onSelect: set(null),
      },
    ],
  };
}

/** Move up / Move down: only the open tasks of a list's own view have an order to change (as for a drag). */
function orderEntries(
  { api, smart, open }: TaskMenuContext,
  p: Placed,
): MenuEntry[] {
  const { task, listId: from } = p;
  const at =
    smart || task.done ? -1 : open.findIndex((o) => o.task.id === task.id);
  if (at === -1) return [];
  const shift = (delta: 1 | -1) => {
    const near = open[at + delta];
    if (near)
      api.rankTasks(
        from,
        placeNear(
          open.map((o) => o.task),
          task.id,
          near.task.id,
          delta > 0,
        ),
      );
  };
  return [
    {
      label: "Move up",
      icon: <ChevronUpIcon size={14} />,
      disabled: at === 0,
      onSelect: () => shift(-1),
    },
    {
      label: "Move down",
      icon: <ChevronDownIcon size={14} />,
      disabled: at === open.length - 1,
      onSelect: () => shift(1),
    },
  ];
}

/**
 * A task's right-click menu: what the star, the checkbox and the details pane do, within reach of the row. `row` is the row it was
 * opened on (the date picker opens beside it).
 */
export function taskMenuEntries(
  ctx: TaskMenuContext,
  p: Placed,
  row: Element | null = null,
): MenuEntry[] {
  const { api, today, lists, onOpen, onRename, onCopy, onDelete } = ctx;
  const { task, listId: from } = p;
  const inMyDay = task.myDay === today;
  return [
    {
      label: "Open details",
      icon: <ChevronRightIcon size={14} />,
      onSelect: () => onOpen(task.id),
    },
    {
      label: "Rename",
      icon: <TextCursorInputIcon size={14} />,
      onSelect: () => onRename(task.id),
    },
    "separator",
    {
      label: task.done ? "Mark as not done" : "Mark as done",
      icon: <CircleCheckIcon size={14} />,
      onSelect: () => api.setDone(from, task.id, !task.done),
    },
    {
      label: task.important ? "Mark as not important" : "Mark as important",
      icon: <StarIcon size={14} filled={!!task.important} />,
      onSelect: () =>
        api.updateTask(from, task.id, { important: !task.important }),
    },
    {
      label: inMyDay ? "Remove from My Day" : "Add to My Day",
      icon: <SunIcon size={14} />,
      onSelect: () =>
        api.updateTask(from, task.id, { myDay: inMyDay ? null : today }),
    },
    dueEntry(ctx, p, row),
    ...orderEntries(ctx, p),
    {
      label: "Move to list",
      icon: <FolderInputIcon size={14} />,
      submenu: lists.map((l) => ({
        label: l.name,
        checked: l.id === from,
        onSelect: () => api.moveTask(from, l.id, task.id),
      })),
    },
    "separator",
    {
      label: "Copy title",
      icon: <CopyIcon size={14} />,
      onSelect: () => onCopy(task.title),
    },
    "separator",
    {
      label: "Delete task",
      icon: <TrashIcon size={14} />,
      danger: true,
      onSelect: () => onDelete(p),
    },
  ];
}
