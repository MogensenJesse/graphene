import {
  type Dispatch,
  type RefObject,
  type SetStateAction,
  useState,
} from "react";
import { isTextField } from "../lib/textMenu";
import { shownWhenGone, type VaultShown } from "../lib/vault/vaultGone";
import { writeState } from "../lib/vault/writeTracking";
import type { Folder } from "../types";
import type { useItems } from "./useItems";
import { useStable } from "./useLatest";

interface VaultGoneDeps {
  /** The vault could not be opened at all (VaultUnavailable is up) */
  loadFailed: boolean;
  setLoadFailed: (failed: boolean) => void;
  isDirtyEdit: boolean;
  /** The notes and tasks whose write failed, each with the call that tries it again */
  unsaved: ReadonlyMap<string, () => void>;
  tasksUnsaved: ReadonlyMap<unknown, () => void>;
  editingIdRef: RefObject<string | null>;
  adoptScan: ReturnType<typeof useItems>["adoptScan"];
  setFolders: Dispatch<SetStateAction<Folder[]>>;
}

/**
 * The vault folder disappeared while it is open (the rescan found out): VaultUnavailable when nothing would be lost, else the lists and
 * the editor stay and a bar says so until the folder is back (lib/vault/vaultGone)
 */
export function useVaultGone({
  loadFailed,
  setLoadFailed,
  isDirtyEdit,
  unsaved,
  tasksUnsaved,
  editingIdRef,
  adoptScan,
  setFolders,
}: VaultGoneDeps) {
  const [vaultMissing, setVaultMissing] = useState(false);
  const handleVaultGone = useStable(() => {
    const field = document.activeElement;
    const shown: VaultShown = loadFailed
      ? "unavailable"
      : vaultMissing
        ? "notice"
        : "ok";
    const next = shownWhenGone(shown, {
      editorDirty: isDirtyEdit,
      failedNotes: unsaved.size,
      failedTasks: tasksUnsaved.size,
      writing: writeState().pending > 0,
      taskFieldOpen:
        isTextField(field) && field.closest(".tasks-pane") !== null,
    });
    if (next === "notice") setVaultMissing(true);
    else if (next === "unavailable" && shown === "ok") {
      // As after a vault that could not be loaded at start: no lists, VaultUnavailable, and the next focus loads the vault again
      editingIdRef.current = null; // nothing is open to write to
      adoptScan({ items: [], folders: [], trashCount: 0, files: new Map() });
      setFolders([]);
      setLoadFailed(true);
    }
  });
  // The folder is back: the bar goes, and the notes whose save failed are saved now (what their Retry does)
  const handleVaultBack = useStable(() => {
    setVaultMissing(false);
    for (const retry of [...unsaved.values()]) retry();
  });
  return { vaultMissing, handleVaultGone, handleVaultBack };
}
