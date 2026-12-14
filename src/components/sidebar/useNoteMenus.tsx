import type { RefObject } from "react";
import { useClipboard } from "../../hooks/useClipboard";
import type { NearRow } from "../../hooks/useDragToFolder";
import { useStable } from "../../hooks/useLatest";
import { noteColor } from "../../lib/fileFormat";
import { firstCodeBlock } from "../../lib/markdown/codeBlocks";
import type { ColorKey } from "../../lib/tasks/taskStore";
import { itemKind } from "../../lib/utils";
import type { Folder, Item, ItemKind } from "../../types";
import { shareOf, useShareMarks } from "../sharing/ShareContext";
import type { MenuEntry } from "../ui/ContextMenu";
import { useContextMenu } from "../ui/ContextMenuProvider";
import {
  ChevronDownIcon,
  ChevronUpIcon,
  ClipboardCopyIcon,
  ClipboardIcon,
  EditIcon,
  FolderPlusIcon,
  KindIcon,
  TextCursorInputIcon,
} from "../ui/Icon";
import {
  colorEntry,
  duplicateEntry,
  moveToEntry,
  revealEntries,
  shareEntry,
  trashEntry,
} from "./menuEntries";
import { newItemEntries } from "./newKinds";
import { FOLDER_COMPARE, type SortBy } from "./sidebarSort";

interface NoteMenusInput {
  tree: RefObject<HTMLDivElement | null>;
  /** The notes in the order shown */
  sorted: Item[];
  folders: Folder[];
  sortBy: SortBy;
  /** The note that is open in the editor: its name and folder belong to the editor until it closes */
  editingItemId: string | null;
  /** The note as it is now, with its text; `sorted` may be older */
  getNote: (id: string) => Item | undefined;
  placeItem: (movedId: string, near: NearRow) => void;
  selectItem: (id: string) => void;
  startRenameItem: (id: string) => void;
  openNewFolder: () => void;
  onNew: (kind: ItemKind, folderId?: string | null) => void;
  onEditItem: (id: string) => void;
  onDuplicateItem: (id: string) => void;
  onColorItem: (id: string, color: ColorKey | null) => void;
  onDeleteItem: (id: string) => void;
  onRevealItem: (item: Item) => void;
  onCopyItemPath: (item: Item) => void;
  onMoveItem: (itemId: string, targetFolderId: string | null) => void;
}

/** The menus of the notes tree: a note's (right-click, the "…" button, the menu key) and the empty space's. */
export function useNoteMenus({
  tree,
  sorted,
  folders,
  sortBy,
  editingItemId,
  getNote,
  placeItem,
  selectItem,
  startRenameItem,
  openNewFolder,
  onNew,
  onEditItem,
  onDuplicateItem,
  onColorItem,
  onDeleteItem,
  onRevealItem,
  onCopyItemPath,
  onMoveItem,
}: NoteMenusInput) {
  const { shares, open: openShare } = useShareMarks();
  const { open, openAt } = useContextMenu();
  const { copy } = useClipboard();

  const treeEntries = (): MenuEntry[] => [
    // No folder: Ctrl+N starts the note wherever the selection is, so the entries carry no shortcut
    ...newItemEntries((kind) => onNew(kind, null), "", false),
    "separator",
    {
      label: "New folder",
      icon: <FolderPlusIcon size={14} />,
      onSelect: openNewFolder,
    },
  ];

  const itemEntries = (row: Item): MenuEntry[] => {
    // The rows may be older than the note in what they do not show: the text and whether it is read yet
    const item = getNote(row.id) ?? row;
    const kind = itemKind(item);
    const siblings = sorted.filter((i) => i.folderId === item.folderId);
    const at = siblings.findIndex((i) => i.id === item.id);
    return [
      {
        label: "Open",
        icon: <KindIcon kind={kind} size={14} />,
        onSelect: () => selectItem(item.id),
      },
      {
        label: "Edit",
        icon: <EditIcon size={14} />,
        keys: "Ctrl+E",
        onSelect: () => onEditItem(item.id),
      },
      {
        label: "Rename",
        icon: <TextCursorInputIcon size={14} />,
        keys: "F2",
        disabled: item.id === editingItemId,
        onSelect: () => startRenameItem(item.id),
      },
      colorEntry(noteColor(item), (color) => onColorItem(item.id, color)),
      shareEntry(shareOf(shares, "note", item.id) !== undefined, () =>
        openShare({ kind: "note", id: item.id, name: item.title }),
      ),
      duplicateEntry(() => onDuplicateItem(item.id)),
      {
        label: "Copy note",
        icon: <ClipboardIcon size={14} />,
        // Its text may not be read yet (the start of a big vault): there is nothing to copy until it is
        disabled: !!item.unloaded,
        onSelect: () => copy(item.body),
      },
      ...(kind === "code"
        ? [
            {
              label: "Copy code",
              icon: <ClipboardCopyIcon size={14} />,
              disabled: !!item.unloaded,
              onSelect: () => copy(firstCodeBlock(item.body)),
            },
          ]
        : []),
      "separator",
      {
        label: "Move up",
        icon: <ChevronUpIcon size={14} />,
        disabled: at <= 0,
        onSelect: () =>
          placeItem(item.id, { id: siblings[at - 1].id, after: false }),
      },
      {
        label: "Move down",
        icon: <ChevronDownIcon size={14} />,
        disabled: at === -1 || at === siblings.length - 1,
        onSelect: () =>
          placeItem(item.id, { id: siblings[at + 1].id, after: true }),
      },
      moveToEntry({
        folders,
        compare: FOLDER_COMPARE[sortBy],
        rootLabel: "No folder",
        currentId: item.folderId,
        disabled: item.id === editingItemId,
        onPick: (folderId) => onMoveItem(item.id, folderId),
      }),
      ...revealEntries(
        () => onRevealItem(item),
        () => onCopyItemPath(item),
      ),
      "separator",
      trashEntry(() => onDeleteItem(item.id)),
    ];
  };

  // The row gives its id: the note comes from the newest list
  const handleItemContextMenu = useStable((e: React.MouseEvent, id: string) => {
    const item = getNote(id);
    if (item) open(e, itemEntries(item)); // stops the event: the tree behind has its own menu
  });

  // The "…" button of a note row: the same menu, under the button
  const openItemMenuAt = useStable((id: string, x: number, y: number) => {
    const item = getNote(id);
    if (!item) return;
    // The menu hands the focus back to what had it: the tree, not the button, so the keys go on working
    tree.current?.focus({ preventScroll: true, focusVisible: false });
    openAt(x, y, itemEntries(item));
  });

  return { treeEntries, itemEntries, handleItemContextMenu, openItemMenuAt };
}
