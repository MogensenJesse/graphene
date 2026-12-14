import { type RefObject, useCallback } from "react";
import type { RestorePlan } from "../lib/vault/folderOps";
import type { Item } from "../types";
import type { UpdateItemFields } from "./useItems";

type UpdateItem = (
  id: string,
  fields: UpdateItemFields,
  touch?: boolean,
) => void;

/** What the notes do when a folder is deleted, renamed or moved, or brought back by Undo: they follow it (for useFolders). */
export function useFolderCascades(
  itemsRef: RefObject<Item[]>,
  updateItem: UpdateItem,
) {
  const onDeleteCascade = useCallback(
    (folderId: string, newParentId: string | null) => {
      for (const item of itemsRef.current) {
        if (
          item.folderId === folderId ||
          item.folderId?.startsWith(`${folderId}/`)
        ) {
          updateItem(item.id, { folderId: newParentId }, false);
        }
      }
    },
    [updateItem, itemsRef],
  );

  const onRenameCascade = useCallback(
    (oldId: string, newId: string) => {
      for (const item of itemsRef.current) {
        // The note stays in the same folder under a new path, so it keeps its rank (`order` given)
        if (item.folderId === oldId) {
          updateItem(item.id, { folderId: newId, order: item.order }, false);
        } else if (item.folderId?.startsWith(`${oldId}/`)) {
          updateItem(
            item.id,
            {
              folderId: newId + item.folderId.slice(oldId.length),
              order: item.order,
            },
            false,
          );
        }
      }
    },
    [updateItem, itemsRef],
  );

  // The Undo of a folder delete: each note still where the delete put it goes back to its folder, with its rank
  const onRestoreNotes = useCallback(
    (moves: RestorePlan["moves"]) => {
      for (const m of moves)
        updateItem(m.id, { folderId: m.folderId, order: m.order }, false);
    },
    [updateItem],
  );

  return { onDeleteCascade, onRenameCascade, onRestoreNotes };
}
