import { type KeyboardEvent, type RefObject, useContext } from "react";
import { isFolderCollapsed, setFolderCollapsed } from "../../lib/prefs";
import type { NotesByFolder } from "../../lib/rowItems";
import {
  type TreeKey,
  type TreeMove,
  treeItemId,
  treeStep,
  visibleRows,
} from "../../lib/treeNav";
import { VaultPathContext } from "../../lib/vault/attachmentStore";
import type { Folder, Item } from "../../types";
import type { MenuEntry } from "../ui/ContextMenu";
import { useContextMenu } from "../ui/ContextMenuProvider";

// What each key does on the tree (see lib/treeNav); Enter and Space are handled beside them
const TREE_MOVES = new Map<string, TreeMove>([
  ["ArrowDown", "down"],
  ["ArrowUp", "up"],
  ["Home", "home"],
  ["End", "end"],
  ["ArrowRight", "right"],
  ["ArrowLeft", "left"],
]);

interface TreeKeysInput {
  tree: RefObject<HTMLDivElement | null>;
  items: Item[];
  folders: Folder[];
  byFolder: NotesByFolder;
  /** The order the folders are shown in */
  compareFolders: (a: Folder, b: Folder) => number;
  /** The row the tree is on */
  activeRow: TreeKey | null;
  selectedId: string | null;
  selectedFolderId: string | null;
  unavailable: boolean;
  onSelect: (id: string) => void;
  onSelectFolder: (id: string | null) => void;
  startRenameItem: (id: string) => void;
  startRenameFolder: (id: string) => void;
  itemEntries: (item: Item) => MenuEntry[];
  treeEntries: () => MenuEntry[];
}

/** The keyboard of the notes tree: the arrows, Home and End, Enter and Space, F2 (rename) and the menu keys. */
export function useTreeKeys({
  tree,
  items,
  folders,
  byFolder,
  compareFolders,
  activeRow,
  selectedId,
  selectedFolderId,
  unavailable,
  onSelect,
  onSelectFolder,
  startRenameItem,
  startRenameFolder,
  itemEntries,
  treeEntries,
}: TreeKeysInput) {
  const vault = useContext(VaultPathContext) ?? "";
  const { openAt } = useContextMenu();

  // A key on the tree: where it goes is lib/treeNav's. A note is opened (the selection follows the keys), a
  // folder is only highlighted, or opened or closed
  const moveInTree = (move: TreeMove) => {
    const rows = visibleRows(folders, byFolder, compareFolders, (id) =>
      isFolderCollapsed(vault, id),
    );
    const step = treeStep(rows, activeRow, move);
    if (!step) return;
    if (step.do === "focus") {
      if (step.row.kind === "folder") onSelectFolder(step.row.id);
      else onSelect(step.row.id);
      document
        .getElementById(treeItemId(step.row))
        ?.scrollIntoView({ block: "nearest" });
    } else setFolderCollapsed(vault, step.id, step.do === "collapse");
  };

  // Opens the note, or opens or closes the folder: what a click on the row does
  const activate = (row: TreeKey) => {
    if (row.kind === "item") onSelect(row.id);
    else setFolderCollapsed(vault, row.id, !isFolderCollapsed(vault, row.id));
  };

  const rename = (
    e: KeyboardEvent,
    row: HTMLElement | null | undefined,
    item: Item | undefined,
  ) => {
    // The header's own F2 (rename the open note) must not fire as well. A highlighted folder is the one to
    // rename, else the selected note; with neither in view the header's F2 still renames the open note
    if (selectedFolderId) {
      e.stopPropagation();
      const folderRow = tree.current?.querySelector(
        `[data-sort-kind="folder"][data-sort-id="${CSS.escape(selectedFolderId)}"]`,
      );
      if (folderRow) startRenameFolder(selectedFolderId);
    } else if (row && item) {
      e.stopPropagation();
      startRenameItem(item.id);
    }
  };

  const openMenu = (
    row: HTMLElement | null | undefined,
    item: Item | undefined,
  ) => {
    // A highlighted folder has its own menu (Move up, Move to, Delete ...): it is asked for as a right-click on its row
    const folderRow = selectedFolderId
      ? document.getElementById(
          treeItemId({ kind: "folder", id: selectedFolderId }),
        )
      : null;
    if (folderRow) {
      const r = folderRow.getBoundingClientRect();
      folderRow.dispatchEvent(
        new MouseEvent("contextmenu", {
          bubbles: true,
          cancelable: true,
          clientX: r.left + 24,
          clientY: r.bottom,
        }),
      );
      return;
    }
    // Anchored on the selected row, or on the tree when nothing visible is selected
    const rect = (row ?? tree.current)?.getBoundingClientRect();
    if (rect && !unavailable)
      openAt(
        rect.left + 24,
        rect.bottom,
        row && item ? itemEntries(item) : treeEntries(),
      );
  };

  return (e: KeyboardEvent<HTMLDivElement>) => {
    // Ignore keys typed into the folder name inputs that live inside the tree
    if (e.target !== e.currentTarget) return;
    const plain = !(e.ctrlKey || e.metaKey || e.altKey || e.shiftKey);
    const move = plain ? TREE_MOVES.get(e.key) : undefined;
    if (move) {
      e.preventDefault();
      moveInTree(move);
    } else if (plain && (e.key === "Enter" || e.key === " ")) {
      if (!activeRow) return;
      e.preventDefault();
      activate(activeRow);
    } else if (
      e.key === "F2" ||
      e.key === "ContextMenu" ||
      (e.key === "F10" && e.shiftKey)
    ) {
      const row = selectedId
        ? tree.current?.querySelector<HTMLElement>(
            `[data-item-id="${selectedId}"]`,
          )
        : null;
      const item = items.find((i) => i.id === selectedId);
      e.preventDefault();
      if (e.key === "F2") rename(e, row, item);
      else openMenu(row, item);
    }
  };
}
