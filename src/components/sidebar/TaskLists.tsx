// src/components/sidebar/TaskLists.tsx
import { memo, type ReactNode, useContext, useState } from "react";
import { useDragValue } from "../../hooks/useDragToFolder";
import { useEscape } from "../../hooks/useEscape";
import { taskDragOver } from "../../hooks/useTaskDrag";
import type { TasksApi } from "../../hooks/useTasks";
import { VaultPathContext } from "../../lib/attachmentStore";
import type { DragStore } from "../../lib/dragStore";
import { perfRender } from "../../lib/perf";
import { IS_TOUCH } from "../../lib/platform";
import { pointBelow } from "../../lib/popoverBounds";
import { isFolderCollapsed, setFolderCollapsed } from "../../lib/prefs";
import {
  DEFAULT_LIST_ID,
  openCount,
  orderedLists,
  smartList,
  sortedGroups,
  sortedLists,
  type TaskGroup,
  type TaskList,
} from "../../lib/taskStore";
import { shareOf, useShareMarks } from "../sharing/ShareContext";
import ConfirmBar from "../ui/ConfirmBar";
import type { MenuEntry } from "../ui/ContextMenu";
import { useContextMenu } from "../ui/ContextMenuProvider";
import {
  ChevronRightIcon,
  EllipsisIcon,
  FolderPlusIcon,
  HouseIcon,
  ListIcon,
  PlusIcon,
  SearchIcon,
  StarIcon,
  SunIcon,
  TextCursorInputIcon,
  TrashIcon,
  UsersIcon,
} from "../ui/Icon";
import IconButton from "../ui/IconButton";
import InlineInput from "../ui/InlineInput";
import Tooltip from "../ui/Tooltip";
import {
  ColorDot,
  deleteListQuestion,
  deleteListWithUndo,
  listEntries,
  shiftEntries,
} from "./listMenu";

const groupKey = (id: string) => `group:${id}`;

interface TaskListsProps {
  api: TasksApi;
  /** "my-day", "important", or a list id */
  selected: string;
  onSelect: (view: string) => void;
  onOpenSearch: () => void;
  /** A list or group was deleted: the app offers the Undo (`what` is the word before the name, "the list "). */
  onDeleted: (what: string, title: string, undo: () => void) => void;
  /** A press on a list or group row that may start a drag (see useDragToFolder). */
  onListPointerDown?: (e: React.PointerEvent, list: TaskList) => void;
  onGroupPointerDown?: (e: React.PointerEvent, group: TaskGroup) => void;
  /** The drag of a list or group: which row it is over is read from here, so a frame of the drag renders nothing. */
  drag: DragStore;
}

/** The Tasks tab of the sidebar: My Day, Important and the default list, then the other lists, some of them in groups. */
function TaskLists({
  api,
  selected,
  onSelect,
  onOpenSearch,
  onDeleted,
  onListPointerDown,
  onGroupPointerDown,
  drag,
}: TaskListsProps) {
  perfRender("TaskLists");
  const { index, tasks, today } = api;
  // Which row a drag is over: undefined = none, null = the area outside every group, else a list or group id
  const dragOverId = useDragValue(drag, (view) => taskDragOver(view, index));
  const { open, openAt } = useContextMenu();
  const vault = useContext(VaultPathContext) ?? "";
  // The box for a new list or group (a list can be made inside a group), what is being renamed, what waits for a yes
  const [adding, setAdding] = useState<{
    kind: "list" | "group";
    groupId?: string;
  } | null>(null);
  const [renaming, setRenaming] = useState<string | null>(null);
  const [confirming, setConfirming] = useState<string | null>(null);
  // Re-rendered after a group is opened or closed; the state itself is in prefs
  const [, setTick] = useState(0);
  useEscape(() => setConfirming(null), { active: confirming !== null });

  const all = orderedLists(index);
  const countOf = (l: TaskList) => openCount(tasks[l.id] ?? []);
  const smartCount = (key: "my-day" | "important") =>
    openCount(smartList(key, all, tasks, today).map((p) => p.task));
  const groups = sortedGroups(index);
  const ungrouped = sortedLists(index, null);
  const home = index.lists.find((l) => l.id === DEFAULT_LIST_ID);

  // A row above the lists: My Day, Important and the default list. Only a list is a drop target
  const navRow = (
    id: string,
    icon: ReactNode,
    label: string,
    count: number,
  ) => (
    <button
      key={id}
      type="button"
      className={`sidebar__nav-item${selected === id ? " sidebar__nav-item--active" : ""}${dragOverId === id ? " sidebar__nav-item--drag-over" : ""}`}
      aria-current={selected === id ? "true" : undefined}
      data-folder-drop-id={id === DEFAULT_LIST_ID ? id : undefined}
      onClick={() => onSelect(id)}
    >
      {icon}
      <span>{label}</span>
      {count > 0 && <span className="sidebar__nav-count">{count}</span>}
    </button>
  );

  const finishAdd = (name: string) => {
    if (adding?.kind === "group") api.addGroup(name);
    else {
      const id = api.addList(name, adding?.groupId);
      if (id) onSelect(id);
    }
    if (adding?.groupId)
      setFolderCollapsed(vault, groupKey(adding.groupId), false);
    setAdding(null);
  };

  const shareMarks = useShareMarks();

  // The list's menu (right-click and "…"), the same one the heading of the Tasks pane offers
  const entriesOf = (list: TaskList): MenuEntry[] =>
    listEntries(api, list, {
      rename: () => setRenaming(list.id),
      remove: () => setConfirming(list.id),
      share: () =>
        shareMarks.open({ kind: "list", id: list.id, name: list.name }),
    });

  const groupEntries = (group: TaskGroup): MenuEntry[] => [
    {
      label: "New list here",
      icon: <ListIcon size={14} />,
      onSelect: () => setAdding({ kind: "list", groupId: group.id }),
    },
    {
      label: "Rename",
      icon: <TextCursorInputIcon size={14} />,
      onSelect: () => setRenaming(group.id),
    },
    ...shiftEntries(groups, group.id, api.rankGroups),
    "separator",
    {
      label: "Delete group",
      icon: <TrashIcon size={14} />,
      danger: true,
      onSelect: () => setConfirming(group.id),
    },
  ];

  // The question under a row that waits for a yes; the id in `confirming` says which row. Escape and Cancel drop it
  const confirmBar = (question: string, onConfirm: () => void) => (
    <ConfirmBar
      question={question}
      onConfirm={() => {
        setConfirming(null);
        onConfirm();
      }}
      onCancel={() => setConfirming(null)}
    />
  );

  const emptyEntries = (): MenuEntry[] => [
    {
      label: "New list",
      icon: <ListIcon size={14} />,
      onSelect: () => setAdding({ kind: "list" }),
    },
    {
      label: "New group of lists",
      icon: <FolderPlusIcon size={14} />,
      onSelect: () => setAdding({ kind: "group" }),
    },
  ];

  const addRow = (kind: "list" | "group") => (
    <div className="sidebar__folder-add-row">
      <InlineInput
        className="sidebar__folder-add-input"
        placeholder={kind === "list" ? "List name…" : "Group name…"}
        onCommit={finishAdd}
        onCancel={() => setAdding(null)}
      />
    </div>
  );

  const listRow = (list: TaskList) => {
    const count = countOf(list);
    const isSelected = selected === list.id;
    return (
      <div
        key={list.id}
        className="task-list-row__group"
        data-folder-drop-id={list.id}
        data-sort-kind="taskList"
        data-sort-id={list.id}
        data-sort-parent={list.groupId ?? ""}
      >
        {/* biome-ignore lint/a11y/noStaticElementInteractions: right-click is a mouse shortcut; the "…" button has the same menu */}
        <div
          className={`task-list-row${isSelected ? " task-list-row--selected" : ""}${dragOverId === list.id ? " task-list-row--drag-over" : ""}`}
          onContextMenu={(e) => {
            if (renaming === list.id) return; // keep the input's own copy/paste menu
            open(e, entriesOf(list));
          }}
        >
          {renaming === list.id ? (
            <InlineInput
              initial={list.name}
              className="folder-row__rename-input"
              ariaLabel="List name"
              onCommit={(name) => {
                if (name !== list.name) api.updateList(list.id, { name });
                setRenaming(null);
              }}
              onCancel={() => setRenaming(null)}
            />
          ) : (
            <button
              type="button"
              className="task-list-row__name"
              aria-current={isSelected ? "true" : undefined}
              onPointerDown={(e) => onListPointerDown?.(e, list)}
              onClick={() => onSelect(list.id)}
            >
              <ColorDot color={list.color} />
              <span className="task-list-row__label">{list.name}</span>
              {shareOf(shareMarks.shares, "list", list.id) && (
                <span
                  className="shared-mark"
                  role="img"
                  aria-label="Shared"
                  title="Shared"
                >
                  <UsersIcon size={12} />
                </span>
              )}
              {count > 0 && (
                <span className="task-list-row__count">{count}</span>
              )}
            </button>
          )}
          {IS_TOUCH && (
            // A mouse has right-click; a touch screen has nothing that shows a long press opens the menu
            <div className="folder-row__actions">
              <Tooltip label="List options">
                <IconButton
                  size="sm"
                  aria-label={`Options for ${list.name}`}
                  aria-haspopup="menu"
                  onClick={(e) => {
                    openAt(...pointBelow(e.currentTarget), entriesOf(list));
                  }}
                >
                  <EllipsisIcon size={13} />
                </IconButton>
              </Tooltip>
            </div>
          )}
        </div>
        {confirming === list.id &&
          confirmBar(deleteListQuestion(list, tasks[list.id] ?? []), () =>
            deleteListWithUndo(api, list, selected, onSelect, onDeleted),
          )}
      </div>
    );
  };

  const groupRow = (group: TaskGroup) => {
    const own = sortedLists(index, group.id);
    const expanded = !isFolderCollapsed(vault, groupKey(group.id));
    const adding_here = adding?.kind === "list" && adding.groupId === group.id;
    return (
      <div
        key={group.id}
        className="folder-row__group"
        data-folder-drop-id={group.id}
        data-sort-kind="taskGroup"
        data-sort-id={group.id}
        data-sort-parent=""
      >
        {/* biome-ignore lint/a11y/noStaticElementInteractions: right-click is a mouse shortcut; the "…" button has the same menu */}
        <div
          className={`folder-row${dragOverId === group.id ? " folder-row--drag-over" : ""}`}
          onContextMenu={(e) => {
            if (renaming === group.id) return;
            open(e, groupEntries(group));
          }}
        >
          {renaming === group.id ? (
            <InlineInput
              initial={group.name}
              className="folder-row__rename-input"
              ariaLabel="Group name"
              onCommit={(name) => {
                if (name !== group.name) api.renameGroup(group.id, name);
                setRenaming(null);
              }}
              onCancel={() => setRenaming(null)}
            />
          ) : (
            <button
              type="button"
              className="folder-row__name"
              aria-expanded={expanded}
              onPointerDown={(e) => onGroupPointerDown?.(e, group)}
              onClick={() => {
                setFolderCollapsed(vault, groupKey(group.id), expanded);
                setTick((n) => n + 1);
              }}
            >
              <span className="folder-row__label">{group.name}</span>
              <span
                className={`folder-row__chevron chevron-turn${expanded ? " chevron-turn--open" : ""}`}
                aria-hidden="true"
              >
                <ChevronRightIcon size={12} />
              </span>
            </button>
          )}
          <div className="folder-row__actions">
            <Tooltip label="New list here">
              <IconButton
                size="sm"
                aria-label={`New list in ${group.name}`}
                onClick={() => setAdding({ kind: "list", groupId: group.id })}
              >
                <PlusIcon size={13} />
              </IconButton>
            </Tooltip>
            {IS_TOUCH && (
              <Tooltip label="Group options">
                <IconButton
                  size="sm"
                  aria-label={`Options for ${group.name}`}
                  aria-haspopup="menu"
                  onClick={(e) => {
                    openAt(...pointBelow(e.currentTarget), groupEntries(group));
                  }}
                >
                  <EllipsisIcon size={13} />
                </IconButton>
              </Tooltip>
            )}
          </div>
        </div>
        {confirming === group.id &&
          confirmBar(
            // Only the group goes: its lists, and their tasks, stay in the list of lists (see removeGroup)
            `Delete the group “${group.name}”?${
              own.length > 0
                ? ` Its ${own.length} ${own.length === 1 ? "list stays" : "lists stay"}, outside any group.`
                : ""
            }`,
            () => {
              const gone = api.deleteGroup(group.id);
              if (gone)
                onDeleted("the group ", group.name, () =>
                  api.restoreGroup(gone),
                );
            },
          )}
        {((expanded && own.length > 0) || adding_here) && (
          <div className="folder-row__children">
            {adding_here && addRow("list")}
            {expanded && own.map(listRow)}
          </div>
        )}
      </div>
    );
  };

  return (
    <>
      <nav className="sidebar__nav">
        <button
          type="button"
          className="sidebar__nav-item"
          onClick={onOpenSearch}
        >
          <SearchIcon size={16} />
          <span>Search</span>
          <span className="sidebar__nav-count sidebar__nav-count--keys">
            Ctrl+K
          </span>
        </button>
        {navRow(
          "my-day",
          <SunIcon size={16} />,
          "My Day",
          smartCount("my-day"),
        )}
        {navRow(
          "important",
          <StarIcon size={16} />,
          "Important",
          smartCount("important"),
        )}
        {/* The default list: where a task goes that is not added to a list. A task can be dropped on it, like on a list */}
        {home &&
          navRow(home.id, <HouseIcon size={16} />, home.name, countOf(home))}
      </nav>

      {/* biome-ignore lint/a11y/noStaticElementInteractions: right-click is a mouse shortcut; the buttons in the header do the same */}
      <div
        className={`sidebar__folders${dragOverId === null ? " sidebar__folders--drag-over" : ""}`}
        data-folder-drop-id="unfiled"
        data-scrollbar
        onContextMenu={(e) => open(e, emptyEntries())}
      >
        <div className="sidebar__folders-header">
          <span className="sidebar__folders-label">Lists</span>
          <div className="sidebar__folders-tools">
            {/* The same button as "New folder" on the Notes tab; two kinds of thing start here, so it opens a menu */}
            <Tooltip label="New list or group">
              <IconButton
                size="sm"
                aria-label="New list or group of lists"
                aria-haspopup="menu"
                onClick={(e) =>
                  openAt(...pointBelow(e.currentTarget), emptyEntries())
                }
              >
                <FolderPlusIcon size={13} />
              </IconButton>
            </Tooltip>
          </div>
        </div>

        {adding?.kind === "group" && addRow("group")}
        {groups.map(groupRow)}
        {adding?.kind === "list" && !adding.groupId && addRow("list")}
        {ungrouped.map(listRow)}
      </div>
    </>
  );
}

export default memo(TaskLists);
