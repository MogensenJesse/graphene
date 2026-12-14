import { getCurrentWindow } from "@tauri-apps/api/window";
import { readFile } from "@tauri-apps/plugin-fs";
import {
  lazy,
  memo,
  Suspense,
  startTransition,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import type {
  OpenSettings,
  SettingsTab,
} from "./components/dialogs/SettingsDialog";
import TrashView from "./components/dialogs/TrashView";
import VaultMissingBar from "./components/dialogs/VaultMissingBar";
import VaultPicker from "./components/dialogs/VaultPicker";
import VaultUnavailable from "./components/dialogs/VaultUnavailable";
import NoteDetail from "./components/note/NoteDetail";
import NoteEditor from "./components/note/NoteEditor";
import NotePending from "./components/note/NotePending";
import {
  type ShareChange,
  ShareProvider,
  type ShareTarget,
  shareChange,
  shareOf,
} from "./components/sharing/ShareContext";
import BottomBar from "./components/sidebar/BottomBar";
import {
  colorEntry,
  duplicateEntry,
  moveToEntry,
  revealEntries,
  shareEntry,
  trashEntry,
} from "./components/sidebar/menuEntries";
import NewFab from "./components/sidebar/NewFab";
import { newItemEntries } from "./components/sidebar/newKinds";
import Sidebar, { type SidebarActions } from "./components/sidebar/Sidebar";
import type { SidebarTab } from "./components/sidebar/sidebarTabs";
import TaskLists from "./components/sidebar/TaskLists";
import { commitTaskFields } from "./components/tasks/TaskDetail";
import TasksPane from "./components/tasks/TasksPane";
import type { MenuEntry } from "./components/ui/ContextMenu";
import ContextMenuProvider, {
  useContextMenu,
} from "./components/ui/ContextMenuProvider";
import DragGhost from "./components/ui/DragGhost";
import ErrorToast from "./components/ui/ErrorToast";
import HeaderActions from "./components/ui/HeaderActions";
import {
  GearIcon,
  HistoryIcon,
  PlusIcon,
  SearchIcon,
} from "./components/ui/Icon";
import SidebarToggle from "./components/ui/SidebarToggle";
import SyncLine from "./components/ui/SyncLine";
import UndoBars from "./components/ui/UndoBars";
import WindowControls from "./components/ui/WindowControls";
import { useAndroidLifecycle } from "./hooks/useAndroidLifecycle";
import { BackCovered } from "./hooks/useBack";
import { useDeleteUndo } from "./hooks/useDeleteUndo";
import { useEditConflict } from "./hooks/useEditConflict";
import { useFileDrop } from "./hooks/useFileDrop";
import type { SearchMark } from "./hooks/useFind";
import { useFirstSignIn } from "./hooks/useFirstSignIn";
import { useFolderActions } from "./hooks/useFolderActions";
import { useFolderCascades } from "./hooks/useFolderCascades";
import { useFolders } from "./hooks/useFolders";
import type { AddItemFields, UpdateItemFields } from "./hooks/useItems";
import { useItems } from "./hooks/useItems";
import { useKeyboardShortcuts } from "./hooks/useKeyboardShortcuts";
import { useStable } from "./hooks/useLatest";
import { usePathActions } from "./hooks/usePathActions";
import { usePhoneNav } from "./hooks/usePhoneNav";
import { useRowItems } from "./hooks/useRowItems";
import { useShares } from "./hooks/useShares";
import { useSync } from "./hooks/useSync";
import { useSyncedScope } from "./hooks/useSyncedScope";
import { useTaskDrag } from "./hooks/useTaskDrag";
import { useTasks } from "./hooks/useTasks";
import { useUpdater } from "./hooks/useUpdater";
import { useVaultGone } from "./hooks/useVaultGone";
import { useVaultRefresh } from "./hooks/useVaultRefresh";
import { useVaults, type Vaults } from "./hooks/useVaults";
import { saveImage, VaultPathContext } from "./lib/attachmentStore";
import { DROP_HINT, DROP_HINT_PICTURES, DROP_HINT_TASKS } from "./lib/fileDrop";
import { noteColor, withColor } from "./lib/fileFormat";
import { loadVault } from "./lib/itemFiles";
import { leaveGate } from "./lib/leaveGate";
import { doneLast, moveTaskItem, toggleTaskAt } from "./lib/markdownFormat";
import { compareFoldersManual } from "./lib/order";
import { extOf } from "./lib/paths";
import { perfMark, perfMarkAfterPaint, perfRender } from "./lib/perf";
import { IS_ANDROID, IS_TOUCH } from "./lib/platform";
import { readPref, writePref } from "./lib/prefs";
import { reportError, reportNotice } from "./lib/reportError";
import { restoreNotice } from "./lib/restoreNotice";
import type { TaskFind } from "./lib/search";
import type { NoteVersion } from "./lib/sync/history";
import { conflictCopies } from "./lib/sync/syncMessages";
import {
  type ColorKey,
  DEFAULT_LIST_ID,
  orderedLists,
  type Task,
} from "./lib/taskStore";
import { showWindow } from "./lib/windowShow";
import type { Item, ItemKind } from "./types";

// Dialogs that open on demand are scripts of their own, so they are not in the first one; the first open waits for one small file
const SearchPalette = lazy(() => import("./components/dialogs/SearchPalette"));
const SettingsDialog = lazy(
  () => import("./components/dialogs/SettingsDialog"),
);
const UpdateDialog = lazy(() => import("./components/dialogs/UpdateDialog"));
const ShareDialog = lazy(() => import("./components/dialogs/ShareDialog"));
const SignInDialog = lazy(() => import("./components/dialogs/SignInDialog"));
const MoveShareDialog = lazy(
  () => import("./components/dialogs/MoveShareDialog"),
);
const VersionHistory = lazy(
  () => import("./components/dialogs/VersionHistory"),
);

type Mode = "new" | "detail" | "edit" | "trash";

const SIDEBAR_TAB_KEY = "graphene.sidebarTab";
const TASK_VIEW_KEY = "graphene.taskView";
// The longest the window waits for pending writes before it closes (or the updater installs)
const FLUSH_CAP_MS = 2000;

const appWindow = getCurrentWindow();

interface MainAppProps {
  vaultPath: string;
  vaults: Vaults;
  updateAvailable: boolean;
  onShowUpdate: () => void;
  /** Set by MainApp: save the editor, commit a task field being typed in, and wait for the writes; resolves false when a note could not be saved (`leaving`: the window is going away, so failed notes are tried again first). Owned by App, so the window close and the updater reach it too */
  flushRef: React.RefObject<((leaving?: boolean) => Promise<boolean>) | null>;
  onOpenSettings: OpenSettings;
}

// Everything that belongs to one open vault. App gives it a `key`, so switching vaults starts it fresh:
// lists, selection, drafts and effects all reset.
//
// Renders: this component renders for every change of the notes, a batch of texts included, so
// what it hands to the big children (Sidebar, NoteDetail, NoteEditor, TasksPane, TaskLists) must be the same values while nothing in
// them changed: data that keeps its identity (`useRowItems`, the memoised `tasksApi`, `vaults`) and functions made with `useStable`
// (or `useCallback`), which keep theirs and run the newest code. The children are `memo`.
function MainApp({
  vaultPath,
  vaults,
  updateAvailable,
  onShowUpdate,
  flushRef,
  onOpenSettings,
}: MainAppProps) {
  perfRender("MainApp");
  const { open } = useContextMenu();
  const {
    items,
    setItems,
    trashed,
    itemsRef,
    addItem,
    updateItem,
    deleteItem,
    moveItem,
    restoreItem,
    deleteForever,
    emptyTrash,
    landed,
    unsaved,
    settled: notesSettled,
    adoptScan,
    scanned,
    files,
    loadBodies,
    indexing,
    loadTrashList,
    rereadTrash,
    trashLoaded,
    trashCount,
  } = useItems(vaultPath);
  // What the sidebar draws its rows from: the same array and objects while no row looks different, so a batch of texts does not
  // render it. The note itself, text included, is asked for by id (a menu that copies it)
  const rows = useRowItems(items);
  const getNote = useCallback(
    (id: string) => itemsRef.current.find((i) => i.id === id),
    [itemsRef],
  );

  const { onDeleteCascade, onRenameCascade, onRestoreNotes } =
    useFolderCascades(itemsRef, updateItem);

  const {
    folders,
    setFolders,
    addFolder,
    updateFolder,
    deleteFolder,
    restoreFolder,
    moveFolder,
    reorderFolders,
  } = useFolders(vaultPath, onDeleteCascade, onRenameCascade, onRestoreNotes);

  // Notes put in a new order: each rank is saved with the note (no new "edited" date); the dragged one
  // may also have landed in another folder
  const handleReorderItems = useStable(
    (
      ranks: Record<string, number>,
      movedId: string,
      folderId: string | null,
    ) => {
      for (const [id, order] of Object.entries(ranks))
        updateItem(id, id === movedId ? { folderId, order } : { order }, false);
    },
  );

  // List the vault from the Rust scan on mount: every note without its text, so the sidebar paints at once; the texts follow in the
  // background (useBodies) and the trash is only counted (it is listed when its view opens). A folder that cannot be opened is shown
  // as such (see renderMain), not as an empty vault: saving into it would create it again.
  const [loadFailed, setLoadFailed] = useState(false);
  const [loadTry, setLoadTry] = useState(0);
  // biome-ignore lint/correctness/useExhaustiveDependencies: loadTry is the "try again" trigger
  useEffect(() => {
    loadVault(vaultPath)
      .then((scan) => {
        adoptScan(scan);
        setFolders(scan.folders);
        setLoadFailed(false);
        perfMark("items-set");
      })
      .catch((err) => {
        console.error(err);
        setLoadFailed(true);
      });
  }, [vaultPath, loadTry, adoptScan, setFolders]);
  useEffect(() => {
    if (items.length) perfMarkAfterPaint("first-populated-paint");
  }, [items]);
  // The window starts hidden (see windowShow.ts): this vault's first screen is committed, the list or VaultUnavailable
  useEffect(() => {
    if (scanned || loadFailed) showWindow();
  }, [scanned, loadFailed]);

  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [selectedFolderId, setSelectedFolderId] = useState<string | null>(null);
  const [searchOpen, setSearchOpen] = useState(false);
  const closeSearch = useCallback(() => setSearchOpen(false), []);
  // The palette is a script of its own that the first open waits for. In a transition the old screen stays until it is there; as a plain
  // update React shows the (empty) Suspense fallback and then holds the content back for 300 ms (its fallback throttle).
  const openSearch = useCallback(
    () => startTransition(() => setSearchOpen(true)),
    [],
  );
  // Goes up on each Ctrl+F; the open note or editor shows its find bar when it changes
  const [findSignal, setFindSignal] = useState(0);
  // The word a search result was found by, for the note it opened: NoteDetail paints it
  const [searchMark, setSearchMark] = useState<
    (SearchMark & { id: string }) | null
  >(null);
  // The same for a task a result found: its row is lit in the list (the details stay shut)
  const [taskFind, setTaskFind] = useState<
    (TaskFind & { taskId: string }) | null
  >(null);
  const [mode, setMode] = useState<Mode>("new");

  // The to-do half of the app: its own sidebar tab, lists and tasks, apart from the notes
  const tasksApi = useTasks(vaultPath);
  const taskDrag = useTaskDrag(tasksApi);

  // The open editor registers its own save here; `flushPendingSave` (below) runs it.
  const editorFlush = useRef<(() => void) | null>(null);
  const tasksSettled = tasksApi.settled;
  const tasksUnsaved = tasksApi.unsaved;
  useEffect(() => {
    flushRef.current = async (leaving = false) => {
      editorFlush.current?.();
      commitTaskFields();
      if (leaving) {
        for (const retry of [...unsaved.values()]) retry();
        for (const tell of [...tasksUnsaved.values()]) tell();
      }
      await Promise.all([notesSettled(), tasksSettled()]);
      return unsaved.size === 0 && tasksUnsaved.size === 0;
    };
    return () => {
      flushRef.current = null;
    };
  }, [flushRef, notesSettled, tasksSettled, unsaved, tasksUnsaved]);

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
  // A wide window keeps the sidebar the way the user left it; a small one hides it, and the toggle opens it for as long as the window
  // stays small; on a phone it is the list screen (see usePhoneNav)
  const {
    compact,
    phone,
    floating,
    sidebarHidden,
    onScreen,
    onList,
    closeFloating,
    showList,
    toggleSidebar,
  } = usePhoneNav(selectedId, mode);
  // A folder picked in the sidebar owns the Del key and asks its question in the sidebar: no folder stays picked
  // while that is out of sight
  useEffect(() => {
    if (sidebarHidden) setSelectedFolderId(null);
  }, [sidebarHidden]);
  // A folder that is deleted or renamed is no longer the picked one: its old id would keep the Del key and
  // send the next new note to a folder that is gone
  useEffect(() => {
    if (selectedFolderId && !folders.some((f) => f.id === selectedFolderId))
      setSelectedFolderId(null);
  }, [folders, selectedFolderId]);

  // One "+ new" session: remount key, kind, default folder, and the item "done" returns to
  const [draft, setDraft] = useState<{
    key: number;
    kind: ItemKind;
    folderId: string | null;
    returnToId: string | null;
    // false: the blank draft is not focused when it appears (it came back behind the open list of a phone: see handleTab)
    focus?: boolean;
  }>({
    key: 0,
    kind: "note",
    folderId: null,
    returnToId: null,
    // A phone starts on the list: the blank draft behind it must not raise the keyboard
    focus: !phone,
  });
  const [isDirtyEdit, setIsDirtyEdit] = useState(false);
  // Item the open editor writes to; null = unsaved draft. A ref so a flush before re-render still sees it
  const editingIdRef = useRef<string | null>(null);
  // A blank draft in a fresh editor. On a phone the list takes over, and a blank draft behind it must not raise the keyboard
  const resetDraft = useStable(() =>
    setDraft((d) => ({
      key: d.key + 1,
      kind: "note",
      folderId: null,
      returnToId: null,
      ...(phone ? { focus: false } : {}),
    })),
  );

  const reopenEditor = useStable(() =>
    setDraft((d) => ({ ...d, key: d.key + 1 })),
  );
  const { conflict, handleConflict, handleKeepMine, handleTakeTheirs } =
    useEditConflict(setItems, addItem, reopenEditor);

  useEffect(() => {
    if (selectedId && !items.some((i) => i.id === selectedId)) {
      setSelectedId(null);
      setMode("new");
      resetDraft();
      if (phone) showList();
    }
  }, [items, selectedId, phone, resetDraft, showList]);

  const selectedItem = useMemo(
    () => items.find((i) => i.id === selectedId),
    [items, selectedId],
  );

  /** Save pending edits and detach the editor. Returns the id it was writing to, if any. */
  const leaveEditor = () => {
    flushRef.current?.();
    const id = editingIdRef.current;
    editingIdRef.current = null;
    return id;
  };

  const handleSelect = useStable((id: string) => {
    showNotes();
    leaveEditor();
    setSelectedId(id);
    setSelectedFolderId(null);
    setMode("detail");
  });

  // Selecting a folder leaves the open item open
  const handleSelectFolder = useStable((id: string | null) => {
    setSelectedFolderId(id);
  });

  // folderId omitted = wherever the selection is (folder, else the open item's folder); null = no folder
  const handleNew = useStable((kind: ItemKind, folderId?: string | null) => {
    if (loadFailed) return; // a vault that cannot be opened takes no new note (the buttons are off too)
    // A blank draft is already open then, so no mode change closes the list of a phone: it would stay over the draft, with the
    // soft keyboard rising over it
    closeFloating();
    if (mode === "new" && isDirtyEdit) return; // keep a draft that has content
    showNotes();
    leaveEditor();
    setDraft((d) => ({
      key: d.key + 1,
      kind,
      folderId:
        folderId !== undefined
          ? folderId
          : (selectedFolderId ?? selectedItem?.folderId ?? null),
      // Starting over from an empty draft keeps the item it would return to
      returnToId: mode === "new" ? d.returnToId : selectedId,
    }));
    setSelectedId(null);
    setMode("new");
  });

  // The note that was open when the Trash view opened, for Escape to go back to
  const trashReturnId = useRef<string | null>(null);
  const handleOpenTrash = useStable(() => {
    closeFloating(); // a phone: the Trash is a screen above the list
    const from = leaveEditor() ?? selectedId;
    if (mode !== "trash") trashReturnId.current = from;
    setSelectedId(null);
    setMode("trash");
    loadTrashList(); // the list is read the first time the view opens
  });

  // Escape in the Trash view: back to the note that was open (its reading view), or a blank draft when there was none or it is gone
  const handleLeaveTrash = useStable(() => {
    if (floating && !phone) return; // the open sidebar takes this Escape (closeFloating)
    const id = trashReturnId.current;
    trashReturnId.current = null;
    // A phone goes back to the list it came from
    if (phone) showList();
    if (id && itemsRef.current.some((i) => i.id === id)) {
      setSelectedId(id);
      setMode("detail");
      return;
    }
    setSelectedId(null);
    setMode("new");
    resetDraft();
  });

  // The Restore of the Trash view says where the note went; the Undo toast's own restore opens the note instead
  const handleRestore = useStable(async (id: string) => {
    const was = trashed.find((i) => i.id === id);
    const restored = await restoreItem(id);
    if (was && restored)
      reportNotice(restoreNotice(was.title, was.folderId, restored.folderId));
  });

  const handleEdit = useStable(() => {
    editingIdRef.current = selectedId;
    setMode("edit");
  });

  const handleDone = useStable(() => {
    const savedId = leaveEditor();
    const target = savedId ?? draft.returnToId;
    if (!target || !itemsRef.current.some((i) => i.id === target)) return;
    setSelectedId(target);
    setMode("detail");
  });

  const showNotes = () => {
    if (sidebarTab === "notes") return;
    setSidebarTab("notes");
    writePref(SIDEBAR_TAB_KEY, "notes");
  };

  const handleTab = useStable((tab: SidebarTab) => {
    if (tab === sidebarTab) return;
    if (tab === "notes") {
      // Ctrl+Shift+T leaves a task field with the caret in it, and the pane unmounts: commit what was typed first
      flushRef.current?.();
      showNotes();
      // The blank draft comes back behind the open list of a phone: focusing it would raise the keyboard over the list
      if ((floating || phone) && mode === "new")
        setDraft((d) => ({ ...d, key: d.key + 1, focus: false }));
      return;
    }
    // Leaving the notes saves what is being typed. The note comes back in the reading view, a blank draft blank.
    const savedId = leaveEditor();
    setSelectedFolderId(null); // a picked folder would keep the Del key while its row is out of sight
    if (mode === "edit" || mode === "new") {
      if (savedId) {
        setSelectedId(savedId);
        setMode("detail");
      } else {
        setSelectedId(null);
        setMode("new");
        setDraft((d) => ({ ...d, key: d.key + 1, focus: true }));
      }
    }
    setSidebarTab("tasks");
    writePref(SIDEBAR_TAB_KEY, "tasks");
  });

  const handleSelectTaskView = useStable((view: string) => {
    setTaskView(view);
    writePref(TASK_VIEW_KEY, view);
    setOpenTaskId(null);
    setTaskFind(null);
    closeFloating();
  });

  const {
    undoToast,
    trashToast,
    showUndo,
    handleUndo,
    handleDelete,
    handleUndoDelete,
    closeTrashToast,
    closeUndoToast,
  } = useDeleteUndo({
    itemsRef,
    deleteItem,
    restoreItem,
    conflict,
    editorFlush,
    editingIdRef,
    onScreen,
    closeFloating,
    handleSelect,
  });

  const handleTaskDeleted = useStable((listId: string, task: Task) =>
    showUndo("", task.title, () => tasksApi.restoreTask(listId, task)),
  );

  const inTasks = sidebarTab === "tasks";

  // The Tasks tab's lists, as one element that stays the same until a prop of it changes (Sidebar is memoised and takes it as a prop)
  const tasksPanel = useMemo(
    () => (
      <TaskLists
        api={tasksApi}
        selected={taskView}
        onSelect={handleSelectTaskView}
        onOpenSearch={openSearch}
        onDeleted={showUndo}
        onListPointerDown={taskDrag.startList}
        onGroupPointerDown={taskDrag.startGroup}
        drag={taskDrag.drag}
        scrollNav={phone}
      />
    ),
    [
      tasksApi,
      phone,
      taskView,
      handleSelectTaskView,
      openSearch,
      showUndo,
      taskDrag.startList,
      taskDrag.startGroup,
      taskDrag.drag,
    ],
  );

  // The sidebar picks a note: the open sidebar covers the note, so it closes
  const handlePick = useStable((id: string) => {
    handleSelect(id);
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

  // New, from Ctrl+N and from the buttons beside the sidebar toggle. In the Tasks tab it goes to the "Add a task" box; there is no code
  // task. Nothing is started in a vault that cannot be opened
  const startNew = useStable((kind: ItemKind) => {
    if (loadFailed) return;
    if (!inTasks) handleNew(kind);
    else if (kind === "note") setAddTaskSignal((n) => n + 1);
  });

  useKeyboardShortcuts({
    mode,
    hasSelection: !!selectedId && !inTasks,
    onNew: startNew,
    onEdit: handleEdit,
    onDone: handleDone,
    onOpenSearch: openSearch,
    // Find in the open note or editor; with neither on screen (trash, tasks), Ctrl+F is search
    onFind: () =>
      mode === "trash" || inTasks ? openSearch() : setFindSignal((n) => n + 1),
    onOpenSettings: () => onOpenSettings(),
    onSwitchTab: () => handleTab(inTasks ? "notes" : "tasks"),
  });

  // First save of a draft creates the item; later saves update it. The mode flips new -> edit
  // without remounting the editor, so the caret survives. Resolves false when the write failed, so the editor
  // keeps its unsaved dot.
  const saveFromEditor = useCallback(
    (create: () => string, fields: UpdateItemFields) => {
      if (editingIdRef.current) {
        const id = editingIdRef.current;
        updateItem(id, fields);
        return landed(id);
      }
      const id = create();
      editingIdRef.current = id;
      setSelectedId(id);
      setSelectedFolderId(null);
      setMode("edit");
      return landed(id);
    },
    [updateItem, landed],
  );

  const handleSave = useCallback(
    (fields: AddItemFields) => saveFromEditor(() => addItem(fields), fields),
    [saveFromEditor, addItem],
  );

  const { vaultMissing, handleVaultGone, handleVaultBack } = useVaultGone({
    loadFailed,
    setLoadFailed,
    isDirtyEdit,
    unsaved,
    tasksUnsaved,
    editingIdRef,
    adoptScan,
    setFolders,
  });

  // Notes changed outside Graphene show up when the window gets focus, and a change to the open note while it stays focused
  const refreshVault = useVaultRefresh({
    vaultPath,
    itemsRef,
    setItems,
    setFolders,
    editingIdRef,
    isEditorDirty: isDirtyEdit,
    unsaved,
    onReopenEditor: reopenEditor,
    onConflict: handleConflict,
    files,
    ready: scanned,
    unavailable: loadFailed,
    missing: vaultMissing,
    onVaultGone: handleVaultGone,
    onVaultBack: handleVaultBack,
    onRetryLoad: () => setLoadTry((n) => n + 1),
  });

  // A vault that syncs is brought up to date at start, on coming back to the window and a few seconds after a change; what the
  // sync wrote into the vault is read in the same way as a change made outside Graphene. The trash is read after the notes, since
  // a note the sync moved into it is still in the list of live notes until the rescan has landed
  // biome-ignore lint/correctness/useExhaustiveDependencies: a new key whenever a note, folder or task changed
  const syncKey = useMemo(
    () => ({}),
    [items, folders, tasksApi.index, tasksApi.tasks],
  );
  const syncSoon = useSync({
    vaultPath,
    changeKey: syncKey,
    onApplied: (report) => {
      refreshVault().then(rereadTrash);
      tasksApi.reload();
      if (report.copies > 0) reportNotice(conflictCopies(report.copies));
    },
  });

  // Version history of the open note (only a vault that syncs has one): the dialog is a script of its own, opened in a transition
  const syncedScope = useSyncedScope(vaultPath);

  // Shared folders and lists: the marks in the sidebar and the Share dialog, which is a script of its own
  const shares = useShares(vaultPath);
  const [shareTarget, setShareTarget] = useState<ShareTarget | null>(null);
  const shareMarks = useMemo(
    () => ({
      shares,
      open: (t: ShareTarget) => startTransition(() => setShareTarget(t)),
    }),
    [shares],
  );
  // A note that moves into or out of a shared folder changes who can see it: ask first
  const [moveAsk, setMoveAsk] = useState<{
    id: string;
    title: string;
    folderId: string | null;
    change: ShareChange;
  } | null>(null);
  const handleMoveItem = useStable((id: string, folderId: string | null) => {
    const item = itemsRef.current.find((i) => i.id === id);
    if (!item || item.folderId === folderId) return;
    const change = shareChange(shares, id, item.folderId, folderId);
    if (change) setMoveAsk({ id, title: item.title, folderId, change });
    else moveItem(id, folderId);
  });
  const [historyId, setHistoryId] = useState<string | null>(null);
  const openHistory = useCallback(
    (id: string) => startTransition(() => setHistoryId(id)),
    [],
  );
  const closeHistory = useCallback(() => setHistoryId(null), []);
  // The note whose history is open; it is gone from the list when a sync deleted it meanwhile, and the dialog goes with it
  const historyItem = historyId
    ? items.find((i) => i.id === historyId)
    : undefined;
  // A version is brought back as an ordinary edit of the note (the next sync sends it as a new version). The editor is left first, so
  // it neither keeps the old text nor saves it over the restored one; the note opens in the reading view.
  const handleRestoreVersion = useStable((id: string, version: NoteVersion) => {
    handleSelect(id);
    updateItem(id, { title: version.title, body: version.body });
    setHistoryId(null);
  });

  // Pictures dropped on the window are copied into the vault's attachments folder and linked at the
  // cursor of the open editor; with no editor open there is nowhere to put them
  const insertImagesRef = useRef<((files: string[]) => void) | null>(null);
  const handleDropImages = useCallback(
    async (paths: string[]) => {
      if (!insertImagesRef.current) return false;
      const files = await Promise.all(
        paths.map(async (path) =>
          saveImage(vaultPath, await readFile(path), extOf(path)),
        ),
      );
      insertImagesRef.current?.(files);
      return true;
    },
    [vaultPath],
  );

  // Dropped files land in the selected folder, and the last one imported opens. Not into a vault that cannot be opened (an empty id
  // is no import: useFileDrop opens only a real one)
  const addDropped = useStable((fields: AddItemFields) =>
    loadFailed ? "" : addItem(fields),
  );
  const { isDraggingOver } = useFileDrop({
    addItem: addDropped,
    getFolderId: () => selectedFolderId,
    // The Tasks tab imports nothing: a note made there would land in a tab nobody is looking at, and the app would switch tabs
    canImport: () => !inTasks,
    onImported: handleSelect,
    onImages: handleDropImages,
  });

  // The toast's Undo would find nothing once the trash is empty
  const handleEmptyTrash = () => {
    closeTrashToast();
    emptyTrash();
    syncSoon(); // the trash is not in `syncKey`
  };

  const handleRename = useStable((id: string, title: string) => {
    updateItem(id, { title });
  });

  // Ticks the checkbox whose marker starts at `offset` in the note. The offset comes from the page that
  // was drawn, so it is re-checked against the current text: a stale one changes nothing.
  const handleToggleTask = useStable((id: string, offset: number) => {
    const item = itemsRef.current.find((i) => i.id === id);
    const body = item && toggleTaskAt(item.body, offset);
    if (body) updateItem(id, { body });
  });

  // Puts the checklist that has an item at `offset` in order (ticked items last); the offset is checked against the current text like a tick's
  const handleSortChecklist = useStable((id: string, offset: number) => {
    const item = itemsRef.current.find((i) => i.id === id);
    const body = item && doneLast(item.body, offset);
    if (body) updateItem(id, { body });
  });

  // A checklist item dragged to a new place among its checklist's items: the offsets are checked against the current text, like a tick's
  const handleMoveChecklistItem = useStable(
    (id: string, from: number, to: number, after: boolean) => {
      const item = itemsRef.current.find((i) => i.id === id);
      const body = item && moveTaskItem(item.body, from, to, after);
      if (body) updateItem(id, { body });
    },
  );

  // Open an item straight in the editor (sidebar menu). The editor may already be open on
  // something else, so bump the key to remount it on this item.
  const handleEditItem = useStable((id: string) => {
    closeFloating(); // a phone: the editor is a screen above the list
    leaveEditor();
    setSelectedId(id);
    setSelectedFolderId(null);
    editingIdRef.current = id;
    setDraft((d) => ({ ...d, key: d.key + 1 }));
    setMode("edit");
  });

  // A note's colour is a line in its frontmatter (lib/fileFormat `noteColor`): changing it is an edit like any other, so it syncs
  const handleColorItem = useStable((id: string, color: ColorKey | null) => {
    const source = itemsRef.current.find((i) => i.id === id);
    if (source) updateItem(id, { extra: withColor(source.extra, color) });
  });

  const handleDuplicate = useStable((id: string) => {
    const copyOf = (source: Item) =>
      handleSelect(
        addItem({
          title: `${source.title} copy`,
          body: source.body,
          folderId: source.folderId,
        }),
      );
    const source = itemsRef.current.find((i) => i.id === id);
    if (!source) return;
    if (!source.unloaded) return copyOf(source);
    // Its text has not been read yet: a copy made now would be empty
    loadBodies([id]).then(
      () => {
        const read = itemsRef.current.find((i) => i.id === id);
        if (read && !read.unloaded) copyOf(read);
      },
      (err) => reportError(`Could not duplicate "${source.title}"`, err),
    );
  });

  const {
    handleRevealItem,
    handleRevealFolder,
    handleCopyItemPath,
    handleCopyFolderPath,
  } = usePathActions(vaultPath);

  // The "…" button of the open item, and the end of its right-click menu. A draft that is not saved yet has no item to act on.
  const moreEntries = useMemo<MenuEntry[]>(
    () => [
      // A phone's header has no folder chip (the title needs the room): the folder is moved from here, in the reading view
      ...(phone && mode === "detail" && selectedItem
        ? [
            // The order of the note header's own folder list on a computer
            moveToEntry({
              folders,
              compare: compareFoldersManual,
              rootLabel: "No folder",
              currentId: selectedItem.folderId,
              onPick: (id) => handleMoveItem(selectedItem.id, id),
            }),
          ]
        : []),
      ...(selectedItem
        ? [
            colorEntry(noteColor(selectedItem), (color) =>
              handleColorItem(selectedItem.id, color),
            ),
            shareEntry(
              shareOf(shares, "note", selectedItem.id) !== undefined,
              () =>
                shareMarks.open({
                  kind: "note",
                  id: selectedItem.id,
                  name: selectedItem.title,
                }),
            ),
          ]
        : []),
      duplicateEntry(() => {
        if (!selectedId) return;
        flushRef.current?.(); // the copy includes what was typed a moment ago
        handleDuplicate(selectedId);
      }, !selectedItem),
      ...(syncedScope
        ? [
            {
              label: "Version history…",
              icon: <HistoryIcon size={14} />,
              disabled: !selectedItem,
              onSelect: () => {
                if (!selectedId) return;
                flushRef.current?.(); // the note as it is now, with what was typed a moment ago
                openHistory(selectedId);
              },
            },
          ]
        : []),
      ...revealEntries(
        () => selectedItem && handleRevealItem(selectedItem),
        () => selectedItem && handleCopyItemPath(selectedItem),
        !selectedItem,
      ),
      "separator",
      trashEntry(() => selectedId && handleDelete(selectedId), !selectedItem),
    ],
    [
      phone,
      mode,
      folders,
      handleMoveItem,
      selectedItem,
      selectedId,
      flushRef,
      syncedScope,
      openHistory,
      shares,
      shareMarks,
      handleDuplicate,
      handleColorItem,
      handleRevealItem,
      handleCopyItemPath,
      handleDelete,
    ],
  );

  const { handleDeleteFolder, handleMoveFolder, handleRenameFolder } =
    useFolderActions({
      itemsRef,
      loadBodies,
      shares,
      showUndo,
      deleteFolder,
      restoreFolder,
      moveFolder,
      updateFolder,
    });

  // What the sidebar asks of the app (one prop: it changes only when one of these handlers does)
  const sidebarActions = useMemo<SidebarActions>(
    () => ({
      onTabChange: handleTab,
      onSelect: handlePick,
      onSelectFolder: handleSelectFolder,
      onNew: handleNew,
      onEditItem: handleEditItem,
      onDuplicateItem: handleDuplicate,
      onColorItem: handleColorItem,
      onDeleteItem: handleDelete,
      onRenameItem: handleRename,
      onRevealItem: handleRevealItem,
      onRevealFolder: handleRevealFolder,
      onCopyItemPath: handleCopyItemPath,
      onCopyFolderPath: handleCopyFolderPath,
      onMoveFolder: handleMoveFolder,
      onShowUpdate,
      onOpenTrash: handleOpenTrash,
      onOpenSettings,
      onAddFolder: addFolder,
      onRenameFolder: handleRenameFolder,
      onDeleteFolder: handleDeleteFolder,
      onMoveItem: handleMoveItem,
      onReorderItems: handleReorderItems,
      onReorderFolders: reorderFolders,
      onOpenSearch: openSearch,
    }),
    [
      handleTab,
      handlePick,
      handleSelectFolder,
      handleNew,
      handleEditItem,
      handleDuplicate,
      handleColorItem,
      handleDelete,
      handleRename,
      handleRevealItem,
      handleRevealFolder,
      handleCopyItemPath,
      handleCopyFolderPath,
      handleMoveFolder,
      onShowUpdate,
      handleOpenTrash,
      onOpenSettings,
      addFolder,
      handleRenameFolder,
      handleDeleteFolder,
      handleMoveItem,
      handleReorderItems,
      reorderFolders,
      openSearch,
    ],
  );

  const renderMain = () => {
    if (loadFailed) {
      return (
        <VaultUnavailable
          name={vaults.vaults.find((v) => v.path === vaultPath)?.name ?? ""}
          path={vaultPath}
          onRetry={() => setLoadTry((n) => n + 1)}
          onManage={() => onOpenSettings("vaults")}
        />
      );
    }

    if (inTasks) {
      return (
        <TasksPane
          // A vault of its own: switching vaults must not look like every task leaving the list
          key={vaultPath}
          view={taskView}
          api={tasksApi}
          openTaskId={openTaskId}
          onOpenTask={setOpenTaskId}
          taskFind={taskFind}
          onTaskDeleted={handleTaskDeleted}
          onSelectView={handleSelectTaskView}
          onListDeleted={showUndo}
          addSignal={addTaskSignal}
          onTaskPointerDown={taskDrag.startTask}
        />
      );
    }

    if (mode === "trash") {
      // The trash is listed when its view opens (see useItems), a moment of reading the folder
      if (!trashLoaded)
        return (
          <p className="pane-pending" role="status">
            Loading…
          </p>
        );
      return (
        <TrashView
          trashed={trashed}
          folders={folders}
          onRestore={handleRestore}
          onDeleteForever={(id) => deleteForever(id).then(syncSoon)}
          onEmpty={handleEmptyTrash}
          onLeave={handleLeaveTrash}
        />
      );
    }

    // A note whose text has not been read yet is neither shown nor edited: its empty body would pass for the text of the note
    // (and the editor would save it). NotePending reads it now, ahead of the background load, and this gives way once it is in.
    if ((mode === "detail" || mode === "edit") && selectedItem?.unloaded) {
      return (
        <NotePending
          key={selectedItem.id}
          id={selectedItem.id}
          load={loadBodies}
        />
      );
    }

    if (mode === "detail" && selectedItem) {
      // A picked folder takes Del only while the tree has the focus, and stops the key there (useDeleteConfirm),
      // so the note's Del handler can stay on
      return (
        <NoteDetail
          note={selectedItem}
          folders={folders}
          onEdit={handleEdit}
          onDelete={handleDelete}
          onRename={handleRename}
          onMove={handleMoveItem}
          onToggleTask={handleToggleTask}
          onSortChecklist={handleSortChecklist}
          onMoveChecklistItem={handleMoveChecklistItem}
          findSignal={findSignal}
          searchMark={searchMark?.id === selectedItem.id ? searchMark : null}
          deleteKeyEnabled
          moreEntries={moreEntries}
        />
      );
    }

    // One element for new + edit: the first save flips mode new -> edit without a remount. Edit is a wish to type, so the keyboard
    // comes up on a phone too (a note opens read-only there: opening one raises none)
    return (
      <NoteEditor
        key={draft.key}
        folders={folders}
        initialItem={selectedItem}
        newKind={draft.kind}
        defaultFolderId={draft.folderId}
        onSave={handleSave}
        onDirtyChange={setIsDirtyEdit}
        onDone={handleDone}
        canLeave={mode === "edit" || draft.returnToId !== null}
        focusOnMount={mode !== "new" || draft.focus !== false}
        flushRef={editorFlush}
        findSignal={findSignal}
        insertImagesRef={insertImagesRef}
        moreEntries={moreEntries}
        theirs={
          conflict !== null && conflict.id === selectedItem?.id
            ? conflict
            : null
        }
        onKeepMine={handleKeepMine}
        onTakeTheirs={handleTakeTheirs}
      />
    );
  };

  // Right-click on any part of the window that has no menu of its own. The Tasks tab has tasks to add, not notes
  const appEntries: MenuEntry[] = [
    // Nothing new while the vault cannot be opened
    ...(loadFailed
      ? []
      : [
          ...(inTasks
            ? [
                {
                  label: "New task",
                  icon: <PlusIcon size={14} />,
                  keys: "Ctrl+N",
                  onSelect: () => setAddTaskSignal((n) => n + 1),
                },
              ]
            : newItemEntries(handleNew)),
          "separator" as const,
        ]),
    {
      label: "Search…",
      icon: <SearchIcon size={14} />,
      keys: "Ctrl+K",
      onSelect: openSearch,
    },
    {
      label: "Settings…",
      icon: <GearIcon size={14} />,
      keys: "Ctrl+,",
      onSelect: () => onOpenSettings(),
    },
  ];

  const toasts = (
    <UndoBars
      trash={trashToast}
      onUndoTrash={handleUndoDelete}
      onCloseTrash={closeTrashToast}
      undo={undoToast}
      onUndo={handleUndo}
      onCloseUndo={closeUndoToast}
    />
  );

  return (
    <ShareProvider value={shareMarks}>
      {/* biome-ignore lint/a11y/noStaticElementInteractions: right-click is a mouse shortcut; every entry has a shortcut or button elsewhere */}
      <div
        className={`app${phone ? " app--phone" : ""}`}
        data-tauri-drag-region
        onContextMenu={(e) => open(e, appEntries)}
      >
        {isDraggingOver && (
          <div className="drop-overlay" aria-hidden="true">
            <span className="drop-overlay__text">
              {inTasks ? DROP_HINT_TASKS : DROP_HINT}
            </span>
            {!inTasks && (mode === "edit" || mode === "new") && (
              <span className="drop-overlay__sub">{DROP_HINT_PICTURES}</span>
            )}
          </div>
        )}
        <div className="app__body">
          {/* A new note or a new task, straight away, in the thumb's reach. A task goes to the default list, not to the one opened last:
            it is the one place a quick task is always found (a list is opened from its row) */}
          {onList && !loadFailed && (
            <NewFab
              label={inTasks ? "New task" : "New note"}
              onClick={() => {
                closeFloating();
                if (inTasks) handleSelectTaskView(DEFAULT_LIST_ID);
                startNew("note");
              }}
            />
          )}
          {/* In an open to-do list the "+" starts a task in that list: the Add a task box takes the focus. Not over a task's details */}
          {phone && inTasks && !onList && !loadFailed && !openTaskId && (
            <NewFab label="New task" onClick={() => startNew("note")} />
          )}
          <div
            className={`app__sidebar${compact ? " app__sidebar--float" : ""}${phone ? " app__sidebar--screen" : ""}${sidebarHidden ? " app__sidebar--hidden" : ""}`}
          >
            <Sidebar
              phone={phone}
              items={rows}
              getNote={getNote}
              folders={folders}
              selectedId={selectedId}
              selectedFolderId={selectedFolderId}
              unsavedItemId={
                isDirtyEdit && mode === "edit" && selectedId ? selectedId : null
              }
              loading={!scanned && !loadFailed}
              unavailable={loadFailed}
              trashedCount={trashCount}
              trashOpen={mode === "trash"}
              tab={sidebarTab}
              tasksPanel={tasksPanel}
              updateAvailable={updateAvailable}
              vaults={vaults}
              editingItemId={mode === "edit" ? selectedId : null}
              actions={sidebarActions}
            />
          </div>
          <main
            className={`app__main${sidebarHidden ? " app__main--quick" : ""}`}
          >
            <div className="app__drag-strip" data-tauri-drag-region />
            <SidebarToggle
              hidden={sidebarHidden}
              back={phone}
              onToggle={phone ? showList : toggleSidebar}
            />
            {!IS_TOUCH && (
              <HeaderActions
                shown={sidebarHidden}
                inTasks={inTasks}
                newDisabled={loadFailed}
                onSearch={openSearch}
                onNew={startNew}
                onSettings={onOpenSettings}
              />
            )}
            {compact && !phone && (
              // biome-ignore lint/a11y/noStaticElementInteractions: clicking the backdrop is a mouse shortcut for Escape, which useEscape above already covers
              <div
                className={`app__scrim${floating ? " app__scrim--on" : ""}`}
                role="presentation"
                onClick={closeFloating}
              />
            )}
            <BackCovered.Provider value={onList}>
              {renderMain()}
            </BackCovered.Provider>
            {vaultMissing && !loadFailed && (
              <VaultMissingBar
                name={
                  vaults.vaults.find((v) => v.path === vaultPath)?.name ?? ""
                }
                onRetry={refreshVault}
                onManage={() => onOpenSettings("vaults")}
              />
            )}
            {!phone && toasts}
            <DragGhost drag={taskDrag.drag} />
          </main>
          {/* On a phone the list screen takes over after a delete, and it is above the note's panel: the bar must be above it too */}
          {phone && toasts}
        </div>
        {phone && (
          <BottomBar
            tab={sidebarTab}
            // Each tab is that tab's list: from a note it goes back to the list
            onTab={(tab) => {
              handleTab(tab);
              showList();
            }}
          />
        )}
        {!IS_ANDROID && <WindowControls />}
        <SyncLine vaultPath={vaultPath} onOpenSettings={onOpenSettings} />
        {/* The boundary stays mounted (only its content comes and goes), so the transition in openSearch can wait for the script */}
        <Suspense fallback={null}>
          {searchOpen && (
            <SearchPalette
              items={items}
              folders={folders}
              tasks={taskEntries}
              lists={listEntries}
              indexing={indexing}
              onOpen={(id, text) => {
                setSearchOpen(false);
                setSearchMark(text ? { id, text } : null);
                handlePick(id); // a phone: the note is a screen above the list
              }}
              onOpenTask={(listId, taskId, find) => {
                setSearchOpen(false);
                setTaskFind(find ? { ...find, taskId } : null);
                closeFloating();
                handleTab("tasks");
                setTaskView(listId);
                writePref(TASK_VIEW_KEY, listId);
                setOpenTaskId(null);
              }}
              onOpenList={(listId) => {
                setSearchOpen(false);
                handleTab("tasks");
                handleSelectTaskView(listId); // also closes the floating panels
              }}
              onClose={closeSearch}
            />
          )}
          {historyItem && syncedScope && (
            <VersionHistory
              vaultPath={vaultPath}
              scope={syncedScope}
              item={historyItem}
              onRestore={(version) =>
                handleRestoreVersion(historyItem.id, version)
              }
              onClose={closeHistory}
            />
          )}
          {moveAsk && (
            <MoveShareDialog
              title={moveAsk.title}
              change={moveAsk.change}
              onConfirm={() => {
                moveItem(moveAsk.id, moveAsk.folderId);
                setMoveAsk(null);
              }}
              onCancel={() => setMoveAsk(null)}
            />
          )}
          {shareTarget && (
            <ShareDialog
              vaultPath={vaultPath}
              target={shareTarget}
              shares={shares}
              onClose={() => setShareTarget(null)}
            />
          )}
        </Suspense>
      </div>
    </ShareProvider>
  );
}

// Memoised: App renders for the update check and the settings, which must not render the whole vault again
const MemoMainApp = memo(MainApp);

function App() {
  // Set by MainApp: save the editor, commit a task field being typed in, wait for the writes
  const flushRef = useRef<((leaving?: boolean) => Promise<boolean>) | null>(
    null,
  );
  const flushNow = useCallback(() => flushRef.current?.(), []);

  // Saves a pending edit before the window closes, the updater installs or the open vault changes: the editor, a task field being
  // typed in (it commits when it loses the focus, so it is made to) and the writes still running, each of which reports its own
  // failure. `leaving` (close, updater) also retries the notes whose write failed: one that fails again shows its toast again; a
  // failed task write is not retried, its old change could land over a newer one. Resolves false while a note or a task is not saved.
  // The wait is capped, and a flush that is cut off or throws counts as done: a write that hangs must never keep the window open.
  const flushPendingSave = useCallback(async () => {
    let cap: ReturnType<typeof setTimeout> | undefined;
    const saved = await Promise.race([
      Promise.resolve(flushRef.current?.(true)).then(
        (ok) => ok !== false,
        (err) => {
          console.error("[flush]", err);
          return true;
        },
      ),
      new Promise<boolean>((resolve) => {
        cap = setTimeout(() => resolve(true), FLUSH_CAP_MS);
      }),
    ]);
    clearTimeout(cap);
    return saved;
  }, []);

  // Another vault opens, or the open one leaves the list: MainApp goes away with the list of notes whose write failed.
  // That is held back once while something is unsaved (the toast says so, with a Retry), and the second try goes through
  const vaultWarned = useRef(false);
  const canLeaveVault = useCallback(async () => {
    const gate = leaveGate(await flushPendingSave(), vaultWarned.current);
    vaultWarned.current = gate.warned;
    if (!gate.go)
      reportError(
        "This vault is still open: some of your changes could not be saved yet. Retry, or try again to leave them behind",
        undefined,
        () => void flushPendingSave(),
      );
    return gate.go;
  }, [flushPendingSave]);
  const vaults = useVaults(flushNow, canLeaveVault);
  const vaultPath = vaults.active;

  // The vault that was open could not be found at start and another one opened: say so, once. The toast is mounted with the rest
  // once the list is read, in the commit this runs in, and its listener is subscribed before this effect (a child's effects go first)
  const { fellBack } = vaults;
  useEffect(() => {
    if (fellBack)
      reportNotice(
        `The vault "${fellBack.wanted}" could not be opened (its folder was not found), so "${fellBack.opened}" was opened instead`,
      );
  }, [fellBack]);

  // A note or a task that could not be saved keeps the window open once, so the user sees why (the error toast, with
  // Retry) instead of losing the text; the next close request always closes it, so a failing disk never traps the window.
  // The check comes after the flush, so of two requests that overlap, one keeps it open and the other closes it.
  const keptOpen = useRef(false);
  const tryLeave = useCallback(async () => {
    const gate = leaveGate(await flushPendingSave(), keptOpen.current);
    keptOpen.current = gate.warned;
    return gate.go;
  }, [flushPendingSave]);
  useEffect(() => {
    const unlisten = appWindow.onCloseRequested(async (event) => {
      if (!(await tryLeave())) event.preventDefault();
    });
    return () => {
      unlisten.then((fn) => fn()).catch(console.error);
    };
  }, [tryLeave]);

  // Android: the Back key and saving when the page is hidden
  useAndroidLifecycle(tryLeave, flushNow);

  // Up here, not in MainApp: switching vaults remounts that, and the update check must not start over
  const updater = useUpdater(flushPendingSave);

  // Settings lives outside the vault's remount key, so it keeps its place while a vault is switched
  const [settings, setSettings] = useState<{
    tab: SettingsTab;
    message: string | null;
  } | null>(null);
  const openSettings = useCallback<OpenSettings>(
    (tab = "appearance", message) =>
      // In a transition, like the palette: see openSearch
      startTransition(() => setSettings({ tab, message: message ?? null })),
    [],
  );
  const closeSettings = useCallback(() => setSettings(null), []);

  // The update dialog opens from the header pill and from Settings > About (which closes first: one dialog at a time)
  const [updateOpen, setUpdateOpen] = useState(false);
  const showUpdate = useCallback(() => {
    // One transition, so Settings stays until the update dialog has loaded
    startTransition(() => {
      setSettings(null);
      setUpdateOpen(true);
    });
  }, []);
  const closeUpdate = useCallback(() => setUpdateOpen(false), []);

  // With no vault to load (first run, or the last one was removed) the picker is the first screen: show the hidden window
  const picking = vaults.ready && vaultPath === null;
  useEffect(() => {
    if (picking) showWindow();
  }, [picking]);

  // A new install offers sign-in once, as soon as a vault is open
  const firstSignIn = useFirstSignIn(vaults.firstRun, vaultPath !== null);

  // Still loading
  if (!vaults.ready) return null;

  return (
    <ContextMenuProvider>
      {vaultPath === null ? (
        // No vault yet (first run, or the last one was removed): choose one
        <VaultPicker onChoose={vaults.add} unreadable={vaults.corrupt} />
      ) : (
        <>
          <VaultPathContext.Provider value={vaultPath}>
            <MemoMainApp
              key={vaultPath}
              vaultPath={vaultPath}
              vaults={vaults}
              updateAvailable={updater.update !== null}
              onShowUpdate={showUpdate}
              flushRef={flushRef}
              onOpenSettings={openSettings}
            />
          </VaultPathContext.Provider>
          <Suspense fallback={null}>
            {settings && (
              <SettingsDialog
                initialTab={settings.tab}
                initialMessage={settings.message}
                updater={updater}
                vaults={vaults}
                onShowUpdate={showUpdate}
                onClose={closeSettings}
              />
            )}
            {updateOpen && updater.update && (
              <UpdateDialog
                current={updater.version}
                update={updater.update}
                notes={updater.notes}
                status={updater.status}
                progress={updater.progress}
                error={updater.error}
                canInstall={updater.canInstall}
                unsaved={updater.unsaved}
                onInstall={updater.install}
                onClose={closeUpdate}
              />
            )}
            {firstSignIn.open && <SignInDialog onClose={firstSignIn.close} />}
          </Suspense>
        </>
      )}
      <ErrorToast />
    </ContextMenuProvider>
  );
}

export default App;
