// Entries that more than one menu has, so each is written once.
import type { ReactNode } from "react";
import { FILE_MANAGER, IS_MOBILE } from "../../lib/platform";
import { COLOR_KEYS, type ColorKey } from "../../lib/tasks/taskStore";
import { flattenFolders } from "../../lib/utils";
import type { Folder } from "../../types";
import ColorDot from "../ui/ColorDot";
import type { MenuEntry } from "../ui/ContextMenu";
import {
  ClipboardIcon,
  CopyIcon,
  ExternalLinkIcon,
  FolderIcon,
  FolderInputIcon,
  NoFolderIcon,
  TrashIcon,
  UsersIcon,
} from "../ui/Icon";

interface FolderChoice {
  folders: Folder[];
  /** The order of the folders among their siblings */
  compare: (a: Folder, b: Folder) => number;
  /** What choosing no folder is called: "No folder" for a note, "Top level" for a folder */
  rootLabel: string;
  /** Where the thing is now: that row is checked and cannot be chosen */
  currentId: string | null;
  /** Folders left out (a folder cannot go into itself or into what is inside it) */
  skip?: (folder: Folder) => boolean;
  /** Every row off (the note being edited cannot be moved) */
  disabled?: boolean;
  onPick: (folderId: string | null) => void;
}

/** The rows of a "Move to" menu: no folder, then every folder as a tree, indented by depth. */
export function folderChoiceEntries({
  folders,
  compare,
  rootLabel,
  currentId,
  skip,
  disabled = false,
  onPick,
}: FolderChoice): MenuEntry[] {
  const to = (
    id: string | null,
    label: string,
    icon: ReactNode,
    indent = 0,
  ): MenuEntry => ({
    label,
    icon,
    indent,
    checked: currentId === id,
    disabled: currentId === id || disabled,
    onSelect: () => onPick(id),
  });
  return [
    to(null, rootLabel, <NoFolderIcon size={14} />),
    ...flattenFolders(folders, compare)
      .filter(({ folder }) => !skip?.(folder))
      .map(({ folder, depth }) =>
        to(folder.id, folder.name, <FolderIcon size={14} />, depth),
      ),
  ];
}

const COLOR_LABEL: Record<ColorKey, string> = {
  red: "Red",
  orange: "Orange",
  yellow: "Yellow",
  green: "Green",
  blue: "Blue",
  purple: "Purple",
};

/** "Move to" and the folder choice under it: a note's or a folder's. */
export function moveToEntry(choice: FolderChoice): MenuEntry {
  return {
    label: "Move to",
    icon: <FolderInputIcon size={14} />,
    submenu: folderChoiceEntries(choice),
  };
}

/** "Duplicate" of a note. */
export function duplicateEntry(
  onSelect: () => void,
  disabled = false,
): MenuEntry {
  return {
    label: "Duplicate",
    icon: <CopyIcon size={14} />,
    disabled,
    onSelect,
  };
}

/** "Move to trash" of a note, with the Del key it answers to. */
export function trashEntry(onSelect: () => void, disabled = false): MenuEntry {
  return {
    label: "Move to trash",
    icon: <TrashIcon size={14} />,
    keys: "Del",
    danger: true,
    disabled,
    onSelect,
  };
}

/** "Share…" of a note ("Sharing…" once it is one): opens the dialog for it. */
export function shareEntry(shared: boolean, onOpen: () => void): MenuEntry {
  return {
    label: shared ? "Sharing…" : "Share…",
    icon: <UsersIcon size={14} />,
    onSelect: onOpen,
  };
}

/** The "Color" submenu of a list or a note: no colour, then the six, the one it has now checked. */
export function colorEntry(
  current: ColorKey | null | undefined,
  onPick: (color: ColorKey | null) => void,
): MenuEntry {
  return {
    label: "Color",
    icon: <ColorDot color={current} />,
    submenu: [
      {
        label: "No color",
        checked: !current,
        onSelect: () => onPick(null),
      },
      ...COLOR_KEYS.map((key) => ({
        label: COLOR_LABEL[key],
        icon: <ColorDot color={key} />,
        checked: current === key,
        onSelect: () => onPick(key),
      })),
    ],
  };
}

/** Show in Explorer and Copy path. A phone keeps its notes in the app's own storage, which no file manager shows: no entries there. */
export function revealEntries(
  onReveal: () => void,
  onCopyPath: () => void,
  disabled = false,
): MenuEntry[] {
  if (IS_MOBILE) return [];
  return [
    {
      label: `Show in ${FILE_MANAGER}`,
      icon: <ExternalLinkIcon size={14} />,
      disabled,
      onSelect: onReveal,
    },
    {
      label: "Copy path",
      icon: <ClipboardIcon size={14} />,
      disabled,
      onSelect: onCopyPath,
    },
  ];
}
