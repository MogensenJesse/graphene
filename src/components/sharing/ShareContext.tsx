// What the sidebar and the Tasks pane need of sharing, without passing it through every row: which folders and lists are shares (for the
// mark), and how to open the Share dialog for one. Without a provider (the tests of a single row) nothing is shared and Share… does nothing.
import { createContext, useContext } from "react";
import { dirOf } from "../../lib/paths";
import type { ShareInfo } from "../../lib/sync/shareService";

/** What the Share dialog is opened for: a folder (its path in the vault), a task list or a note (its id), and its name. */
export interface ShareTarget {
  kind: "folder" | "list" | "note";
  id: string;
  name: string;
}

export interface ShareMarks {
  shares: readonly ShareInfo[];
  open: (target: ShareTarget) => void;
}

const NONE: ShareMarks = { shares: [], open: () => {} };

const Context = createContext<ShareMarks>(NONE);
export const ShareProvider = Context.Provider;
export const useShareMarks = () => useContext(Context);

/** The share that is this folder (`kind` "folder", the path) or this list (`kind` "list", the id), if any. */
export const shareOf = (
  shares: readonly ShareInfo[],
  kind: ShareTarget["kind"],
  id: string,
): ShareInfo | undefined => shares.find((s) => s.kind === kind && s.at === id);

/** The shared folder this folder is, or is inside (null: not in one). */
export const shareOfPlace = (
  shares: readonly ShareInfo[],
  folderId: string | null,
): ShareInfo | undefined =>
  folderId === null
    ? undefined
    : shares.find(
        (s) =>
          s.kind === "folder" &&
          (s.at === folderId || folderId.startsWith(`${s.at}/`)),
      );

/** The shares a note, folder or task moves out of and into (null: none), when that changes who can see it. */
export interface ShareChange {
  leaves: ShareInfo | null;
  enters: ShareInfo | null;
}

const changeOf = (
  leaves: ShareInfo | undefined,
  enters: ShareInfo | undefined,
): ShareChange | null =>
  leaves?.scope === enters?.scope
    ? null
    : { leaves: leaves ?? null, enters: enters ?? null };

/**
 * What moving a note from one folder to another does to who sees it: null when nobody's view changes (neither folder is shared, or both
 * are in the same share, or the note is a share of its own, which keeps it wherever it sits).
 */
export function shareChange(
  shares: readonly ShareInfo[],
  noteId: string,
  fromFolder: string | null,
  toFolder: string | null,
): ShareChange | null {
  if (shareOf(shares, "note", noteId)) return null;
  return changeOf(
    shareOfPlace(shares, fromFolder),
    shareOfPlace(shares, toFolder),
  );
}

/**
 * The same for a folder that goes under another parent. "nested": it is a share or holds one, and a share cannot be inside another. Moved
 * anywhere else such a folder keeps its share.
 */
export function folderShareChange(
  shares: readonly ShareInfo[],
  folderId: string,
  toParent: string | null,
): ShareChange | "nested" | null {
  const enters = shareOfPlace(shares, toParent);
  if (holdsShare(shares, folderId)) return enters ? "nested" : null;
  return changeOf(shareOfPlace(shares, dirOf(folderId)), enters);
}

/** The same for a task that goes to another list. */
export const taskShareChange = (
  shares: readonly ShareInfo[],
  fromList: string,
  toList: string,
): ShareChange | null =>
  changeOf(shareOf(shares, "list", fromList), shareOf(shares, "list", toList));

/** Whether the folder is a shared folder or has one inside it: deleting it would take notes out of that share, for everyone in it. */
export const holdsShare = (
  shares: readonly ShareInfo[],
  folderId: string,
): boolean =>
  shares.some(
    (s) =>
      s.kind === "folder" &&
      (s.at === folderId || s.at.startsWith(`${folderId}/`)),
  );
