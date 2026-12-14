// What the sidebar and the Tasks pane need of sharing, without passing it through every row: which folders and lists are shares (for the
// mark), and how to open the Share dialog for one. Without a provider (the tests of a single row) nothing is shared and Share… does nothing.
import { createContext, useContext } from "react";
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

/** The shared folders a note moves out of and into (null: none), when that changes who can see it. */
export interface ShareChange {
  leaves: ShareInfo | null;
  enters: ShareInfo | null;
}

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
  const leaves = shareOfPlace(shares, fromFolder) ?? null;
  const enters = shareOfPlace(shares, toFolder) ?? null;
  return leaves?.scope === enters?.scope ? null : { leaves, enters };
}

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
