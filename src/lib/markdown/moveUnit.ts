// Moving a piece of a note's text, as the reading view drags it: a block (a paragraph, a code block, a table, a quote, a list), a
// section (a heading and what is under it) or an item of a list. The rendered note says where each piece is (lib/markdown/
// rehypeMoveUnits): its span in the text, and how many blank lines it has to its next sibling and its previous one, so that the blank
// lines between pieces stay as they were. Checklist items have their own move (markdownFormat `moveTaskItem`).
import { lineAt, splitLines } from "./markdownFormat";

export type UnitKind = "block" | "section" | "listItem";

export interface Unit {
  kind: UnitKind;
  /** Offset of its first character, and of the one after its last */
  start: number;
  end: number;
  /** Blank lines between it and the next sibling, and the previous one (undefined: it has none) */
  gapAfter?: number;
  gapBefore?: number;
}

/** The leading blanks of a line */
const indentOf = (line: string) => /^[ \t]*/.exec(line)?.[0] ?? "";

/**
 * The text with the lines of `from` moved before the lines of `to` (after them when `after`): the whole new text, or null when
 * the two are not the same kind, are not in the text, `to` is inside `from`, or the piece would stay where it is. The blank lines
 * that separated it from its siblings go with it, and the new place gets the ones that separate its new neighbours; an item takes
 * the indent of the one it lands next to, and its sub-items come along. Every line keeps its own ending.
 */
export function moveUnit(
  value: string,
  from: Unit,
  to: Unit,
  after: boolean,
): string | null {
  const ok = (u: Unit) =>
    u.start >= 0 && u.end > u.start && u.end <= value.length;
  if (from.kind !== to.kind || !ok(from) || !ok(to)) return null;
  if (to.start >= from.start && to.end <= from.end) return null; // into itself

  // The last line may have no ending: every line gets one while the pieces trade places, and the new last one gives it up
  const eol = value.includes("\r\n") ? "\r\n" : "\n";
  const clean = value.endsWith("\n");
  const text = clean ? value : value + eol;
  const { lines, starts } = splitLines(text);
  const lineOf = (offset: number) => lineAt(starts, offset);

  const f0 = lineOf(from.start);
  const f1 = lineOf(from.end - 1);
  const t0 = lineOf(to.start);
  const t1 = lineOf(to.end - 1);

  // What leaves: the piece and the blank lines that stood between it and its next sibling (or, as the last one, its previous)
  let r0 = f0;
  let r1 = f1;
  if (from.gapAfter !== undefined) r1 += from.gapAfter;
  else if (from.gapBefore !== undefined) r0 -= from.gapBefore;

  // Where it lands, and with how many blank lines between it and its new neighbour
  const at = after ? t1 + 1 : t0;
  if (at > r0 && at <= r1) return null;
  const gap =
    (after ? (to.gapAfter ?? to.gapBefore) : (to.gapBefore ?? to.gapAfter)) ??
    (to.kind === "listItem" ? 0 : 1);

  const was = indentOf(lines[f0]);
  const now = indentOf(lines[t0]);
  const moved = lines
    .slice(f0, f1 + 1)
    .map((l) =>
      from.kind !== "listItem" || was === now || l.trim() === ""
        ? l
        : now + (l.startsWith(was) ? l.slice(was.length) : l.trimStart()),
    );
  const blanks = Array.from({ length: gap }, () => eol);
  const landing = after ? [...blanks, ...moved] : [...moved, ...blanks];

  const rest = lines.filter((_, i) => i < r0 || i > r1);
  rest.splice(at > r1 ? at - (r1 - r0 + 1) : at, 0, ...landing);
  let result = rest.join("");
  if (!clean) result = result.replace(/\r?\n$/, "");
  return result === value ? null : result;
}

/**
 * The piece one step up (-1) or down (1) among `units`, in the order they are in the text: what a step trades places with
 * (hand it to `moveUnit` as the target, after it when stepping down). Null at either end.
 */
export function neighbourUnit<T extends { start: number }>(
  units: readonly T[],
  at: number,
  step: -1 | 1,
): T | null {
  const i = units.findIndex((u) => u.start === at);
  return (i < 0 ? undefined : units[i + step]) ?? null;
}
