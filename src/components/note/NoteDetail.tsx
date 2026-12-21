import { lazy, memo, Suspense, useCallback, useEffect, useRef } from "react";
import { useClipboard } from "../../hooks/useClipboard";
import { useDragToFolder } from "../../hooks/useDragToFolder";
import {
  type SearchMark,
  useDomFind,
  useFindState,
  useSearchMark,
} from "../../hooks/useFind";
import { useLatest } from "../../hooks/useLatest";
import { noteColor } from "../../lib/fileFormat";
import { doneLast, neighbourTaskItem } from "../../lib/markdown/markdownFormat";
import type { Unit, UnitKind } from "../../lib/markdown/moveUnit";
import { openLink } from "../../lib/openLink";
import { perfRender } from "../../lib/perf";
import type { DragKind } from "../../lib/ui/dragStore";
import { provideReadingPosition } from "../../lib/ui/readingPosition";
import type { Folder, Item } from "../../types";
import ColumnResizer from "../ui/ColumnResizer";
import type { MenuEntry } from "../ui/ContextMenu";
import { useContextMenu } from "../ui/ContextMenuProvider";
import DragGhost from "../ui/DragGhost";
import {
  ChevronDownIcon,
  ChevronUpIcon,
  ClipboardCopyIcon,
  ClipboardIcon,
  EditIcon,
  ExternalLinkIcon,
  ListChecksIcon,
} from "../ui/Icon";
import FindBar from "./FindBar";
import ItemActions from "./ItemActions";
import ItemHeader from "./ItemHeader";
import type { TaskActions } from "./MarkdownTasks";
import UnitGrip from "./UnitGrip";
import WordCount from "./WordCount";

// The search results whose note has been shown all open already (see `shown` in NoteDetail)
const foldsHandled = new WeakSet<SearchMark>();

// The Markdown renderer is a script of its own, so it is not in the first one. Its import starts as soon as this module loads, while
// the vault is still being read, so it is there by the time a note opens; if it is not, the text (inside the fade-in below) appears
// the moment it arrives.
const loadMarkdownBody = () => import("./MarkdownBody");
const MarkdownBody = lazy(loadMarkdownBody);
loadMarkdownBody().catch(console.error);

interface NoteDetailProps {
  note: Item;
  folders: Folder[];
  onEdit: () => void;
  onDelete: (id: string) => void;
  onRename: (id: string, title: string) => void;
  onMove: (id: string, folderId: string | null) => void;
  // Tick or untick the checkbox whose marker starts at `offset` in the note's text
  onToggleTask: (id: string, offset: number) => void;
  // Move the ticked items of the checklist that has an item starting at `offset` below the open ones
  onSortChecklist: (id: string, offset: number) => void;
  // Move the checklist item that starts at `from` before the item that starts at `to` (after it when `after`)
  onMoveChecklistItem: (
    id: string,
    from: number,
    to: number,
    after: boolean,
  ) => void;
  // Move a block, a section or a list item of the text before another of its kind (after it when `after`): lib/markdown/moveUnit
  onMoveUnit: (id: string, from: Unit, to: Unit, after: boolean) => void;
  // Goes up on each Ctrl+F; the find bar opens when it changes
  findSignal: number;
  // The word a search result was found by, painted in the text until the next click or key press
  searchMark: SearchMark | null;
  // False while a folder is selected, so the Del key goes to the folder instead
  deleteKeyEnabled: boolean;
  // Duplicate, reveal and move to trash: the "…" button and the end of the right-click menu
  moreEntries: MenuEntry[];
}

function NoteDetail({
  note,
  folders,
  onEdit,
  onDelete,
  onRename,
  onMove,
  onToggleTask,
  onSortChecklist,
  onMoveChecklistItem,
  onMoveUnit,
  findSignal,
  searchMark,
  deleteKeyEnabled,
  moreEntries,
}: NoteDetailProps) {
  perfRender("NoteDetail");
  const markdownRef = useRef<HTMLDivElement>(null);
  const bodyRef = useRef<HTMLDivElement>(null);
  // The rendered note text only (not the word count under it), for find
  const textRef = useRef<HTMLDivElement>(null);
  const find = useFindState(findSignal);
  const finder = useDomFind(textRef, find.open ? find.query : "", note.body);
  useSearchMark(textRef, searchMark, !find.open);
  const { open } = useContextMenu();
  const { copy } = useClipboard();

  const noteId = note.id;

  // Edit opens the editor where this view is scrolled to (see lib/ui/readingPosition)
  useEffect(
    () => provideReadingPosition(noteId, () => bodyRef.current),
    [noteId],
  );

  // A note that a search result opened, or that the find bar is used in, shows every section open until another note is shown:
  // a match is never hidden in a fold, and the folds do not close under the reader
  const shown = useRef({ id: noteId, all: false });
  if (shown.current.id !== noteId) shown.current = { id: noteId, all: false };
  if (find.open || (searchMark && !foldsHandled.has(searchMark)))
    shown.current.all = true;
  useEffect(() => {
    if (searchMark) foldsHandled.add(searchMark);
  }, [searchMark]);

  // A checklist item is dragged by its grip, and lands next to another item of the note, in its own checklist or another (the rows
  // carry data-sort-*)
  // The other pieces of the text (a block, a section, a list item) are dragged by the grip in the margin (UnitGrip). The page says where each
  // is (data-sort-*), so a drop is only done on the text the drag began on: if it changed meanwhile, what the ids point at may be gone
  const bodyNow = useLatest(note.body);
  const heldBody = useRef("");
  const unitAt = (el: Element | null): Unit | null => {
    const d = (el as HTMLElement | null)?.dataset;
    if (!d?.sortKind || !d.sortId || !d.sortEnd) return null;
    const num = (s?: string) => (s === undefined ? undefined : Number(s));
    return {
      kind: d.sortKind as UnitKind,
      start: Number(d.sortId.slice(1)),
      end: Number(d.sortEnd),
      gapAfter: num(d.sortGapAfter),
      gapBefore: num(d.sortGapBefore),
    };
  };
  const moveUnitIfSame = (
    then: string,
    from: Element | null,
    to: Element | null,
    after: boolean,
  ) => {
    const a = unitAt(from);
    const b = unitAt(to);
    if (a && b && bodyNow.current === then) onMoveUnit(noteId, a, b, after);
  };
  const { drag, startDrag } = useDragToFolder((source, _target, near) => {
    if (!near) return;
    if (source.kind === "checkItem")
      onMoveChecklistItem(
        noteId,
        Number(source.id),
        Number(near.id),
        near.after,
      );
    else if (
      source.kind === "block" ||
      source.kind === "section" ||
      source.kind === "listItem"
    ) {
      const byId = (id: string) =>
        markdownRef.current?.querySelector(`[data-sort-id="${id}"]`) ?? null;
      moveUnitIfSame(
        heldBody.current,
        byId(source.id),
        byId(near.id),
        near.after,
      );
    }
  });
  const grabUnit = useCallback(
    (e: React.PointerEvent, el: HTMLElement) => {
      heldBody.current = bodyNow.current;
      // The words of a section are its heading's
      const words =
        (el.dataset.sortKind === "section" ? el.firstElementChild : el) ?? el;
      startDrag(e, {
        kind: el.dataset.sortKind as DragKind,
        id: el.dataset.sortId ?? "",
        label:
          (words.textContent ?? "").replace(/\s+/g, " ").trim().slice(0, 40) ||
          "Block",
        parent: el.dataset.sortParent,
      });
    },
    [startDrag, bodyNow],
  );
  const dragItem = useCallback<NonNullable<TaskActions["drag"]>>(
    (e, item) =>
      startDrag(e, {
        kind: "checkItem",
        id: String(item.offset),
        label: item.label,
        parent: String(item.run),
      }),
    [startDrag],
  );

  // What a right-click offers wherever it lands in the note
  const noteEntries: MenuEntry[] = [
    {
      label: "Copy note",
      icon: <ClipboardIcon size={14} />,
      onSelect: () => copy(note.body),
    },
    {
      label: "Edit",
      icon: <EditIcon size={14} />,
      keys: "Ctrl+E",
      onSelect: onEdit,
    },
    "separator",
    ...moreEntries,
  ];

  // Over the text: the selection, a link or a code block under the cursor come first
  const handleBodyMenu = (e: React.MouseEvent) => {
    const target = e.target instanceof Element ? e.target : null;
    const selection = window.getSelection()?.toString() ?? "";
    const href = target?.closest("a[href]")?.getAttribute("href") ?? "";
    const code = target
      ?.closest(".code-block pre")
      ?.textContent?.replace(/\n$/, "");
    // On an item of a checklist: its list can be put in order (the page tells where the item starts in the text)
    const offset = target
      ?.closest("li.task-list-item")
      ?.getAttribute("data-offset");
    const itemAt = offset ? Number(offset) : Number.NaN;
    const sortable = itemAt >= 0 && doneLast(note.body, itemAt) !== null;
    // The step up or down: what dragging by the grip does, for a finger (the grip is not drawn on a touch screen)
    const above = neighbourTaskItem(note.body, itemAt, -1);
    const below = neighbourTaskItem(note.body, itemAt, 1);
    // A piece of the text that is not a checklist item: a step up or down among those of its kind (a section among its parent's, a list item
    // among its list's, a block among all the blocks)
    const piece = Number.isNaN(itemAt)
      ? (target?.closest("[data-sort-kind]") as HTMLElement | null)
      : null;
    const peers = piece
      ? [
          ...(markdownRef.current?.querySelectorAll<HTMLElement>(
            `[data-sort-kind="${piece.dataset.sortKind}"]`,
          ) ?? []),
        ].filter(
          (el) =>
            piece.dataset.sortKind === "block" ||
            el.dataset.sortParent === piece.dataset.sortParent,
        )
      : [];
    const at = piece ? peers.indexOf(piece) : -1;
    const before = peers[at - 1] ?? null;
    const afterIt = peers[at + 1] ?? null;
    const then = note.body;
    const here: MenuEntry[] = [
      ...(selection
        ? [{ label: "Copy", keys: "Ctrl+C", onSelect: () => copy(selection) }]
        : []),
      ...(href
        ? [
            {
              label: "Open link",
              icon: <ExternalLinkIcon size={14} />,
              onSelect: () => openLink(href),
            },
            { label: "Copy link", onSelect: () => copy(href) },
          ]
        : []),
      ...(above !== null || below !== null
        ? [
            {
              label: "Move up",
              icon: <ChevronUpIcon size={14} />,
              disabled: above === null,
              onSelect: () => {
                if (above !== null)
                  onMoveChecklistItem(note.id, itemAt, above, false);
              },
            },
            {
              label: "Move down",
              icon: <ChevronDownIcon size={14} />,
              disabled: below === null,
              onSelect: () => {
                if (below !== null)
                  onMoveChecklistItem(note.id, itemAt, below, true);
              },
            },
          ]
        : []),
      ...(piece && (before || afterIt)
        ? [
            {
              label: "Move up",
              icon: <ChevronUpIcon size={14} />,
              disabled: !before,
              onSelect: () => moveUnitIfSame(then, piece, before, false),
            },
            {
              label: "Move down",
              icon: <ChevronDownIcon size={14} />,
              disabled: !afterIt,
              onSelect: () => moveUnitIfSame(then, piece, afterIt, true),
            },
          ]
        : []),
      ...(sortable
        ? [
            {
              label: "Move done items to the bottom",
              icon: <ListChecksIcon size={14} />,
              onSelect: () => onSortChecklist(note.id, itemAt),
            },
          ]
        : []),
      ...(code
        ? [
            {
              label: "Copy code",
              icon: <ClipboardCopyIcon size={14} />,
              onSelect: () => copy(code),
            },
          ]
        : []),
    ];
    open(e, here.length ? [...here, "separator", ...noteEntries] : noteEntries);
  };

  // Ctrl+C with nothing selected copies the code when the note has exactly one code block.
  // Clicking the block's own copy button keeps the "copied" feedback in one place.
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (!(e.ctrlKey || e.metaKey) || e.shiftKey || e.altKey) return;
      if (e.key !== "c") return;
      if (
        e.target instanceof HTMLInputElement ||
        e.target instanceof HTMLTextAreaElement
      )
        return;
      if (window.getSelection()?.toString()) return;
      const buttons =
        markdownRef.current?.querySelectorAll<HTMLButtonElement>(
          ".code-block__copy",
        );
      if (buttons?.length !== 1) return;
      e.preventDefault();
      buttons[0].click();
    };
    document.addEventListener("keydown", onKeyDown);
    return () => document.removeEventListener("keydown", onKeyDown);
  }, []);

  return (
    // biome-ignore lint/a11y/noStaticElementInteractions: right-click is a mouse shortcut; every entry has a button or shortcut elsewhere
    <div className="note-detail" onContextMenu={(e) => open(e, noteEntries)}>
      <ItemHeader
        menuEntries={noteEntries}
        title={note.title}
        onTitleChange={(title) => onRename(note.id, title)}
        folders={folders}
        folderId={note.folderId}
        onFolderChange={(folderId) => onMove(note.id, folderId)}
        color={noteColor(note)}
        actions={
          <ItemActions
            itemId={note.id}
            body={note.body}
            onEdit={onEdit}
            onDelete={onDelete}
            deleteKeyEnabled={deleteKeyEnabled}
            moreEntries={moreEntries}
          />
        }
      />

      {find.open && (
        <FindBar
          query={find.query}
          onQueryChange={find.setQuery}
          finder={finder}
          onClose={() => find.setOpen(false)}
          focusKey={findSignal}
        />
      )}

      {/* biome-ignore lint/a11y/noStaticElementInteractions: mouse-only shortcut, keyboard users have Ctrl+E and the Edit button. Double-click on empty space (not on text, so word-select still works) starts editing */}
      <div
        className="note-detail__body"
        ref={bodyRef}
        data-scrollbar
        onContextMenu={handleBodyMenu}
        onDoubleClick={(e) => {
          if (e.target === e.currentTarget) onEdit();
        }}
      >
        {/* Keyed on the note so that going from one note to another fades the text in (see _motion.scss) */}
        <div className="note-detail__markdown" key={noteId} ref={markdownRef}>
          <div ref={textRef}>
            <Suspense fallback={null}>
              <MarkdownBody
                noteId={noteId}
                body={note.body}
                onToggleTask={onToggleTask}
                onDragItem={dragItem}
                unfoldAll={shown.current.all}
              />
            </Suspense>
          </div>
          {/* Inside the column, so its edges are as tall as the text and scroll with it */}
          <ColumnResizer />
          <UnitGrip container={markdownRef} drag={drag} onGrab={grabUnit} />
        </div>
      </div>

      <div className="note-detail__footer">
        <WordCount body={note.body} updatedAt={note.updatedAt} />
      </div>
      <DragGhost drag={drag} />
    </div>
  );
}

export default memo(NoteDetail);
