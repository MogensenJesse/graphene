// src/lib/sync/activity.ts
import type { ActivityEntry } from "./neonApi";

/**
 * The activity feed of a share, folded: a note that is saved often is in the server's list often, so the run of one person doing one
 * thing to one note (newest first, as the server gives them) is one line.
 */
export function foldActivity(entries: ActivityEntry[]): ActivityEntry[] {
  const out: ActivityEntry[] = [];
  for (const e of entries) {
    const last = out[out.length - 1];
    if (last && last.id === e.id && last.by === e.by && last.event === e.event)
      continue;
    out.push(e);
  }
  return out;
}
