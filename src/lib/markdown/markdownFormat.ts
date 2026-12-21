import { findFenceAt } from "./codeBlocks";

export type FormatType =
  | "h1"
  | "h2"
  | "h3"
  | "bold"
  | "italic"
  | "strikethrough"
  | "code"
  | "ul"
  | "ol"
  | "task"
  | "blockquote"
  | "codeblock"
  | "hr"
  | "link"
  | "indent"
  | "outdent";

/** New text plus where the selection sits in it. */
export interface TextEdit {
  value: string;
  ss: number;
  se: number;
}

const INLINE_MARKER: Partial<Record<FormatType, string>> = {
  bold: "**",
  italic: "*",
  strikethrough: "~~",
  code: "`",
};

const HEADING = /^#{1,6} /;

// has = the prefix this format adds (so a second press takes it off);
// strip = what goes before a new prefix goes on (a heading replaces any other heading level)
const LINE_FORMAT: Partial<
  Record<
    FormatType,
    { has: RegExp; prefix: (i: number) => string; strip?: RegExp }
  >
> = {
  // A task line is not a plain bullet, so its button stays off and a press turns it into one
  ul: {
    has: /^- (?!\[[ xX]\] )/,
    prefix: () => "- ",
    strip: /^- (\[[ xX]\] )?/,
  },
  ol: { has: /^\d+\. /, prefix: (i) => `${i + 1}. ` },
  task: {
    has: /^- \[[ xX]\] /,
    prefix: () => "- [ ] ",
    strip: /^- (\[[ xX]\] )?/,
  },
  blockquote: { has: /^> /, prefix: () => "> " },
  h1: { has: /^# /, prefix: () => "# ", strip: HEADING },
  h2: { has: /^## /, prefix: () => "## ", strip: HEADING },
  h3: { has: /^### /, prefix: () => "### ", strip: HEADING },
};

// One span per match on a line, markers included. Opening marker followed by a non-space and the
// closing one preceded by one, as toggleInline writes them. A single "*" never matches half of "**".
// ponytail: "***x***" (bold and italic together) reads as bold only, so italic wraps it once more
const INLINE_SPAN: Record<string, RegExp> = {
  "**": /\*\*(?=\S)(.+?)(?<=\S)\*\*/g,
  "*": /(?<!\*)\*(?=[^\s*])(.+?)(?<=[^\s*])\*(?!\*)/g,
  "~~": /~~(?=\S)(.+?)(?<=\S)~~/g,
  "`": /`[^`\n]+`/g,
};

/** The selection without the spaces at its ends ("** x **" is not bold, so spaces stay outside). */
function trimSelection(
  value: string,
  ss: number,
  se: number,
): [number, number] {
  const picked = value.slice(ss, se);
  if (!picked.trim()) return [ss, se];
  return [
    ss + picked.length - picked.trimStart().length,
    se - (picked.length - picked.trimEnd().length),
  ];
}

/**
 * The `marker` span on the selection's line that the selection sits in: in its text or on the
 * whole span, markers included (so a caret outside the markers does not count). [start, end) with
 * the markers, or null.
 */
function enclosingSpan(
  value: string,
  ss: number,
  se: number,
  marker: string,
): [number, number] | null {
  const n = marker.length;
  // An empty pair with the caret between it ("**|**"), which the regexes need text to match
  if (
    ss === se &&
    ss >= n &&
    value.slice(ss - n, ss) === marker &&
    value.slice(se, se + n) === marker &&
    !(marker === "*" && (value[ss - n - 1] === "*" || value[se + n] === "*"))
  )
    return [ss - n, se + n];

  const lineStart = ss === 0 ? 0 : value.lastIndexOf("\n", ss - 1) + 1;
  const eol = value.indexOf("\n", lineStart);
  const lineEnd = eol === -1 ? value.length : eol;
  if (se > lineEnd) return null;
  for (const m of value
    .slice(lineStart, lineEnd)
    .matchAll(INLINE_SPAN[marker])) {
    const start = lineStart + m.index;
    const end = start + m[0].length;
    const inText = ss >= start + n && se <= end - n;
    if (inText || (ss <= start && se >= end)) return [start, end];
  }
  return null;
}

function toggleInline(
  value: string,
  ss: number,
  se: number,
  marker: string,
): TextEdit {
  [ss, se] = trimSelection(value, ss, se);
  const n = marker.length;

  // Already in a span: take its markers off and keep the text selected
  const span = enclosingSpan(value, ss, se, marker);
  if (span) {
    const [start, end] = span;
    // Where a position lands once the markers are gone
    const shift = (p: number) =>
      p <= start
        ? p
        : p < start + n
          ? start
          : p <= end - n
            ? p - n
            : p < end
              ? end - 2 * n
              : p - 2 * n;
    return {
      value:
        value.slice(0, start) +
        value.slice(start + n, end - n) +
        value.slice(end),
      ss: shift(ss),
      se: shift(se),
    };
  }
  return {
    value: `${value.slice(0, ss)}${marker}${value.slice(ss, se)}${marker}${value.slice(se)}`,
    ss: ss + n,
    se: se + n,
  };
}

/** The lines a line format works on. Blank ones are left alone, unless every line is blank (an empty line is where a list starts). */
function lineRegion(value: string, ss: number, se: number) {
  const lineStart = ss === 0 ? 0 : value.lastIndexOf("\n", ss - 1) + 1;
  // A newline right at the end of the selection (triple-click) belongs to the last line, not the next
  const end = se > ss && value[se - 1] === "\n" ? se - 1 : se;
  const eol = value.indexOf("\n", end);
  const lineEnd = eol === -1 ? value.length : eol;
  const lines = value.slice(lineStart, lineEnd).split("\n");
  const skipBlank = lines.some((line) => line.trim());
  const targeted = (line: string) => !skipBlank || line.trim() !== "";
  return { lineStart, lineEnd, lines, targeted };
}

function toggleLines(
  value: string,
  ss: number,
  se: number,
  format: NonNullable<(typeof LINE_FORMAT)[FormatType]>,
): TextEdit {
  const { lineStart, lineEnd, lines, targeted } = lineRegion(value, ss, se);
  const off = lines.filter(targeted).every((line) => format.has.test(line));

  let i = 0;
  const out = lines.map((line) => {
    if (!targeted(line)) return line;
    const bare = line.replace(format.strip ?? format.has, "");
    return off ? bare : format.prefix(i++) + bare;
  });
  const region = out.join("\n");
  const next = value.slice(0, lineStart) + region + value.slice(lineEnd);

  // A caret stays on its text; a selection grows to cover its lines, so pressing again undoes it
  if (ss === se) {
    const caret = Math.max(lineStart, ss + out[0].length - lines[0].length);
    return { value: next, ss: caret, se: caret };
  }
  return { value: next, ss: lineStart, se: lineStart + region.length };
}

function wrapInFence(value: string, ss: number, se: number): TextEdit {
  if (se > ss && value[se - 1] === "\n") se--; // triple-click: no blank line before the closing fence
  const picked = value.slice(ss, se);
  // Fences must sit on lines of their own
  const before = ss > 0 && value[ss - 1] !== "\n" ? "\n" : "";
  const after = se < value.length && value[se] !== "\n" ? "\n" : "";
  const afterOpening = ss + before.length + 3;
  // Wrapped text: caret right after the opening fence so a language can be typed.
  // Empty block: caret inside it.
  const caret = picked ? afterOpening : afterOpening + 1;
  return {
    value: `${value.slice(0, ss)}${before}\`\`\`\n${picked}\n\`\`\`${after}${value.slice(se)}`,
    ss: caret,
    se: caret,
  };
}

// The start of a list item: indent, marker (a bullet, or a number with "." or ")"), the gap after it, and a task's checkbox
const LIST_ITEM = /^([ \t]*)([*+-]|\d{1,9}[.)])([ \t]+)(\[[ xX]\][ \t]*)?/;
// "* * *" and "- - -" are a horizontal rule, not a bullet
const THEMATIC_BREAK = /^[ \t]*([*-])([ \t]*\1){2,}[ \t]*$/;

const listItemAt = (line: string): RegExpExecArray | null =>
  THEMATIC_BREAK.test(line) ? null : LIST_ITEM.exec(line);

/**
 * What Enter does on a list line (a bullet, a number, a task): a new item below it, at the same indent, numbered one
 * higher in a numbered list and with an unticked box for a task (the text after the caret moves down with it); on an
 * empty item, it clears the line instead, which ends the list. Null when the caret is not at the text of an item, so
 * Enter keeps its normal meaning.
 */
export function continueList(
  value: string,
  ss: number,
  se: number,
): TextEdit | null {
  if (ss !== se) return null;
  const lineStart = ss === 0 ? 0 : value.lastIndexOf("\n", ss - 1) + 1;
  const eol = value.indexOf("\n", ss);
  const lineEnd = eol === -1 ? value.length : eol;
  const line = value.slice(lineStart, lineEnd);
  const m = listItemAt(line);
  if (!m || ss - lineStart < m[0].length) return null;

  if (!line.slice(m[0].length).trim()) {
    return {
      value: value.slice(0, lineStart) + value.slice(lineEnd),
      ss: lineStart,
      se: lineStart,
    };
  }
  const n = /^\d+/.exec(m[2]);
  const marker = n ? `${Number(n[0]) + 1}${m[2].slice(n[0].length)}` : m[2];
  const insert = `\n${m[1]}${marker}${m[3]}${m[4] ? "[ ] " : ""}`;
  const caret = ss + insert.length;
  return {
    value: value.slice(0, ss) + insert + value.slice(ss),
    ss: caret,
    se: caret,
  };
}

// One line moved in or out: a list line by its level (2 spaces for a bullet, the marker's width plus one for a number, since
// CommonMark nests under "1. a" only from 3 spaces), any other line by 2 spaces
function shiftLine(
  line: string,
  outdent: boolean,
  plain: boolean,
  several: boolean,
): { text: string; delta: number } {
  const m = plain ? null : listItemAt(line);
  // A caret or a selection inside one line moves only a list line: on any other the Tab key keeps its normal meaning
  if (!m && (!several || !line.trim())) return { text: line, delta: 0 };
  const step = m && /^\d/.test(m[2]) ? m[2].length + 1 : 2;
  if (!outdent) return { text: " ".repeat(step) + line, delta: step };
  const out = Math.min(step, /^[ \t]*/.exec(line)?.[0].length ?? 0);
  return { text: line.slice(out), delta: -out };
}

/**
 * What Tab and Shift+Tab do on the lines of the selection: the lines it touches, except the last one when the selection ends at
 * that line's very start. A list line (a bullet, a number, a task) moves in or out one level, a sub-item; with several lines
 * selected every other non-blank line moves by 2 spaces, and with "plain" (inside a code block, where "1." is code) every line
 * does. The selection keeps covering the same text. Null when no line moved, and for a caret or a selection inside one line that
 * is not a list line, so Tab keeps its normal meaning there.
 */
export function shiftListIndent(
  value: string,
  ss: number,
  se: number,
  outdent: boolean,
  plain = false,
): TextEdit | null {
  const { lineStart, lineEnd, lines } = lineRegion(value, ss, se);
  // A whole line picked with a triple-click ends in its newline: that is a line selected, not some text inside one
  const several = lines.length > 1 || (se > ss && value[se - 1] === "\n");
  const moved = lines.map((line) => shiftLine(line, outdent, plain, several));
  if (moved.every((m) => m.delta === 0)) return null;
  const total = moved.reduce((n, m) => n + m.delta, 0);
  // Where a position of the old text is in the new: it keeps its place in the words of its line, and what follows the lines moves with them
  const map = (p: number): number => {
    if (p > lineEnd) return p + total;
    let from = lineStart;
    let to = lineStart;
    for (let i = 0; i < lines.length; i++) {
      if (p <= from + lines[i].length)
        return to + Math.max(0, p - from + moved[i].delta);
      from += lines[i].length + 1;
      to += moved[i].text.length + 1;
    }
    return p + total;
  };
  return {
    value:
      value.slice(0, lineStart) +
      moved.map((m) => m.text).join("\n") +
      value.slice(lineEnd),
    ss: map(ss),
    se: map(se),
  };
}

/**
 * The toggle formats that are on at the selection ss..se, i.e. the ones a press of their button
 * would take off: inline ones when the selection sits in their span, line ones when every line
 * of the selection has the prefix. Same rules as formatText, so the two always agree.
 */
export function activeFormats(
  value: string,
  ss: number,
  se: number,
): Set<FormatType> {
  const on = new Set<FormatType>();
  [ss, se] = trimSelection(value, ss, se);
  for (const type of Object.keys(INLINE_MARKER) as FormatType[]) {
    const marker = INLINE_MARKER[type];
    if (marker && enclosingSpan(value, ss, se, marker)) on.add(type);
  }
  const { lines, targeted } = lineRegion(value, ss, se);
  for (const type of Object.keys(LINE_FORMAT) as FormatType[]) {
    const format = LINE_FORMAT[type];
    if (format && lines.filter(targeted).every((line) => format.has.test(line)))
      on.add(type);
  }
  return on;
}

/**
 * Applies a toolbar format to `value` with the selection ss..se. Inline formats and line prefixes
 * toggle off when pressed again; code block wraps the selection in a fence.
 */
export function formatText(
  value: string,
  ss: number,
  se: number,
  type: FormatType,
): TextEdit {
  const marker = INLINE_MARKER[type];
  if (marker) return toggleInline(value, ss, se, marker);
  const lineFormat = LINE_FORMAT[type];
  if (lineFormat) return toggleLines(value, ss, se, lineFormat);

  switch (type) {
    case "codeblock":
      return wrapInFence(value, ss, se);
    case "indent":
    case "outdent": {
      // The Tab key's work, for a screen with no Tab key: a list line moves in or out; indent anywhere else writes two spaces
      const moved = shiftListIndent(value, ss, se, type === "outdent");
      if (moved) return moved;
      if (type === "outdent") return { value, ss, se };
      return {
        value: `${value.slice(0, ss)}  ${value.slice(se)}`,
        ss: ss + 2,
        se: ss + 2,
      };
    }
    case "hr": {
      // Text directly above "---" would turn into a heading, so keep a blank line between
      const head = value.slice(0, se);
      const lead =
        !head || head.endsWith("\n\n")
          ? ""
          : head.endsWith("\n")
            ? "\n"
            : "\n\n";
      const insert = `${lead}---\n\n`;
      const caret = se + insert.length;
      return {
        value: head + insert + value.slice(se),
        ss: caret,
        se: caret,
      };
    }
    case "link": {
      const picked = value.slice(ss, se);
      if (picked) {
        // Select "url" so it can be replaced straight away
        const urlStart = ss + 1 + picked.length + 2;
        return {
          value: `${value.slice(0, ss)}[${picked}](url)${value.slice(se)}`,
          ss: urlStart,
          se: urlStart + 3,
        };
      }
      // Select "text" so it can be replaced straight away
      return {
        value: `${value.slice(0, ss)}[text](url)${value.slice(se)}`,
        ss: ss + 1,
        se: ss + 5,
      };
    }
    default:
      return { value, ss, se };
  }
}

// A list item that is a task: "- [ ]", "* [x]", "1. [ ]"
const TASK_MARKER = /^(?:[*+-]|\d{1,9}[.)])[ \t]+\[([ xX])\]/;

/**
 * Flips the checkbox of the task whose list marker starts at `offset` in `body` (the offset the
 * markdown parser reports). Null when nothing there is a task, e.g. the text changed since the
 * page was drawn. An offset, not "the Nth checkbox", so a "- [ ]" inside a code fence is never hit.
 */
export function toggleTaskAt(body: string, offset: number): string | null {
  const m = TASK_MARKER.exec(body.slice(offset));
  if (!m) return null;
  const at = offset + m[0].length - 2; // the character between the brackets
  return body.slice(0, at) + (m[1] === " " ? "x" : " ") + body.slice(at + 1);
}

// A task line: its indent, and whether its box is ticked
const TASK_LINE = /^([ \t]*)(?:[*+-]|\d{1,9}[.)])[ \t]+\[([ xX])\]/;

/** The text as lines that keep their own endings, and where each starts. */
export function splitLines(value: string): {
  lines: string[];
  starts: number[];
} {
  const lines = value.match(/[^\n]*\n|[^\n]+$/g) ?? [];
  const starts: number[] = [];
  let pos = 0;
  for (const line of lines) {
    starts.push(pos);
    pos += line.length;
  }
  return { lines, starts };
}

/** The index of the line that holds the character at `at`. */
export function lineAt(starts: number[], at: number): number {
  let lo = 0;
  let hi = starts.length - 1;
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1;
    if (starts[mid] <= at) lo = mid;
    else hi = mid - 1;
  }
  return lo;
}

/** One checklist: lines `s` to `e`, cut into items (a task line and the deeper lines under it), each with whether it is ticked. */
interface TaskRun {
  s: number;
  e: number;
  items: { first: number; last: number; done: boolean }[];
}

/**
 * The checklist the task line `k` is in: the run of task lines at its indent, each with the deeper lines under it; a blank line or
 * any other line at that indent (or less) ends the run. Null when line `k` is not a task.
 */
function taskRun(lines: string[], k: number): TaskRun | null {
  const here = TASK_LINE.exec(lines[k]);
  if (!here) return null;
  const level = here[1].length;
  const sibling = (line: string) => TASK_LINE.exec(line)?.[1].length === level;
  const inside = (line: string) =>
    line.trim() !== "" && (/^[ \t]*/.exec(line)?.[0].length ?? 0) > level;

  let s = k;
  while (s > 0 && (sibling(lines[s - 1]) || inside(lines[s - 1]))) s--;
  while (!sibling(lines[s])) s++; // deeper lines that begin the run belong to an item that is not in it
  let e = k;
  while (
    e + 1 < lines.length &&
    (sibling(lines[e + 1]) || inside(lines[e + 1]))
  )
    e++;

  const items: TaskRun["items"] = [];
  for (let i = s; i <= e; i++) {
    const m = sibling(lines[i]) ? TASK_LINE.exec(lines[i]) : null;
    if (m) items.push({ first: i, last: i, done: m[2] !== " " });
    else items[items.length - 1].last = i;
  }
  return { s, e, items };
}

/** The text with the items of `run` in the order `order` (item numbers); every line keeps its own ending. */
function reorder(
  value: string,
  { lines, starts }: { lines: string[]; starts: number[] },
  run: TaskRun,
  order: number[],
): string {
  const texts = run.items.map((it) =>
    lines.slice(it.first, it.last + 1).join(""),
  );
  // The last line of the text has no line ending: the item that was last needs one where it goes, and the new last one gives its up
  const noEnding = !lines[run.e].endsWith("\n");
  if (noEnding)
    texts[texts.length - 1] += lines[run.s].endsWith("\r\n") ? "\r\n" : "\n";
  let text = order.map((i) => texts[i]).join("");
  if (noEnding) text = text.replace(/\r?\n$/, "");
  return (
    value.slice(0, starts[run.s]) +
    text +
    value.slice(starts[run.e] + lines[run.e].length)
  );
}

/**
 * The checklist that the task line at `at` is in, with its ticked items moved below the open ones: the whole new text, or
 * null when that changes nothing (or `at` is not on a task line, or is inside a code fence). The checklist is the run of task
 * lines at the indent of that line, each with the deeper lines under it, so a sub-list moves with its item and a sub-list
 * is ordered on its own; a blank line or any other line at that indent ends the run. Items keep their order among the open
 * ones and among the ticked ones, and every line keeps its own line ending. Numbers are not renumbered.
 */
export function doneLast(value: string, at: number): string | null {
  if (at < 0 || at >= value.length || findFenceAt(value, at)) return null;
  const parts = splitLines(value);
  const run = taskRun(parts.lines, lineAt(parts.starts, at));
  if (!run) return null;
  const all = run.items.map((_, i) => i);
  const order = [
    ...all.filter((i) => !run.items[i].done),
    ...all.filter((i) => run.items[i].done),
  ];
  if (order.every((n, i) => n === i)) return null;
  return reorder(value, parts, run, order);
}

/**
 * The item of a checklist whose line holds `from` moved before the item whose line holds `to` (after it when `after`), with
 * the deeper lines under it. Both must be task items outside code fences. They can be in the same checklist (the run `doneLast`
 * works on) or in two (under two titles): then the item takes the indent of the one it lands next to. The whole new text, or null
 * when they are not, `to` is inside the item itself, or the item would stay where it is. Every line keeps its own line ending.
 */
export function moveTaskItem(
  value: string,
  from: number,
  to: number,
  after: boolean,
): string | null {
  const ok = (at: number) =>
    at >= 0 && at < value.length && !findFenceAt(value, at);
  if (!ok(from) || !ok(to)) return null;
  const parts = splitLines(value);
  const kFrom = lineAt(parts.starts, from);
  const kTo = lineAt(parts.starts, to);
  const run = taskRun(parts.lines, kFrom);
  if (!run) return null;
  const a = run.items.findIndex((it) => it.first === kFrom);
  const b = run.items.findIndex((it) => it.first === kTo);
  if (a < 0) return null;
  if (b >= 0) {
    if (a === b) return null;
    const order = run.items.map((_, i) => i).filter((i) => i !== a);
    order.splice(order.indexOf(b) + (after ? 1 : 0), 0, a);
    if (order.every((n, i) => n === i)) return null;
    return reorder(value, parts, run, order);
  }
  return moveToOtherRun(parts.lines, run.items[a], kTo, after);
}

/**
 * `moveTaskItem` between two checklists: the lines of `item` cut out and put before the task item at line `kTo` (after it, and the
 * deeper lines under it, when `after`), indented like it. Null when `kTo` is no task item, or inside `item`.
 */
function moveToOtherRun(
  lines: string[],
  item: TaskRun["items"][number],
  kTo: number,
  after: boolean,
): string | null {
  if (kTo >= item.first && kTo <= item.last) return null;
  const target = taskRun(lines, kTo)?.items.find((it) => it.first === kTo);
  if (!target) return null;
  const indentOf = (line: string) => /^[ \t]*/.exec(line)?.[0] ?? "";
  const was = indentOf(lines[item.first]);
  const now = indentOf(lines[kTo]);
  const eol = lines.find((l) => l.endsWith("\n"))?.endsWith("\r\n")
    ? "\r\n"
    : "\n";
  // The last line of the text may have no ending: every line gets one while the lines trade places, and the new last one gives it up
  const endsClean = lines[lines.length - 1].endsWith("\n");
  const all = lines.map((l) => (l.endsWith("\n") ? l : l + eol));
  // The deeper lines of the item are indented further than it: they keep what is beyond its own indent
  const moved = all
    .slice(item.first, item.last + 1)
    .map((l) =>
      l.trim() === "" || was === now ? l : now + l.slice(was.length),
    );
  const at = after ? target.last + 1 : target.first;
  const rest = all.filter((_, i) => i < item.first || i > item.last);
  const gone = item.last - item.first + 1;
  rest.splice(at > item.last ? at - gone : at, 0, ...moved);
  const text = rest.join("");
  return endsClean ? text : text.replace(/\r?\n$/, "");
}

/**
 * The item of a checklist whose line holds `at`, and where one step takes it: the offset of the first line of the item before it
 * (`step` -1) or after it (1) in the same checklist, to hand to `moveTaskItem` (as "before it", or "after it"). Null when it is the
 * first or last of its checklist, `at` is on no task, or it is inside a code fence.
 */
export function neighbourTaskItem(
  value: string,
  at: number,
  step: -1 | 1,
): number | null {
  if (at < 0 || at >= value.length || findFenceAt(value, at)) return null;
  const parts = splitLines(value);
  const k = lineAt(parts.starts, at);
  const run = taskRun(parts.lines, k);
  if (!run) return null;
  const i = run.items.findIndex((it) => it.first === k);
  const next = i < 0 ? undefined : run.items[i + step];
  return next ? parts.starts[next.first] : null;
}

/**
 * For the rendered items of a note's checklists: where the checklist that holds the task line at `at` starts (the offset of its
 * first line), so items that can trade places (`moveTaskItem`) share one number. Null when `at` is on no task. The text is cut
 * into lines on the first call, and each checklist is worked out once.
 */
export function taskRunner(value: string): (at: number) => number | null {
  let parts: ReturnType<typeof splitLines> | null = null;
  const known = new Map<number, number | null>(); // by line
  return (at) => {
    parts ??= splitLines(value);
    const k = lineAt(parts.starts, at);
    if (!known.has(k)) {
      const run = taskRun(parts.lines, k);
      if (run)
        for (const it of run.items) known.set(it.first, parts.starts[run.s]);
      else known.set(k, null);
    }
    return known.get(k) ?? null;
  };
}
