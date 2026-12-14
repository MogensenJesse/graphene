import { type Dispatch, type SetStateAction, useState } from "react";
import { conflictCopyTitle } from "../lib/editConflict";
import { sameItem } from "../lib/vault/mergeScan";
import type { Item } from "../types";
import type { AddItemFields } from "./useItems";
import { useStable } from "./useLatest";

/**
 * The open note was changed on disk while the editor holds typing that is not saved: their version of it, until the person
 * chooses (lib/editConflict). The editor holds its autosave meanwhile and shows the bar. Every way out takes their version as the
 * note, so later saves are made against the file that is there, and the editor's text is never lost: Keep mine saves it over the
 * file, Load theirs or leaving with the question open (the editor's flush) puts it in a copy note first, where there is typing.
 */
export function useEditConflict(
  setItems: Dispatch<SetStateAction<Item[]>>,
  addItem: (fields: AddItemFields) => string,
  reopenEditor: () => void,
) {
  const [conflict, setConflict] = useState<Item | null>(null);
  const handleConflict = useStable((theirs: Item | null) =>
    setConflict((prev) =>
      prev && theirs && prev.id === theirs.id && sameItem(prev, theirs)
        ? prev
        : theirs,
    ),
  );
  const adoptTheirs = () => {
    const theirs = conflict;
    if (!theirs) return null;
    setConflict(null);
    setItems((prev) => prev.map((i) => (i.id === theirs.id ? theirs : i)));
    return theirs;
  };
  const handleKeepMine = useStable(() => {
    adoptTheirs();
  });
  const handleTakeTheirs = useStable((copy: AddItemFields | null) => {
    if (!adoptTheirs()) return;
    // The copy goes through the normal save path, a note of its own beside the file's version; the editor reopens on that version
    if (copy) addItem({ ...copy, title: conflictCopyTitle(copy.title) });
    reopenEditor();
  });
  return { conflict, handleConflict, handleKeepMine, handleTakeTheirs };
}
