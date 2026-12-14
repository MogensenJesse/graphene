import { type RefObject, useMemo } from "react";
import { noteColor } from "../../lib/fileFormat";
import { compareFoldersManual } from "../../lib/order";
import type { ShareInfo } from "../../lib/sync/shareService";
import type { ColorKey } from "../../lib/tasks/taskStore";
import type { Folder, Item, ItemKind } from "../../types";
import type { OpenSettings } from "../dialogs/SettingsDialog";
import { type ShareMarks, shareOf } from "../sharing/ShareContext";
import {
  colorEntry,
  duplicateEntry,
  moveToEntry,
  revealEntries,
  shareEntry,
  trashEntry,
} from "../sidebar/menuEntries";
import { newItemEntries } from "../sidebar/newKinds";
import type { MenuEntry } from "../ui/ContextMenu";
import { GearIcon, HistoryIcon, PlusIcon, SearchIcon } from "../ui/Icon";
import type { Mode } from "./appMode";

interface MoreEntriesInput {
  phone: boolean;
  mode: Mode;
  folders: Folder[];
  /** The open note; none while a draft that is not saved yet is open */
  selectedItem: Item | undefined;
  selectedId: string | null;
  /** Saves the editor and waits for the writes (see MainApp): a copy or a history includes what was typed a moment ago */
  flushRef: RefObject<((leaving?: boolean) => Promise<boolean>) | null>;
  /** The server's id of the vault when it syncs: only then is there a version history */
  syncedScope: string | null;
  openHistory: (id: string) => void;
  shares: readonly ShareInfo[];
  shareMarks: ShareMarks;
  onMove: (id: string, folderId: string | null) => void;
  onDuplicate: (id: string) => void;
  onColor: (id: string, color: ColorKey | null) => void;
  onReveal: (item: Item) => void;
  onCopyPath: (item: Item) => void;
  onDelete: (id: string) => void;
}

/** The "…" button of the open note, and the end of its right-click menu. A draft that is not saved yet has no note to act on. */
export function useMoreEntries({
  phone,
  mode,
  folders,
  selectedItem,
  selectedId,
  flushRef,
  syncedScope,
  openHistory,
  shares,
  shareMarks,
  onMove,
  onDuplicate,
  onColor,
  onReveal,
  onCopyPath,
  onDelete,
}: MoreEntriesInput): MenuEntry[] {
  return useMemo<MenuEntry[]>(
    () => [
      // A phone's header has no folder chip (the title needs the room): the folder is moved from here, in the reading view
      ...(phone && mode === "detail" && selectedItem
        ? [
            // The order of the note header's own folder list on a computer
            moveToEntry({
              folders,
              compare: compareFoldersManual,
              rootLabel: "No folder",
              currentId: selectedItem.folderId,
              onPick: (id) => onMove(selectedItem.id, id),
            }),
          ]
        : []),
      ...(selectedItem
        ? [
            colorEntry(noteColor(selectedItem), (color) =>
              onColor(selectedItem.id, color),
            ),
            shareEntry(
              shareOf(shares, "note", selectedItem.id) !== undefined,
              () =>
                shareMarks.open({
                  kind: "note",
                  id: selectedItem.id,
                  name: selectedItem.title,
                }),
            ),
          ]
        : []),
      duplicateEntry(() => {
        if (!selectedId) return;
        flushRef.current?.(); // the copy includes what was typed a moment ago
        onDuplicate(selectedId);
      }, !selectedItem),
      ...(syncedScope
        ? [
            {
              label: "Version history…",
              icon: <HistoryIcon size={14} />,
              disabled: !selectedItem,
              onSelect: () => {
                if (!selectedId) return;
                flushRef.current?.(); // the note as it is now, with what was typed a moment ago
                openHistory(selectedId);
              },
            },
          ]
        : []),
      ...revealEntries(
        () => selectedItem && onReveal(selectedItem),
        () => selectedItem && onCopyPath(selectedItem),
        !selectedItem,
      ),
      "separator",
      trashEntry(() => selectedId && onDelete(selectedId), !selectedItem),
    ],
    [
      phone,
      mode,
      folders,
      onMove,
      selectedItem,
      selectedId,
      flushRef,
      syncedScope,
      openHistory,
      shares,
      shareMarks,
      onDuplicate,
      onColor,
      onReveal,
      onCopyPath,
      onDelete,
    ],
  );
}

/** Right-click on any part of the window that has no menu of its own. The Tasks tab has tasks to add, not notes. */
export function appEntries({
  loadFailed,
  inTasks,
  onAddTask,
  onNew,
  onSearch,
  onSettings,
}: {
  /** The vault cannot be opened: nothing new is started */
  loadFailed: boolean;
  inTasks: boolean;
  onAddTask: () => void;
  onNew: (kind: ItemKind) => void;
  onSearch: () => void;
  onSettings: OpenSettings;
}): MenuEntry[] {
  return [
    ...(loadFailed
      ? []
      : [
          ...(inTasks
            ? [
                {
                  label: "New task",
                  icon: <PlusIcon size={14} />,
                  keys: "Ctrl+N",
                  onSelect: onAddTask,
                },
              ]
            : newItemEntries(onNew)),
          "separator" as const,
        ]),
    {
      label: "Search…",
      icon: <SearchIcon size={14} />,
      keys: "Ctrl+K",
      onSelect: onSearch,
    },
    {
      label: "Settings…",
      icon: <GearIcon size={14} />,
      keys: "Ctrl+,",
      onSelect: () => onSettings(),
    },
  ];
}
