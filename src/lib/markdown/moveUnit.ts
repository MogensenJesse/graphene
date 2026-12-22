// Moving a piece of a note's text, as the reading view drags it: a block (a paragraph, a code block, a table, a quote, a list), a
// section (a heading and what is under it) or an item of a list. The rendered note says where each piece is (lib/markdown/
// rehypeMoveUnits): its span in the text, and how many blank lines it has to its next sibling and its previous one, so that the blank
// lines between pieces stay as they were (blocks that touched get one, or they would become one paragraph). Checklist items have their own move (markdownFormat `moveTaskItem`).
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
const isBlank = (line: string) => line.trim() === "";

const HEADING = /^ {0,3}#{1,6}([ \t]|\r?\n?$)/;

/** One text under another; with no blank line between them two blocks would be read as one, unless one of them is a heading's line */
function join(above: string[], below: string[], eol: string): string[] {
  const last = above[above.length - 1];
  const first = below[0];
  const touch =
    last !== undefined &&
    first !== undefined &&
    ![last, first].some((l) => isBlank(l) || HEADING.test(l));
  return [...above, ...(touch ? [eol] : []), ...below];
}

/** What a list item starts with: its indent, and its bullet or number */
const MARKER = /^([ \t]*)([-*+]|\d{1,9}[.)])(?=[ \t]|\r?\n?$)/;
const markerOf = (line: string) => MARKER.exec(line)?.[2] ?? "";

/** Gives the item that is the lines `i` to `end` another marker; when that is wider or narrower, what is under it moves along */
function setMarker(lines: string[], i: number, end: number, marker: string) {
  const [all, indent, old] = MARKER.exec(lines[i]) ?? [];
  if (all === undefined || old === marker) return;
  lines[i] = indent + marker + lines[i].slice(all.length);
  const wider = marker.length - old.length;
  for (let k = i + 1; k < end; k++) {
    if (isBlank(lines[k]) || indentOf(lines[k]).length <= indent.length)
      continue;
    lines[k] =
      wider > 0
        ? " ".repeat(wider) + lines[k]
        : lines[k].replace(new RegExp(`^ {0,${-wider}}`), "");
  }
}

/** Where the items start of the numbered list that has one at line `at`, and where the list ends; no items when it is not numbered */
function numbered(
  lines: string[],
  at: number,
): { items: number[]; end: number } {
  const indent = indentOf(lines[at]).length;
  const sign = markerOf(lines[at]).slice(-1);
  if (!/[.)]/.test(sign)) return { items: [], end: at };
  const inside = (l: string) => isBlank(l) || indentOf(l).length > indent;
  const sibling = (l: string) =>
    indentOf(l).length === indent && markerOf(l).slice(-1) === sign;
  const items = [at];
  for (let i = at - 1; i >= 0; i--)
    if (sibling(lines[i])) items.unshift(i);
    else if (!inside(lines[i])) break;
  let end = at + 1;
  for (; end < lines.length; end++)
    if (sibling(lines[end])) items.push(end);
    else if (!inside(lines[end])) break;
  return { items, end };
}

/** The first number of a numbered list, and what each next one adds (0 when a person numbers every item "1.") */
function numbering(lines: string[], items: number[]) {
  const [first, second] = items.map((i) =>
    Number.parseInt(markerOf(lines[i]), 10),
  );
  return { first, step: second === first ? 0 : 1 };
}

/** Numbers the list that has an item at line `at` again, as `like` says */
function renumber(
  lines: string[],
  at: number,
  like: ReturnType<typeof numbering>,
) {
  const { items, end } = numbered(lines, at);
  items.forEach((i, k) => {
    const sign = markerOf(lines[i]).slice(-1);
    setMarker(
      lines,
      i,
      items[k + 1] ?? end,
      `${like.first + k * like.step}${sign}`,
    );
  });
}

/**
 * The text with the lines of `from` moved before the lines of `to` (after them when `after`): the whole new text, or null when
 * the two are not the same kind, are not in the text, `to` is inside `from`, or the piece would stay where it is. The blank lines
 * that separated it from its siblings go with it, and the new place gets the ones that separate its new neighbours (blocks at least
 * one, here and where it left); an item takes the indent and the bullet of the one it lands next to, its sub-items come along, and a
 * numbered list is numbered again from the number it started with. Every line keeps its own ending.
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
  const up = at <= f0;
  const was = indentOf(lines[f0]);
  const now = indentOf(lines[t0]);
  // It is there already (an item that takes another indent there still changes)
  if (
    (from.kind !== "listItem" || was === now) &&
    (up ? lines.slice(at, f0) : lines.slice(f1 + 1, at)).every(isBlank)
  )
    return null;
  const gap =
    (after ? (to.gapAfter ?? to.gapBefore) : (to.gapBefore ?? to.gapAfter)) ??
    (to.kind === "listItem" ? 0 : 1);

  const moved = lines
    .slice(f0, f1 + 1)
    .map((l) =>
      from.kind !== "listItem" || was === now || l.trim() === ""
        ? l
        : now + (l.startsWith(was) ? l.slice(was.length) : l.trimStart()),
    );
  const blanks = Array.from({ length: gap }, () => eol);
  if (from.kind === "listItem")
    setMarker(moved, 0, moved.length, markerOf(lines[t0]));
  const landing = after ? [...blanks, ...moved] : [...moved, ...blanks];

  let out: string[];
  if (from.kind === "listItem") {
    out = lines.filter((_, i) => i < r0 || i > r1);
    const put = up ? Math.min(at, r0) : Math.max(at - (r1 - r0 + 1), r0);
    out.splice(put, 0, ...landing);
    // The list it is in now, and the one it left when that is another
    const its = numbered(lines, t0).items;
    if (its.length > 0)
      renumber(out, put + (after ? gap : 0), numbering(lines, its));
    const left = numbered(lines, f0).items;
    const stays = left.find((i) => i !== f0);
    if (stays !== undefined && !its.includes(f0)) {
      const i = stays > r1 ? stays - (r1 - r0 + 1) : stays;
      renumber(out, i < put ? i : i + landing.length, numbering(lines, left));
    }
  } else {
    const above = lines.slice(0, up ? at : r0);
    const between = up ? lines.slice(at, r0) : lines.slice(r1 + 1, at);
    const below = lines.slice(up ? r1 + 1 : at);
    out = up
      ? join(join(above, landing, eol), join(between, below, eol), eol)
      : join(join(join(above, between, eol), landing, eol), below, eol);
  }
  let result = out.join("");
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
