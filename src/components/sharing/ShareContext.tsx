// src/components/sharing/ShareContext.tsx
// What the sidebar and the Tasks pane need of sharing, without passing it through every row: which folders and lists are shares (for the
// mark), and how to open the Share dialog for one. Without a provider (the tests of a single row) nothing is shared and Share… does nothing.
import { createContext, useContext } from "react";
import type { ShareInfo } from "../../lib/sync/service";

/** What the Share dialog is opened for: a folder (its path in the vault) or a task list (its id), and its name. */
export interface ShareTarget {
  kind: "folder" | "list";
  id: string;
  name: string;
}

interface ShareMarks {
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

/** The share a folder belongs to: its own, or the one of a folder above it. */
export const shareAround = (
  shares: readonly ShareInfo[],
  folderId: string,
): ShareInfo | undefined =>
  shares.find(
    (s) =>
      s.kind === "folder" &&
      (s.at === folderId || folderId.startsWith(`${s.at}/`)),
  );
