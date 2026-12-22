import { type RefObject, useCallback } from "react";
import {
  folderShareChange,
  holdsShare,
} from "../components/sharing/ShareContext";
import { fileName } from "../lib/paths";
import { reportError } from "../lib/reportError";
import type { ShareInfo } from "../lib/sync/shareService";
import type { Item } from "../types";
import type { useFolders } from "./useFolders";
import type { useItems } from "./useItems";
import type { AskMove } from "./useShareUi";

type Folders = ReturnType<typeof useFolders>;

interface FolderActionsDeps {
  itemsRef: RefObject<Item[]>;
  loadBodies: ReturnType<typeof useItems>["loadBodies"];
  shares: ShareInfo[];
  askMove: AskMove;
  showUndo: (what: string, title: string, undo: () => void) => void;
  deleteFolder: Folders["deleteFolder"];
  restoreFolder: Folders["restoreFolder"];
  moveFolder: Folders["moveFolder"];
  updateFolder: Folders["updateFolder"];
}

/**
 * Deleting, moving or renaming a folder from the sidebar. The folder moves the files under it and then rewrites every note in it,
 * so their texts are read first, while they are still where the scan found them; if one cannot be read the folder is left as it is.
 */
export function useFolderActions({
  itemsRef,
  loadBodies,
  shares,
  askMove,
  showUndo,
  deleteFolder,
  restoreFolder,
  moveFolder,
  updateFolder,
}: FolderActionsDeps) {
  const idsInFolder = useCallback(
    (folderId: string) =>
      itemsRef.current
        .filter(
          (i) =>
            i.folderId === folderId || i.folderId?.startsWith(`${folderId}/`),
        )
        .map((i) => i.id),
    [itemsRef],
  );

  // Once the delete has happened on the disk, the Undo bar offers to bring the folder, its subfolders and every note back
  const handleDeleteFolder = useCallback(
    (id: string) => {
      // Deleting moves its notes up a level, which takes them out of the share, for everyone in it
      const name = fileName(id);
      if (holdsShare(shares, id)) {
        reportError(
          `Could not delete the folder "${name}". It is shared, or holds a shared folder, and deleting it would take its notes out of the share for everyone in it. Open Sharing… and stop sharing or leave first.`,
        );
        return;
      }
      loadBodies(idsInFolder(id)).then(
        async () => {
          const snapshot = await deleteFolder(id, itemsRef.current);
          if (snapshot)
            showUndo("the folder ", snapshot.folders[0].name, () =>
              restoreFolder(snapshot, () => itemsRef.current),
            );
        },
        (err) =>
          reportError(`Could not delete the folder "${fileName(id)}"`, err),
      );
    },
    [
      deleteFolder,
      restoreFolder,
      showUndo,
      itemsRef,
      loadBodies,
      idsInFolder,
      shares,
    ],
  );

  // A folder under another parent: the notes under it are rewritten (their picture links take the new depth)
  const handleMoveFolder = useCallback(
    (id: string, parentId: string | null) => {
      const change = folderShareChange(shares, id, parentId);
      if (change === "nested") {
        reportError(
          `Could not move the folder "${fileName(id)}". It is shared, or holds a shared folder, and a shared folder cannot be inside another one.`,
        );
        return;
      }
      askMove({
        what: "folder",
        title: fileName(id),
        change,
        go: () =>
          loadBodies(idsInFolder(id)).then(
            () => moveFolder(id, parentId),
            (err) =>
              reportError(`Could not move the folder "${fileName(id)}"`, err),
          ),
      });
    },
    [moveFolder, loadBodies, idsInFolder, shares, askMove],
  );

  const handleRenameFolder = useCallback(
    (id: string, name: string) => {
      loadBodies(idsInFolder(id)).then(
        () => updateFolder(id, name),
        (err) =>
          reportError(`Could not rename the folder "${fileName(id)}"`, err),
      );
    },
    [updateFolder, loadBodies, idsInFolder],
  );

  return { handleDeleteFolder, handleMoveFolder, handleRenameFolder };
}
