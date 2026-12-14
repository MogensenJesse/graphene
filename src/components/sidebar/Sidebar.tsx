import {
  type ComponentProps,
  memo,
  type ReactNode,
  useCallback,
  useContext,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import { useDeleteConfirm } from "../../hooks/useDeleteConfirm";
import {
  TRASH_DROP_ID,
  useDragToFolder,
  useDragValue,
} from "../../hooks/useDragToFolder";
import { useStable } from "../../hooks/useLatest";
import type { Vaults } from "../../hooks/useVaults";
import { noteColor } from "../../lib/fileFormat";
import { perfRender } from "../../lib/perf";
import { isFolderCollapsed, setFolderCollapsed } from "../../lib/prefs";
import type { ColorKey } from "../../lib/tasks/taskStore";
import { type TreeKey, treeItemId } from "../../lib/treeNav";
import type { DragStore } from "../../lib/ui/dragStore";
import { pointBelow } from "../../lib/ui/popoverBounds";
import { itemKind } from "../../lib/utils";
import { VaultPathContext } from "../../lib/vault/attachmentStore";
import { namesUnder, validateFolderName } from "../../lib/vault/folderName";
import { folderChain } from "../../lib/vault/folderOps";
import type { Folder, Item, ItemKind } from "../../types";
import type { OpenSettings } from "../dialogs/SettingsDialog";
import Button from "../ui/Button";
import { useContextMenu } from "../ui/ContextMenuProvider";
import DragGhost from "../ui/DragGhost";
import { FolderPlusIcon, SortIcon } from "../ui/Icon";
import IconButton from "../ui/IconButton";
import InlineInput from "../ui/InlineInput";
import Segmented from "../ui/Segmented";
import Tooltip from "../ui/Tooltip";
import FolderRow from "./FolderRow";
import ItemRow from "./ItemRow";
import { NEW_KINDS } from "./newKinds";
import SearchNavItem from "./SearchNavItem";
import SidebarFooter from "./SidebarFooter";
import SidebarHeader from "./SidebarHeader";
import { FOLDER_COMPARE, SORT_LABEL, SORT_ORDER } from "./sidebarSort";
import { type SidebarTab, TABS } from "./sidebarTabs";
import { useNoteMenus } from "./useNoteMenus";
import { useSidebarOrder } from "./useSidebarOrder";
import { useTreeKeys } from "./useTreeKeys";

/**
 * What the sidebar asks of the app, in one object so it is one prop. App builds it with useMemo: it changes only when one of the
 * handlers does, which is when the sidebar had to render for a changed prop before.
 */
export interface SidebarActions {
  onTabChange: (tab: SidebarTab) => void;
  onSelect: (id: string) => void;
  onSelectFolder: (id: string | null) => void;
  // folderId omitted = wherever the selection is; null = no folder
  onNew: (kind: ItemKind, folderId?: string | null) => void;
  onEditItem: (id: string) => void;
  onDuplicateItem: (id: string) => void;
  // A note's colour (null: none), kept in its file
  onColorItem: (id: string, color: ColorKey | null) => void;
  onDeleteItem: (id: string) => void;
  onRenameItem: (id: string, title: string) => void;
  onRevealItem: (item: Item) => void;
  onRevealFolder: (folderId: string) => void;
  onCopyItemPath: (item: Item) => void;
  onCopyFolderPath: (folderId: string) => void;
  // A folder under another parent (null: the vault root)
  onMoveFolder: (id: string, parentId: string | null) => void;
  onShowUpdate: () => void;
  onOpenTrash: () => void;
  onOpenSettings: OpenSettings;
  onAddFolder: (name: string, parentId: string | null) => void;
  onRenameFolder: (id: string, name: string) => void;
  onDeleteFolder: (id: string) => void;
  onMoveItem: (itemId: string, targetFolderId: string | null) => void;
  // Puts notes in a new order: the ranks to write, and the note that was dragged with the folder it now sits in
  onReorderItems: (
    ranks: Record<string, number>,
    movedId: string,
    folderId: string | null,
  ) => void;
  onReorderFolders: (ranks: Record<string, number>) => void;
  onOpenSearch: () => void;
}

interface SidebarProps {
  // The notes as the rows need them (see lib/rowItems): the same array, and the same objects, while nothing a row shows has changed,
  // so a batch of note texts does not render the sidebar. A note here may lack its text: use `getNote` for a note's own text
  items: Item[];
  /** The note as it is now, with its text (what a menu copies); `items` may be older. */
  getNote: (id: string) => Item | undefined;
  folders: Folder[];
  selectedId: string | null;
  selectedFolderId: string | null;
  unsavedItemId: string | null;
  /** The first scan has not returned yet: the list is empty because nothing is known, not because the vault is. */
  loading?: boolean;
  /** The vault cannot be opened (VaultUnavailable shows): nothing here may write into it, so New note, New code, Add folder and the tree's menu are off. */
  unavailable?: boolean;
  trashedCount: number;
  trashOpen: boolean;
  tab: SidebarTab;
  // What the Tasks tab shows in place of the notes (the lists: see TaskLists)
  tasksPanel: ReactNode;
  // A phone (see App): Trash and Settings are in the header, and the footer is only the Trash's drop zone while a note is dragged
  phone?: boolean;
  updateAvailable: boolean;
  vaults: Vaults;
  // Item open in the editor: its title and folder belong to the editor until it closes
  editingItemId: string | null;
  actions: SidebarActions;
}

// The tree's own element carries the tint of the unfiled zone. It reads the drag itself, so Sidebar does not render when the pointer
// crosses into or out of that zone (its children are the same elements as before, so they do not render either)
function TreeFrame({
  drag,
  ...props
}: ComponentProps<"div"> & { drag: DragStore }) {
  const over = useDragValue(
    drag,
    (view) => view.source !== null && view.overId === null,
  );
  return (
    <div
      {...props}
      className={`sidebar__folders${over ? " sidebar__folders--drag-over" : ""}`}
    />
  );
}

function Sidebar({
  items,
  getNote,
  folders,
  selectedId,
  selectedFolderId,
  unsavedItemId,
  loading = false,
  unavailable = false,
  trashedCount,
  trashOpen,
  tab,
  tasksPanel,
  phone = false,
  updateAvailable,
  vaults,
  editingItemId,
  actions,
}: SidebarProps) {
  perfRender("Sidebar");
  const {
    onTabChange,
    onSelect,
    onSelectFolder,
    onNew,
    onEditItem,
    onDuplicateItem,
    onColorItem,
    onDeleteItem,
    onRenameItem,
    onRevealItem,
    onRevealFolder,
    onCopyItemPath,
    onCopyFolderPath,
    onMoveFolder,
    onShowUpdate,
    onOpenTrash,
    onOpenSettings,
    onAddFolder,
    onRenameFolder,
    onDeleteFolder,
    onMoveItem,
    onReorderItems,
    onReorderFolders,
    onOpenSearch,
  } = actions;
  const [showAddFolder, setShowAddFolder] = useState(false);
  const { open, openAt } = useContextMenu();
  const [renamingItemId, setRenamingItemId] = useState<string | null>(null);
  const [renamingFolderId, setRenamingFolderId] = useState<string | null>(null);

  // The rows are the tree, and the keys and the focus are its; the list around them scrolls, and holds the header and the box for
  // a new folder, which are not tree items
  const treeRef = useRef<HTMLDivElement>(null);
  const listRef = useRef<HTMLDivElement>(null);

  // Each tab's list is unmounted while the other tab shows, so its scroll position is kept here and put back when the tab returns
  const asideRef = useRef<HTMLElement>(null);
  const scrolls = useRef({ notes: 0, tasks: 0 });
  useLayoutEffect(() => {
    const list =
      asideRef.current?.querySelector<HTMLElement>(".sidebar__folders");
    if (list) list.scrollTop = scrolls.current[tab];
  }, [tab]);

  // The Del key (with the tree focused) and the folder menu ask first; the banner below is the confirmation
  const folderDelete = useDeleteConfirm(
    selectedFolderId ?? "",
    () => {
      if (selectedFolderId !== null) onDeleteFolder(selectedFolderId);
    },
    selectedFolderId !== null,
    treeRef,
  );

  const {
    sortBy,
    chooseSort,
    rootFolders,
    sorted,
    byFolder,
    unfiledItems,
    placeItem,
    placeFolder,
    moveFolder,
  } = useSidebarOrder({ items, folders, onReorderItems, onReorderFolders });

  const { drag, startDrag } = useDragToFolder((source, target, near) => {
    if (near) {
      if (source.kind === "item") placeItem(source.id, near);
      else placeFolder(source.id, near);
    } else if (target === TRASH_DROP_ID) onDeleteItem(source.id);
    else if (target !== undefined) onMoveItem(source.id, target);
  });
  // Kept the same function, so the memoised rows are not rendered again for a new one
  const startItemDrag = useCallback(
    (e: React.PointerEvent, id: string, label: string) =>
      startDrag(e, { kind: "item", id, label }),
    [startDrag],
  );
  const startFolderDrag = useCallback(
    (e: React.PointerEvent, folder: Folder) =>
      startDrag(e, {
        kind: "folder",
        id: folder.id,
        label: folder.name,
        parent: folder.parentId ?? "",
      }),
    [startDrag],
  );

  // A note that is newly the selected one (Ctrl+K, an Undo, a note made in a folder) opens the folders around it so it can be seen. It is
  // done in the render that picks it: the folder rows read their open state as they render. Only a new pick does, so a folder the user
  // closes afterwards stays closed
  const vault = useContext(VaultPathContext) ?? "";
  const revealed = useRef(selectedId);
  if (revealed.current !== selectedId) {
    revealed.current = selectedId;
    const at = items.find((i) => i.id === selectedId)?.folderId ?? null;
    for (const id of folderChain(at))
      if (isFolderCollapsed(vault, id))
        setFolderCollapsed(vault, id, false, false); // silent: this is a render, the rows read it as they render
  }
  // ...and the list scrolls to it when it is out of view. One already in view stays put, and so does the list on a return from the
  // other tab (the selection did not change then). Only the list moves: scrollIntoView would also scroll a floating sidebar that is
  // slid out of the window
  useEffect(() => {
    const list = listRef.current;
    const row =
      selectedId &&
      list?.querySelector<HTMLElement>(
        `[data-item-id="${CSS.escape(selectedId)}"]`,
      );
    if (!list || !row) return;
    const r = row.getBoundingClientRect();
    const l = list.getBoundingClientRect();
    if (r.top < l.top) list.scrollTop += r.top - l.top;
    else if (r.bottom > l.bottom) list.scrollTop += r.bottom - l.bottom;
  }, [selectedId]);

  const countLabel = loading
    ? "Loading…"
    : `${sorted.length} ${sorted.length === 1 ? "note" : "notes"}`;

  const openSortMenu = (e: React.MouseEvent<HTMLButtonElement>) => {
    openAt(
      ...pointBelow(e.currentTarget),
      SORT_ORDER.map((s) => ({
        label: SORT_LABEL[s],
        checked: s === sortBy,
        onSelect: () => chooseSort(s),
      })),
    );
  };

  // The row the tree is on: the highlighted folder, else the open note (a folder can be highlighted while a note stays open)
  const activeRow: TreeKey | null = selectedFolderId
    ? { kind: "folder", id: selectedFolderId }
    : selectedId
      ? { kind: "item", id: selectedId }
      : null;

  // Clicking an item parks focus on the tree so the arrow keys keep working from there
  // The functions the memoised rows are given stay the same ones (useStable) and run what the newest render says
  const selectItem = useStable((id: string) => {
    onSelect(id);
    // No ring: after a key press elsewhere (a draft's textarea) the browser would show one round the whole tree
    treeRef.current?.focus({ preventScroll: true, focusVisible: false });
  });

  // A click on a folder parks the focus on the tree too, so the keys (the arrows, Right and Left) work from there at once
  const selectFolder = useStable((id: string | null) => {
    onSelectFolder(id);
    treeRef.current?.focus({ preventScroll: true, focusVisible: false });
  });

  const handleAddSubfolder = useStable((parentId: string, name: string) =>
    onAddFolder(name, parentId),
  );

  // The folder menu goes through the same confirmation banner as the Del key
  const requestDeleteFolder = useStable((id: string) => {
    onSelectFolder(id); // the banner only renders for the selected folder
    folderDelete.arm(id);
  });
  const confirmDeleteFolder = useStable(() => folderDelete.requestDelete());
  const cancelDeleteFolder = useStable(() => folderDelete.cancelConfirm());

  const { treeEntries, itemEntries, handleItemContextMenu, openItemMenuAt } =
    useNoteMenus({
      tree: treeRef,
      sorted,
      folders,
      sortBy,
      editingItemId,
      getNote,
      placeItem,
      selectItem,
      startRenameItem: setRenamingItemId,
      openNewFolder: () => setShowAddFolder(true),
      onNew,
      onEditItem,
      onDuplicateItem,
      onColorItem,
      onDeleteItem,
      onRevealItem,
      onCopyItemPath,
      onMoveItem,
    });

  const handleTreeKeyDown = useTreeKeys({
    tree: treeRef,
    items,
    folders,
    byFolder,
    compareFolders: FOLDER_COMPARE[sortBy],
    activeRow,
    selectedId,
    selectedFolderId,
    unavailable,
    onSelect,
    onSelectFolder,
    startRenameItem: setRenamingItemId,
    startRenameFolder: setRenamingFolderId,
    itemEntries,
    treeEntries,
  });

  const handleItemRenameEnd = useStable((id: string, title: string | null) => {
    setRenamingItemId(null);
    const current = items.find((i) => i.id === id);
    if (title !== null && current && title !== current.title)
      onRenameItem(id, title);
    // Enter/Escape leave focus on the removed input; a blur (click elsewhere) must keep its new target
    if (document.activeElement instanceof HTMLInputElement)
      treeRef.current?.focus({ preventScroll: true });
  });

  // A folder's rename field (FolderRow) opens and closes through here, so F2 can start it
  const handleFolderRenaming = useStable((id: string | null) => {
    setRenamingFolderId(id);
    // Enter and Escape leave the focus on the removed input (see above): the tree takes it back
    if (id === null && document.activeElement instanceof HTMLInputElement)
      treeRef.current?.focus({ preventScroll: true });
  });

  return (
    <aside
      ref={asideRef}
      className="sidebar"
      onScrollCapture={(e) => {
        if (
          e.target instanceof HTMLElement &&
          e.target.classList.contains("sidebar__folders")
        )
          scrolls.current[tab] = e.target.scrollTop;
      }}
    >
      <SidebarHeader
        updateAvailable={updateAvailable}
        vaults={vaults}
        onShowUpdate={onShowUpdate}
        onOpenSettings={onOpenSettings}
        phone={phone}
        tab={tab}
        trashedCount={trashedCount}
        unavailable={unavailable}
        onOpenTrash={onOpenTrash}
      />

      {!phone && (
        <Segmented
          label="Sidebar"
          className="sidebar__tabs"
          value={tab}
          options={TABS}
          onChange={onTabChange}
        />
      )}

      {tab === "tasks" ? (
        unavailable ? (
          // The lists and their "+" buttons would write into the vault: not while it cannot be opened
          <div className="sidebar__empty">
            Tasks are not available while the vault cannot be opened
          </div>
        ) : (
          tasksPanel
        )
      ) : (
        <>
          {/* Search first, as in the Tasks tab; then new note, new code */}
          <nav className="sidebar__nav">
            <SearchNavItem onClick={onOpenSearch} />
            {!phone &&
              NEW_KINDS.map(({ kind, label, Icon, shortcut }) => (
                <Tooltip key={kind} label={`New ${label}`} keys={shortcut}>
                  <button
                    type="button"
                    className="sidebar__nav-item sidebar__nav-item--new"
                    disabled={unavailable}
                    onClick={() => onNew(kind)}
                  >
                    <Icon size={16} />
                    <span>New {label}</span>
                  </button>
                </Tooltip>
              ))}
          </nav>

          {/* Folder + tree section */}
          {unavailable ? (
            // Nothing can be listed, counted or written while the vault cannot be opened: say so, not "0 notes" and "Nothing here yet"
            <div className="sidebar__folders">
              <div className="sidebar__empty">
                Notes are not available while the vault cannot be opened
              </div>
            </div>
          ) : (
            <TreeFrame
              drag={drag}
              ref={listRef}
              data-folder-drop-id="unfiled"
              data-scrollbar
              onContextMenu={(e) => open(e, treeEntries())}
              onClick={(e) => {
                // Empty space deselects the folder
                if (
                  e.target === e.currentTarget ||
                  e.target === treeRef.current
                )
                  onSelectFolder(null);
              }}
            >
              <div className="sidebar__folders-header">
                <span className="sidebar__folders-label">{countLabel}</span>
                <div className="sidebar__folders-tools">
                  <Tooltip label={`Order: ${SORT_LABEL[sortBy]}`}>
                    <Button
                      variant="quiet"
                      size="sm"
                      onClick={openSortMenu}
                      aria-haspopup="menu"
                    >
                      <SortIcon size={11} />
                      {SORT_LABEL[sortBy]}
                    </Button>
                  </Tooltip>
                  <Tooltip label="New folder">
                    <IconButton
                      size="sm"
                      onClick={() => setShowAddFolder((v) => !v)}
                      aria-label="New folder at the top level"
                    >
                      <FolderPlusIcon size={13} />
                    </IconButton>
                  </Tooltip>
                </div>
              </div>

              {showAddFolder && (
                <div className="sidebar__folder-add-row">
                  <InlineInput
                    className="sidebar__folder-add-input"
                    placeholder="Folder name…"
                    validate={(name) =>
                      validateFolderName(name, namesUnder(folders, null))
                    }
                    onCommit={(name) => {
                      onAddFolder(name, null);
                      setShowAddFolder(false);
                    }}
                    onCancel={() => setShowAddFolder(false)}
                  />
                </div>
              )}

              <div
                ref={treeRef}
                className="sidebar__tree"
                role="tree"
                aria-label="Notes"
                aria-activedescendant={
                  activeRow ? treeItemId(activeRow) : undefined
                }
                // a tree is a composite widget: it is the single tab stop, takes the arrow keys, and keeps the focus while a row is active
                tabIndex={0}
                onKeyDown={handleTreeKeyDown}
              >
                {rootFolders.map((folder) => (
                  <FolderRow
                    key={folder.id}
                    folder={folder}
                    allFolders={folders}
                    byFolder={byFolder}
                    selectedFolderId={selectedFolderId}
                    selectedId={selectedId}
                    unsavedItemId={unsavedItemId}
                    drag={drag}
                    renamingItemId={renamingItemId}
                    renamingFolderId={renamingFolderId}
                    onRenamingFolder={handleFolderRenaming}
                    onSelect={selectFolder}
                    onSelectItem={selectItem}
                    compareFolders={FOLDER_COMPARE[sortBy]}
                    onMove={moveFolder}
                    onItemPointerDown={startItemDrag}
                    onFolderPointerDown={startFolderDrag}
                    onAddSubfolder={handleAddSubfolder}
                    onRename={onRenameFolder}
                    onDelete={requestDeleteFolder}
                    deleteConfirmId={
                      folderDelete.confirming ? selectedFolderId : null
                    }
                    onConfirmDelete={confirmDeleteFolder}
                    onCancelDelete={cancelDeleteFolder}
                    onNew={onNew}
                    onReveal={onRevealFolder}
                    onCopyPath={onCopyFolderPath}
                    onMoveTo={onMoveFolder}
                    onOpenMenu={openAt}
                    onItemContextMenu={handleItemContextMenu}
                    onItemRenameEnd={handleItemRenameEnd}
                    onItemMore={openItemMenuAt}
                  />
                ))}

                {/* Unfiled items — no folder assigned */}
                {unfiledItems.map((item) => (
                  <ItemRow
                    key={item.id}
                    id={item.id}
                    title={item.title}
                    kind={itemKind(item)}
                    color={noteColor(item)}
                    isSelected={selectedId === item.id}
                    isUnsaved={unsavedItemId === item.id}
                    isRenaming={renamingItemId === item.id}
                    level={1}
                    onSelect={selectItem}
                    onPointerDown={startItemDrag}
                    onContextMenu={handleItemContextMenu}
                    onRenameEnd={handleItemRenameEnd}
                    onMore={openItemMenuAt}
                  />
                ))}
              </div>

              {sorted.length === 0 && !loading && (
                <div className="sidebar__empty">Nothing here yet</div>
              )}
            </TreeFrame>
          )}
        </>
      )}

      <SidebarFooter
        phone={phone}
        tab={tab}
        trashOpen={trashOpen}
        trashedCount={trashedCount}
        unavailable={unavailable}
        drag={drag}
        onOpenTrash={onOpenTrash}
        onOpenSettings={onOpenSettings}
      />

      {/* Drag ghost — follows cursor while dragging */}
      <DragGhost drag={drag} />
    </aside>
  );
}

export default memo(Sidebar);
