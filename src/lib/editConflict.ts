// An outside edit against a dirty editor (pure, tested; the pieces are in useVaultRefresh, NoteEditor and App).
// The editor autosaves, so without this the next autosave silently wins over a change another program (the MCP server, a sync
// tool, another editor) made to the open note. While the editor holds typing that is not saved and the file on disk is not what
// Graphene last saved or read, the editor holds its autosave and asks: Keep mine (its text is saved over the file) or Load theirs
// (the editor reopens on the file's text and the typing is discarded). Leaving the note, the vault or the window with the
// question open never loses either one: the editor's text is saved as a copy note, and the file stays as the note.
// The question comes last: first the typing and their version are merged (mergeEdit, the same three-way merge sync uses), and it
// is only asked when they changed the same words, or the title or folder in different ways.
import type { Item } from "../types";
import { mergeText } from "./sync/merge";
import { sameItem } from "./vault/mergeScan";

/**
 * The version on disk of the open note when it was changed outside while the editor has typing that is not saved, else null.
 * `mine` is the note in memory: what Graphene last saved or read (the editor copies it when it opens, and every autosave updates
 * it), so a file that differs from it was written by someone else. A rescan that overlaps one of our own writes is thrown away
 * before this, so our own save is never taken for theirs. Nothing is asked when the note's last write failed (`unsaved`: memory
 * is ahead of the disk and the retry is the answer), when the file is gone (the next save makes it again), or when the
 * editor is not dirty (then the editor just reopens on the file's text).
 */
export function outsideChange(open: {
  mine: Item | undefined;
  disk: Item | undefined;
  dirty: boolean;
  unsaved: boolean;
}): Item | null {
  const { mine, disk, dirty, unsaved } = open;
  if (!dirty || unsaved || !mine || !disk) return null;
  if (mine.unloaded || disk.unloaded) return null;
  return sameItem(mine, disk) ? null : disk;
}

/**
 * What the editor does when it is told to flush (the note, the vault or the window is being left, or the editor is asked to save):
 *   save    typing that is not saved, no question open
 *   copy    a question is open and there is typing: save it as a copy note and reopen on the file's version
 *   reload  a question is open but the typing is gone again: just reopen on the file's version
 *   none    nothing to do
 * It never writes over the file while a question is open.
 */
type LeaveAction = "save" | "copy" | "reload" | "none";

export function leaveAction(conflict: boolean, dirty: boolean): LeaveAction {
  if (conflict) return dirty ? "copy" : "reload";
  return dirty ? "save" : "none";
}

/** The title of the copy that keeps the editor's text next to the note. */
export const conflictCopyTitle = (title: string): string =>
  `${title.trim() || "Untitled"} (conflict copy)`;

/** What the editor holds of the note. */
export interface Edit {
  title: string;
  body: string;
  folderId: string | null;
}

// One field against the value it started from: the side that changed it wins, null when both changed it differently
const three = <T>(base: T, local: T, remote: T): [T] | null =>
  local === remote || remote === base
    ? [local]
    : local === base
      ? [remote]
      : null;

/**
 * The editor's typing merged with their version, both taken against `mine` (the note as Graphene last saved or read it): the
 * text by line and by word, the title and the folder by field. Null when both sides changed the same words, or the title or the
 * folder to different values: only then is the person asked. The text is in the textarea's form (lines end in "\n").
 */
export function mergeEdit(mine: Item, edit: Edit, theirs: Item): Edit | null {
  const lf = (s: string) => s.replace(/\r\n/g, "\n");
  const body = mergeText(lf(mine.body), lf(edit.body), lf(theirs.body));
  const title = three(mine.title, edit.title, theirs.title);
  const folderId = three(mine.folderId, edit.folderId, theirs.folderId);
  if (body === null || !title || !folderId) return null;
  return { title: title[0], body, folderId: folderId[0] };
}

/**
 * Where the caret at `at` in `from` goes in `to`, a text that is `from` with other people's edits in it: the place where the
 * text around the caret (40, then 16, then 6 letters each way) is now, the one nearest to where it was when it is there more than
 * once. ponytail: an edit right at the caret that changes all of that text puts the caret at the same offset instead.
 */
export function mapCaret(from: string, to: string, at: number): number {
  for (const n of [40, 16, 6]) {
    const head = from.slice(Math.max(0, at - n), at);
    const key = head + from.slice(at, at + n);
    if (!key) break;
    let best = -1;
    let tries = 0;
    for (
      let i = to.indexOf(key);
      i !== -1 && tries < 50;
      i = to.indexOf(key, i + 1), tries++
    )
      if (
        best === -1 ||
        Math.abs(i + head.length - at) < Math.abs(best + head.length - at)
      )
        best = i;
    if (best !== -1) return best + head.length;
  }
  return Math.min(at, to.length);
}
