import { startTransition, useCallback, useState } from "react";
import type { NoteVersion } from "../lib/sync/history";
import type { Item } from "../types";
import type { UpdateItemFields } from "./useItems";
import { useStable } from "./useLatest";
import { useSyncedScope } from "./useSyncedScope";

/**
 * Version history of the open note (only a vault that syncs has one: `syncedScope` is null otherwise). The dialog is a script of its
 * own, opened in a transition. `historyItem` is the note whose history is open; it is gone from the list when a sync deleted it
 * meanwhile, and the dialog goes with it.
 */
export function useVersionHistory(
  vaultPath: string,
  items: Item[],
  handleSelect: (id: string) => void,
  updateItem: (id: string, fields: UpdateItemFields) => void,
) {
  const syncedScope = useSyncedScope(vaultPath);
  const [historyId, setHistoryId] = useState<string | null>(null);
  const openHistory = useCallback(
    (id: string) => startTransition(() => setHistoryId(id)),
    [],
  );
  const closeHistory = useCallback(() => setHistoryId(null), []);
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
  return {
    syncedScope,
    openHistory,
    closeHistory,
    historyItem,
    handleRestoreVersion,
  };
}
