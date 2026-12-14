import { compareFoldersManual, compareItemsManual } from "../../lib/order";
import { readPref } from "../../lib/prefs";
import { compareNames } from "../../lib/utils";
import type { Folder, Item } from "../../types";

// How the sidebar lists notes and sibling folders. "manual" follows the ranks set by dragging
// (a folder or note without one comes last, by name); folders have no date, so they go by name otherwise.
export type SortBy = "manual" | "name" | "edited";

export const SORT_ORDER: SortBy[] = ["manual", "name", "edited"];
export const SORT_LABEL: Record<SortBy, string> = {
  manual: "Manual",
  name: "Name",
  edited: "Recent",
};
export const SORT_KEY = "graphene.sort";

export const COMPARE: Record<SortBy, (a: Item, b: Item) => number> = {
  manual: compareItemsManual,
  name: (a, b) => compareNames(a.title, b.title),
  edited: (a, b) => b.updatedAt.localeCompare(a.updatedAt),
};

const byFolderName = (a: Folder, b: Folder) => compareNames(a.name, b.name);
export const FOLDER_COMPARE: Record<SortBy, (a: Folder, b: Folder) => number> =
  {
    manual: compareFoldersManual,
    name: byFolderName,
    edited: byFolderName,
  };

export function readSort(): SortBy {
  const stored = readPref(SORT_KEY);
  return SORT_ORDER.find((s) => s === stored) ?? "manual";
}
