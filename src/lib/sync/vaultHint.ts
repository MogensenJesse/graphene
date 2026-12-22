import { formatDate } from "../utils";
import type { ActivityEntry } from "./neonApi";

/** What tells a vault of the account from another with the same name: its newest change, or that it is empty. */
export function vaultHint([newest]: Pick<
  ActivityEntry,
  "title" | "at"
>[]): string {
  if (!newest) return "Empty";
  return `Last change ${formatDate(newest.at)}: “${newest.title?.trim() || "Untitled"}”`;
}
