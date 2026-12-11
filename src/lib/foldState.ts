// Which sections of which notes are folded in the reading view: a convenience of this device, kept in the small preferences. It is not
// in the note, so folding edits nothing and syncs nothing. The key of a section is the one `rehypeSections` gives its heading.
import { readPref, writePref } from "./prefs";

const KEY = "graphene.folded";
// The notes of a long-used vault would add up: the ones folded longest ago are forgotten first
const MAX_NOTES = 300;

type Folds = Record<string, string[]>;

export function parseFolds(raw: string | null): Folds {
  try {
    const value: unknown = JSON.parse(raw ?? "{}");
    if (!value || typeof value !== "object" || Array.isArray(value)) return {};
    const out: Folds = {};
    for (const [id, keys] of Object.entries(value)) {
      const list = Array.isArray(keys)
        ? keys.filter((k): k is string => typeof k === "string")
        : [];
      if (list.length > 0) out[id] = list;
    }
    return out;
  } catch {
    return {};
  }
}

/** `all` with the folded sections of one note replaced; the note goes last, and a note with none is not kept. */
export function withFolds(
  all: Folds,
  noteId: string,
  keys: ReadonlySet<string>,
): Folds {
  const next = { ...all };
  delete next[noteId];
  if (keys.size > 0) next[noteId] = [...keys];
  const ids = Object.keys(next);
  for (const id of ids.slice(0, Math.max(0, ids.length - MAX_NOTES)))
    delete next[id];
  return next;
}

export const readFolds = (noteId: string): Set<string> =>
  new Set(parseFolds(readPref(KEY))[noteId]);

export function writeFolds(noteId: string, keys: ReadonlySet<string>): void {
  writePref(
    KEY,
    JSON.stringify(withFolds(parseFolds(readPref(KEY)), noteId, keys)),
  );
}
