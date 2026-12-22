import { withColor } from "../lib/fileFormat";
import {
  doneLast,
  moveTaskItem,
  toggleTaskAt,
} from "../lib/markdown/markdownFormat";
import { moveUnit, type Unit } from "../lib/markdown/moveUnit";
import { reportError } from "../lib/reportError";
import type { ColorKey } from "../lib/tasks/taskStore";
import type { Item } from "../types";
import type { useItems } from "./useItems";
import { useStable } from "./useLatest";

type Items = ReturnType<typeof useItems>;

/**
 * What a note's menus, header and checklists do to a note: each is a change of the note's own fields, made through `updateItem`
 * (so it is saved and synced like any edit). Every one reads the note by id from `itemsRef`, so it works on the text as it is now,
 * and is stable (see `useStable`): the memoised sidebar and note views take them as props.
 */
export function useNoteActions({
  itemsRef,
  updateItem,
  addItem,
  loadBodies,
  askMoveItem,
  handleSelect,
}: Pick<Items, "itemsRef" | "updateItem" | "addItem" | "loadBodies"> & {
  /** Asks first when the note moves into or out of a share (useShareUi) */
  askMoveItem: (id: string, folderId: string | null, go: () => void) => void;
  /** Opens a note in its reading view (the copy of a duplicate) */
  handleSelect: (id: string) => void;
}) {
  // Notes put in a new order: each rank is saved with the note (no new "edited" date); the dragged one
  // may also have landed in another folder
  const handleReorderItems = useStable(
    (ranks: Record<string, number>, movedId: string, folderId: string | null) =>
      askMoveItem(movedId, folderId, () => {
        for (const [id, order] of Object.entries(ranks))
          updateItem(
            id,
            id === movedId ? { folderId, order } : { order },
            false,
          );
      }),
  );

  const handleRename = useStable((id: string, title: string) => {
    updateItem(id, { title });
  });

  // Ticks the checkbox whose marker starts at `offset` in the note. The offset comes from the page that
  // was drawn, so it is re-checked against the current text: a stale one changes nothing.
  const handleToggleTask = useStable((id: string, offset: number) => {
    const item = itemsRef.current.find((i) => i.id === id);
    const body = item && toggleTaskAt(item.body, offset);
    if (body) updateItem(id, { body });
  });

  // Puts the checklist that has an item at `offset` in order (ticked items last); the offset is checked against the current text like a tick's
  const handleSortChecklist = useStable((id: string, offset: number) => {
    const item = itemsRef.current.find((i) => i.id === id);
    const body = item && doneLast(item.body, offset);
    if (body) updateItem(id, { body });
  });

  // A checklist item dragged to a new place among its checklist's items: the offsets are checked against the current text, like a tick's
  const handleMoveChecklistItem = useStable(
    (id: string, from: number, to: number, after: boolean) => {
      const item = itemsRef.current.find((i) => i.id === id);
      const body = item && moveTaskItem(item.body, from, to, after);
      if (body) updateItem(id, { body });
    },
  );

  // A block, a section or a list item of the text moved before or after another of its kind (lib/markdown/moveUnit)
  const handleMoveUnit = useStable(
    (id: string, from: Unit, to: Unit, after: boolean) => {
      const item = itemsRef.current.find((i) => i.id === id);
      const body = item && moveUnit(item.body, from, to, after);
      if (body) updateItem(id, { body });
    },
  );

  // A note's colour is a line in its frontmatter (lib/fileFormat `noteColor`): changing it is an edit like any other, so it syncs
  const handleColorItem = useStable((id: string, color: ColorKey | null) => {
    const source = itemsRef.current.find((i) => i.id === id);
    if (source) updateItem(id, { extra: withColor(source.extra, color) });
  });

  const handleDuplicate = useStable((id: string) => {
    const copyOf = (source: Item) =>
      handleSelect(
        addItem({
          title: `${source.title} copy`,
          body: source.body,
          folderId: source.folderId,
        }),
      );
    const source = itemsRef.current.find((i) => i.id === id);
    if (!source) return;
    if (!source.unloaded) return copyOf(source);
    // Its text has not been read yet: a copy made now would be empty
    loadBodies([id]).then(
      () => {
        const read = itemsRef.current.find((i) => i.id === id);
        if (read && !read.unloaded) copyOf(read);
      },
      (err) => reportError(`Could not duplicate "${source.title}"`, err),
    );
  });

  return {
    handleReorderItems,
    handleRename,
    handleToggleTask,
    handleSortChecklist,
    handleMoveChecklistItem,
    handleMoveUnit,
    handleColorItem,
    handleDuplicate,
  };
}
