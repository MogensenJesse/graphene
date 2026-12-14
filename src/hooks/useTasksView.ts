import { useCallback, useMemo, useState } from "react";
import type { SidebarTab } from "../components/sidebar/sidebarTabs";
import { readPref, writePref } from "../lib/prefs";
import type { TaskFind } from "../lib/search";
import { DEFAULT_LIST_ID, orderedLists } from "../lib/tasks/taskStore";
import { useStable } from "./useLatest";
import type { useTasks } from "./useTasks";

const SIDEBAR_TAB_KEY = "graphene.sidebarTab";
const TASK_VIEW_KEY = "graphene.taskView";

/**
 * Which half of the app is on screen and what the Tasks half shows: the sidebar's tab, the list (or "my-day" / "important") that is
 * open, the task whose details are open, the task a search result lit, and the signal that sends the focus to "Add a task". The tab and
 * the list are remembered between runs. It also builds what Ctrl+K searches besides the notes.
 */
export function useTasksView(
  tasksApi: ReturnType<typeof useTasks>,
  closeFloating: () => void,
) {
  const [sidebarTab, setSidebarTab] = useState<SidebarTab>(() =>
    readPref(SIDEBAR_TAB_KEY) === "tasks" ? "tasks" : "notes",
  );
  // "my-day", "important" or a list id; a list that is gone shows the default one (see TasksPane)
  const [taskView, setTaskView] = useState(
    () => readPref(TASK_VIEW_KEY) ?? DEFAULT_LIST_ID,
  );
  const [openTaskId, setOpenTaskId] = useState<string | null>(null);
  // Goes up when "Add a task" should take the focus
  const [addTaskSignal, setAddTaskSignal] = useState(0);
  const addTask = useCallback(() => setAddTaskSignal((n) => n + 1), []);
  // A task a search result found: its row is lit in the list (the details stay shut)
  const [taskFind, setTaskFind] = useState<
    (TaskFind & { taskId: string }) | null
  >(null);

  const showNotes = () => {
    if (sidebarTab === "notes") return;
    setSidebarTab("notes");
    writePref(SIDEBAR_TAB_KEY, "notes");
  };
  const showTasks = () => {
    setSidebarTab("tasks");
    writePref(SIDEBAR_TAB_KEY, "tasks");
  };

  // Shows a list (or "my-day" / "important") and closes the task that was open
  const showTaskView = (view: string) => {
    setTaskView(view);
    writePref(TASK_VIEW_KEY, view);
    setOpenTaskId(null);
  };
  const handleSelectTaskView = useStable((view: string) => {
    showTaskView(view);
    setTaskFind(null);
    closeFloating();
  });

  // Every task with its list, for Ctrl+K
  const taskEntries = useMemo(
    () =>
      orderedLists(tasksApi.index).flatMap((l) =>
        (tasksApi.tasks[l.id] ?? []).map((task) => ({
          listId: l.id,
          listName: l.name,
          task,
        })),
      ),
    [tasksApi.index, tasksApi.tasks],
  );

  // Every task list with its group's name, for Ctrl+K
  const listEntries = useMemo(() => {
    const groups = new Map(tasksApi.index.groups.map((g) => [g.id, g.name]));
    return orderedLists(tasksApi.index).map((l) => ({
      id: l.id,
      name: l.name,
      groupName: (l.groupId && groups.get(l.groupId)) || "",
    }));
  }, [tasksApi.index]);

  return {
    sidebarTab,
    inTasks: sidebarTab === "tasks",
    showNotes,
    showTasks,
    taskView,
    showTaskView,
    handleSelectTaskView,
    openTaskId,
    setOpenTaskId,
    addTaskSignal,
    addTask,
    taskFind,
    setTaskFind,
    taskEntries,
    listEntries,
  };
}
