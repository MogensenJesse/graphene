import { writeText } from "@tauri-apps/plugin-clipboard-manager";
import { revealItemInDir } from "@tauri-apps/plugin-opener";
import { folderAbsPath, itemFilePath } from "../lib/itemPaths";
import { nativePath } from "../lib/paths";
import type { Item } from "../types";
import { useStable } from "./useLatest";

/** Show a note's file or a folder in the file manager, or copy where it is: for the sidebar menus and the open note's menu. */
export function usePathActions(vaultPath: string) {
  const handleRevealItem = useStable((item: Item) => {
    revealItemInDir(itemFilePath(vaultPath, item)).catch(console.error);
  });

  const handleRevealFolder = useStable((folderId: string) => {
    revealItemInDir(folderAbsPath(vaultPath, folderId)).catch(console.error);
  });

  // The absolute path, as Windows writes it, for pasting into Explorer, a terminal or a message
  const handleCopyItemPath = useStable((item: Item) => {
    writeText(nativePath(itemFilePath(vaultPath, item))).catch(console.error);
  });

  const handleCopyFolderPath = useStable((folderId: string) => {
    writeText(nativePath(folderAbsPath(vaultPath, folderId))).catch(
      console.error,
    );
  });

  return {
    handleRevealItem,
    handleRevealFolder,
    handleCopyItemPath,
    handleCopyFolderPath,
  };
}
