import { type RefObject, useCallback, useState } from "react";
import type { Item } from "../types";
import type { useItems } from "./useItems";
import { useStable } from "./useLatest";

interface DeleteUndoDeps {
  itemsRef: RefObject<Item[]>;
  deleteItem: ReturnType<typeof useItems>["deleteItem"];
  restoreItem: ReturnType<typeof useItems>["restoreItem"];
  /** The note an outside change is asked about (lib/editConflict), if any */
  conflict: Item | null;
  editorFlush: RefObject<(() => void) | null>;
  editingIdRef: RefObject<string | null>;
  /** The note is a screen above the list (a phone) */
  onScreen: boolean;
  closeFloating: () => void;
  handleSelect: (id: string) => void;
}

/**
 * The two Undo bars, one at a time. The note last moved to the trash (every way to delete one lands in `handleDelete`: no question
 * asked, the bar offers the way back), and the last task, to-do list, group or folder that was deleted.
 */
export function useDeleteUndo({
  itemsRef,
  deleteItem,
  restoreItem,
  conflict,
  editorFlush,
  editingIdRef,
  onScreen,
  closeFloating,
  handleSelect,
}: DeleteUndoDeps) {
  // What was last deleted (a task, a to-do list or group, a folder): `what` is the word before its name ("the list "), and `undo`
  // puts it back
  const [undoToast, setUndoToast] = useState<{
    key: number;
    what: string;
    title: string;
    undo: () => void;
  } | null>(null);
  const [trashToast, setTrashToast] = useState<{
    id: string;
    title: string;
    // Deleted from the note's own screen on a phone (the list takes over): its Undo goes back to the note, not to the list
    fromScreen: boolean;
  } | null>(null);
  const closeTrashToast = useCallback(() => setTrashToast(null), []);
  const closeUndoToast = useCallback(() => setUndoToast(null), []);

  // One Undo bar at a time: the newest delete replaces the last one
  const showUndo = useStable(
    (what: string, title: string, undo: () => void) => {
      setTrashToast(null);
      setUndoToast({ key: Date.now(), what, title, undo });
    },
  );

  const handleUndo = () => {
    const toast = undoToast;
    setUndoToast(null);
    toast?.undo();
  };

  const handleDelete = useStable((id: string) => {
    // What was typed last goes to the trash with the note, so Undo brings all of it back. With a question about an outside change open
    // the editor's text is kept as a copy instead, and their version goes to the trash
    if (editingIdRef.current === id || conflict?.id === id)
      editorFlush.current?.();
    const item = itemsRef.current.find((i) => i.id === id);
    if (!item) return;
    // The editor goes with the item. Left set, the next new draft's first save would update a
    // missing item instead of creating one.
    if (editingIdRef.current === id) editingIdRef.current = null;
    // A failed trash puts the note back (and says so), so its Undo has nothing to undo
    deleteItem(id).then((trashed) => {
      if (!trashed) setTrashToast((t) => (t?.id === id ? null : t));
    });
    setUndoToast(null);
    setTrashToast({ id, title: item.title, fromScreen: onScreen });
  });

  const handleUndoDelete = async () => {
    const toast = trashToast;
    setTrashToast(null);
    if (!toast) return;
    await restoreItem(toast.id);
    if (!itemsRef.current.some((i) => i.id === toast.id)) return;
    handleSelect(toast.id);
    if (toast.fromScreen) closeFloating();
  };

  return {
    undoToast,
    trashToast,
    showUndo,
    handleUndo,
    handleDelete,
    handleUndoDelete,
    closeTrashToast,
    closeUndoToast,
  };
}
