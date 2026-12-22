import {
  type RefObject,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import type { Mode } from "../components/app/appMode";
import type { SidebarTab } from "../components/sidebar/sidebarTabs";
import { keepReadingPosition } from "../lib/ui/readingPosition";
import type { Folder, Item, ItemKind } from "../types";
import { useEditConflict } from "./useEditConflict";
import type { AddItemFields, UpdateItemFields, useItems } from "./useItems";
import { useStable } from "./useLatest";
import type { usePhoneNav } from "./usePhoneNav";
import type { useTasksView } from "./useTasksView";

/** What is picked: the open note, the picked folder, and what the main pane shows. Made first, since the phone navigation reads two of them. */
export function useSelection() {
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [selectedFolderId, setSelectedFolderId] = useState<string | null>(null);
  const [mode, setMode] = useState<Mode>("new");
  return {
    selectedId,
    setSelectedId,
    selectedFolderId,
    setSelectedFolderId,
    mode,
    setMode,
  };
}
export type Selection = ReturnType<typeof useSelection>;

/** One "+ new" session: remount key, kind, default folder, and the item "done" returns to. */
export interface Draft {
  key: number;
  kind: ItemKind;
  folderId: string | null;
  returnToId: string | null;
  // false: the blank draft is not focused when it appears (it came back behind the open list of a phone: see handleTab)
  focus?: boolean;
}

type Items = ReturnType<typeof useItems>;

interface NoteSessionInput {
  selection: Selection;
  /** The screens of the window (the phone's list screen, the floating sidebar): see usePhoneNav */
  nav: ReturnType<typeof usePhoneNav>;
  /** The Notes and Tasks tabs: see useTasksView */
  tabs: ReturnType<typeof useTasksView>;
  items: Item[];
  folders: Folder[];
  itemsRef: Items["itemsRef"];
  setItems: Items["setItems"];
  addItem: Items["addItem"];
  updateItem: Items["updateItem"];
  landed: Items["landed"];
  loadTrashList: Items["loadTrashList"];
  /** The vault cannot be opened (VaultUnavailable shows): nothing new is started */
  loadFailed: boolean;
  /** Set by MainApp: saves the editor and waits for the writes */
  flushRef: RefObject<((leaving?: boolean) => Promise<boolean>) | null>;
}

/**
 * What is open in a vault and how the person moves between things: a note read or edited, a blank draft, the Trash, and the Notes and Tasks
 * tabs. Picking a note, "+ new", Edit, Done, the Trash and its Escape, a tab switch, the editor's first save and what the sidebar's "Edit"
 * does all change `selection` (its setters are here only), the draft and the editor's own state (`editingIdRef`: the note the open editor
 * writes to, kept in a ref so a flush before the next render still sees it). Every handler is stable (`useStable`) and reads the newest
 * state, so the memoised sidebar and panes can take them as props.
 *
 * Called after `usePhoneNav` and `useTasksView`, which need two of the selection's values and give back what a screen change needs.
 */
export function useNoteSession({
  selection,
  nav,
  tabs,
  items,
  folders,
  itemsRef,
  setItems,
  addItem,
  updateItem,
  landed,
  loadTrashList,
  loadFailed,
  flushRef,
}: NoteSessionInput) {
  const {
    selectedId,
    setSelectedId,
    selectedFolderId,
    setSelectedFolderId,
    mode,
    setMode,
  } = selection;
  const { phone, floating, sidebarHidden, closeFloating, showList } = nav;
  const { sidebarTab, inTasks, showNotes, showTasks, addTask } = tabs;

  // A folder picked in the sidebar owns the Del key and asks its question in the sidebar: no folder stays picked
  // while that is out of sight
  useEffect(() => {
    if (sidebarHidden) setSelectedFolderId(null);
  }, [sidebarHidden, setSelectedFolderId]);
  // A folder that is deleted or renamed is no longer the picked one: its old id would keep the Del key and
  // send the next new note to a folder that is gone
  useEffect(() => {
    if (selectedFolderId && !folders.some((f) => f.id === selectedFolderId))
      setSelectedFolderId(null);
  }, [folders, selectedFolderId, setSelectedFolderId]);

  const [draft, setDraft] = useState<Draft>({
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
  }, [items, selectedId, phone, resetDraft, showList, setSelectedId, setMode]);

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

  const handleEdit = useStable(() => {
    keepReadingPosition(); // the editor opens at the text the reading view shows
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
    showTasks();
  });

  // The sidebar picks a note: the open sidebar covers the note, so it closes
  const handlePick = useStable((id: string) => {
    handleSelect(id);
    closeFloating();
  });

  // New, from Ctrl+N and from the buttons beside the sidebar toggle. In the Tasks tab it goes to the "Add a task" box; there is no code
  // task. Nothing is started in a vault that cannot be opened
  const startNew = useStable((kind: ItemKind) => {
    if (loadFailed) return;
    if (!inTasks) handleNew(kind);
    else if (kind === "note") addTask();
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
    [updateItem, landed, setSelectedId, setSelectedFolderId, setMode],
  );

  // Where an existing note is, is not the editor's to say: it may have been moved while it was open
  const handleSave = useCallback(
    (fields: AddItemFields) =>
      saveFromEditor(() => addItem(fields), {
        title: fields.title,
        body: fields.body,
      }),
    [saveFromEditor, addItem],
  );

  // Open an item straight in the editor (sidebar menu). The editor may already be open on
  // something else, so bump the key to remount it on this item.
  const handleEditItem = useStable((id: string) => {
    closeFloating(); // a phone: the editor is a screen above the list
    keepReadingPosition();
    leaveEditor();
    setSelectedId(id);
    setSelectedFolderId(null);
    editingIdRef.current = id;
    setDraft((d) => ({ ...d, key: d.key + 1 }));
    setMode("edit");
  });

  return {
    selectedItem,
    draft,
    isDirtyEdit,
    setIsDirtyEdit,
    editingIdRef,
    conflict,
    handleConflict,
    handleKeepMine,
    handleTakeTheirs,
    reopenEditor,
    handleSelect,
    handleSelectFolder,
    handlePick,
    handleNew,
    startNew,
    handleOpenTrash,
    handleLeaveTrash,
    handleEdit,
    handleDone,
    handleTab,
    handleEditItem,
    handleSave,
  };
}
