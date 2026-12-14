import { useMemo, useRef, useState } from "react";
import type { NearRow } from "../../hooks/useDragToFolder";
import { useStable } from "../../hooks/useLatest";
import { placeNear } from "../../lib/order";
import { writePref } from "../../lib/prefs";
import {
  groupByFolder,
  type NotesByFolder,
  type SortedRows,
  sortRows,
} from "../../lib/rowItems";
import type { Folder, Item } from "../../types";
import {
  COMPARE,
  FOLDER_COMPARE,
  readSort,
  SORT_KEY,
  type SortBy,
} from "./sidebarSort";

const NO_NOTES: Item[] = [];

interface SidebarOrderInput {
  items: Item[];
  folders: Folder[];
  // Puts notes in a new order: the ranks to write, and the note that was dragged with the folder it now sits in
  onReorderItems: (
    ranks: Record<string, number>,
    movedId: string,
    folderId: string | null,
  ) => void;
  onReorderFolders: (ranks: Record<string, number>) => void;
}

/** The order the notes and folders are listed in (the Order menu), each folder's notes, and the moves that put one next to another. */
export function useSidebarOrder({
  items,
  folders,
  onReorderItems,
  onReorderFolders,
}: SidebarOrderInput) {
  const [sortBy, setSortBy] = useState<SortBy>(readSort);

  const chooseSort = (next: SortBy) => {
    setSortBy(next);
    writePref(SORT_KEY, next);
  };

  const rootFolders = useMemo(
    () =>
      folders.filter((f) => f.parentId === null).sort(FOLDER_COMPARE[sortBy]),
    [folders, sortBy],
  );

  // No folder filter — the tree handles folder grouping visually
  // A save that cannot change the order (an edited date under Manual or Name) does not sort again (lib/rowItems `sortRows`)
  const lastSort = useRef<SortedRows | null>(null);
  const sorted = useMemo(() => {
    lastSort.current = sortRows(lastSort.current, items, COMPARE[sortBy]);
    return lastSort.current.sorted;
  }, [items, sortBy]);

  // Each folder's notes, once, in the order shown; a folder whose notes did not change keeps its array
  const lastByFolder = useRef<NotesByFolder>(new Map());
  const byFolder = useMemo(
    () => groupByFolder(sorted, lastByFolder.current),
    [sorted],
  );
  lastByFolder.current = byFolder;
  const unfiledItems = byFolder.get(null) ?? NO_NOTES;

  // A note or folder dropped next to another: ranks for it and for the siblings that need one (see lib/order).
  // From Name or Recent they number the list as it is shown, so nothing jumps, and the order becomes Manual.
  const placeItem = (movedId: string, near: NearRow) => {
    const anchor = items.find((i) => i.id === near.id);
    if (!anchor) return;
    const siblings = items
      .filter((i) => i.folderId === anchor.folderId)
      .sort(COMPARE[sortBy]);
    const ranks = placeNear(
      siblings,
      movedId,
      near.id,
      near.after,
      sortBy !== "manual",
    );
    if (Object.keys(ranks).length === 0) return;
    onReorderItems(ranks, movedId, anchor.folderId);
    chooseSort("manual");
  };

  const placeFolder = (movedId: string, near: NearRow) => {
    const anchor = folders.find((f) => f.id === near.id);
    if (!anchor) return;
    const siblings = folders
      .filter((f) => f.parentId === anchor.parentId)
      .sort(FOLDER_COMPARE[sortBy]);
    const ranks = placeNear(
      siblings,
      movedId,
      near.id,
      near.after,
      sortBy !== "manual",
    );
    if (Object.keys(ranks).length === 0) return;
    onReorderFolders(ranks);
    chooseSort("manual");
  };

  // Move up and Move down, for whoever cannot drag: one place over among the siblings, in the order shown. From
  // Name or Recent it numbers the list as shown and the order becomes Manual, as a drop does.
  const moveFolder = useStable((id: string, delta: 1 | -1) => {
    const parentId = folders.find((f) => f.id === id)?.parentId;
    const siblings = folders
      .filter((f) => f.parentId === parentId)
      .sort(FOLDER_COMPARE[sortBy]);
    const near = siblings[siblings.findIndex((f) => f.id === id) + delta];
    if (near) placeFolder(id, { id: near.id, after: delta > 0 });
  });

  return {
    sortBy,
    chooseSort,
    rootFolders,
    sorted,
    byFolder,
    unfiledItems,
    placeItem,
    placeFolder,
    moveFolder,
  };
}
