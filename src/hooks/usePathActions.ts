import { revealItemInDir } from "@tauri-apps/plugin-opener";
import { copyText } from "../lib/clipboard";
import { nativePath } from "../lib/paths";
import { folderAbsPath, itemFilePath } from "../lib/vault/itemPaths";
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

  // The absolute path, as the system writes it (Windows with backslashes), for pasting into Explorer, a terminal or a message
  const handleCopyItemPath = useStable((item: Item) => {
    copyText(nativePath(itemFilePath(vaultPath, item)));
  });

  const handleCopyFolderPath = useStable((folderId: string) => {
    copyText(nativePath(folderAbsPath(vaultPath, folderId)));
  });

  return {
    handleRevealItem,
    handleRevealFolder,
    handleCopyItemPath,
    handleCopyFolderPath,
  };
}
