import assert from "node:assert/strict";
import { test } from "vitest";
import {
  activeFormats,
  continueList,
  doneLast,
  formatText,
  moveTaskItem,
  neighbourTaskItem,
  shiftListIndent,
  taskRunner,
  toggleTaskAt,
} from "./markdownFormat";

test("formatText and activeFormats", () => {
  const f = (
    v: string,
    ss: number,
    se: number,
    t: Parameters<typeof formatText>[3],
  ) => formatText(v, ss, se, t);
  const sel = (r: { value: string; ss: number; se: number }) =>
    r.value.slice(r.ss, r.se);

  // inline: wrap keeps the inner text selected, second press unwraps
  let r = f("a word b", 2, 6, "bold");
  assert.equal(r.value, "a **word** b");
  assert.equal(sel(r), "word");
  r = f(r.value, r.ss, r.se, "bold");
  assert.equal(r.value, "a word b");
  assert.equal(sel(r), "word");

  // selection that includes the markers also unwraps
  r = f("a **word** b", 2, 10, "bold");
  assert.equal(r.value, "a word b");
  assert.equal(sel(r), "word");

  // no selection: empty pair, caret between, second press removes the pair
  r = f("ab", 1, 1, "bold");
  assert.equal(r.value, "a****b");
  assert.equal(r.ss, 3);
  r = f(r.value, r.ss, r.se, "bold");
  assert.equal(r.value, "ab");
  assert.equal(r.ss, 1);

  // italic is not fooled by bold
  r = f("**x**", 2, 3, "italic");
  assert.equal(r.value, "***x***");
  r = f("*x*", 1, 2, "italic");
  assert.equal(r.value, "x");

  // spaces stay outside the markers
  r = f("a word b", 1, 7, "bold");
  assert.equal(r.value, "a **word** b");

  // code block wraps a selection on its own lines
  r = f("before\ncode here\nafter", 7, 16, "codeblock");
  assert.equal(r.value, "before\n```\ncode here\n```\nafter");
  assert.equal(r.ss, 7 + 3);
  // mid-line selection gets newlines around the fences
  r = f("say foo now", 4, 7, "codeblock");
  assert.equal(r.value, "say \n```\nfoo\n```\n now");
  // triple-click (trailing newline) does not add a blank line
  r = f("x\ny\nz", 2, 4, "codeblock");
  assert.equal(r.value, "x\n```\ny\n```\nz");
  // empty: seed block, caret inside
  r = f("", 0, 0, "codeblock");
  assert.equal(r.value, "```\n\n```");
  assert.equal(r.ss, 4);

  // lists
  r = f("a\n\nb", 0, 4, "ul");
  assert.equal(r.value, "- a\n\n- b");
  r = f(r.value, r.ss, r.se, "ul");
  assert.equal(r.value, "a\n\nb");
  r = f("a\nb\nc", 0, 5, "ol");
  assert.equal(r.value, "1. a\n2. b\n3. c");
  r = f(r.value, r.ss, r.se, "ol");
  assert.equal(r.value, "a\nb\nc");
  r = f("a\nb", 0, 3, "blockquote");
  assert.equal(r.value, "> a\n> b");
  // partly prefixed: the rest get it, no doubles
  r = f("- a\nb", 0, 5, "ul");
  assert.equal(r.value, "- a\n- b");
  // empty first line (the old lastIndexOf bug): caret at 0 of "\nfoo"
  r = f("\nfoo", 0, 0, "ul");
  assert.equal(r.value, "- \nfoo");
  assert.equal(r.ss, 2);
  // caret on a line stays on its text
  r = f("hello", 3, 3, "ul");
  assert.equal(r.value, "- hello");
  assert.equal(r.ss, 5);

  // headings replace, not stack, and toggle off at the same level
  r = f("## x", 0, 0, "h1");
  assert.equal(r.value, "# x");
  r = f("# x", 3, 3, "h1");
  assert.equal(r.value, "x");
  r = f("x", 0, 0, "h3");
  assert.equal(r.value, "### x");

  // divider: blank line above so text does not become a heading; selection text is kept
  r = f("title", 5, 5, "hr");
  assert.equal(r.value, "title\n\n---\n\n");
  assert.equal(r.ss, r.value.length);
  r = f("a b", 0, 1, "hr");
  assert.ok(r.value.startsWith("a\n\n---"));
  r = f("", 0, 0, "hr");
  assert.equal(r.value, "---\n\n");

  // link
  r = f("see docs", 4, 8, "link");
  assert.equal(r.value, "see [docs](url)");
  assert.equal(sel(r), "url");
  r = f("", 0, 0, "link");
  assert.equal(sel(r), "text");

  // ---- caret inside a span: pressing the format takes it off ----
  r = f("a **word** b", 6, 6, "bold"); // caret inside "word"
  assert.equal(r.value, "a word b");
  assert.equal(r.ss, 4);
  r = f("a **word** b", 4, 4, "bold"); // caret at the inner start
  assert.equal(r.value, "a word b");
  r = f("x *it* y ~~st~~ `c`", 5, 5, "italic");
  assert.equal(r.value, "x it y ~~st~~ `c`");
  r = f("x *it* y ~~st~~ `c`", 12, 12, "strikethrough");
  assert.equal(r.value, "x *it* y st `c`");
  r = f("x *it* y ~~st~~ `c`", 18, 18, "code");
  assert.equal(r.value, "x *it* y ~~st~~ c");
  // caret just outside the markers is not inside: it wraps
  r = f("**a** b", 5, 5, "bold");
  assert.equal(r.value, "**a****** b");
  // two spans on a line: the caret picks its own
  r = f("**a** and **b**", 13, 13, "bold");
  assert.equal(r.value, "**a** and b");

  const on = (v: string, ss: number, se = ss) =>
    [...activeFormats(v, ss, se)].sort();
  assert.deepEqual(on("plain text", 3), []);
  assert.deepEqual(on("a **word** b", 6), ["bold"]);
  assert.deepEqual(on("a **word** b", 1), []); // outside
  assert.deepEqual(on("a **word** b", 2), []); // inside the opening markers' edge
  assert.deepEqual(on("a **word** b", 4, 8), ["bold"]); // text selected
  assert.deepEqual(on("a **word** b", 2, 10), ["bold"]); // whole span selected
  assert.deepEqual(on("**a**|", 5), []);
  assert.deepEqual(on("*it*", 2), ["italic"]);
  assert.deepEqual(on("**bo**", 3), ["bold"]); // bold is not italic
  assert.deepEqual(on("~~s~~", 3), ["strikethrough"]);
  assert.deepEqual(on("`c`", 2), ["code"]);
  assert.deepEqual(on("a****b", 3), ["bold"]); // empty pair
  assert.deepEqual(on("- item", 4), ["ul"]);
  assert.deepEqual(on("1. item", 4), ["ol"]);
  assert.deepEqual(on("> q", 3), ["blockquote"]);
  assert.deepEqual(on("## h", 4), ["h2"]); // exact level only
  assert.deepEqual(on("# h", 3), ["h1"]);
  assert.deepEqual(on("- **bold item**", 8), ["bold", "ul"]);
  assert.deepEqual(on("", 0), []);
  assert.deepEqual(on("a\n\nb", 2), []); // blank line
  assert.deepEqual(on("- a\n- b", 0, 7), ["ul"]); // every line
  assert.deepEqual(on("- a\nb", 0, 5), []); // one line lacks it
  assert.deepEqual(on("- a\n\n- b", 0, 8), ["ul"]); // blank lines skipped
  assert.deepEqual(on("**a\nb**", 1, 6), []); // spans never cross lines
});

test("indent and outdent are the Tab key for a screen without one", () => {
  const list = formatText("- a\n- b", 7, 7, "indent");
  assert.equal(list.value, "- a\n  - b"); // a list line moves in
  assert.equal(list.ss, 9);
  assert.equal(formatText("- a\n  - b", 9, 9, "outdent").value, "- a\n- b");
  assert.equal(formatText("- a", 3, 3, "outdent").value, "- a"); // nothing to take out
  const plain = formatText("abc", 1, 1, "indent");
  assert.deepEqual(plain, { value: "a  bc", ss: 3, se: 3 }); // not a list: two spaces
  assert.deepEqual(formatText("abc", 1, 2, "indent").value, "a  c"); // they replace a selection, like Tab does
  assert.deepEqual(formatText("abc", 1, 1, "outdent"), {
    value: "abc",
    ss: 1,
    se: 1,
  });
});

test("toggleTaskAt flips a checkbox by offset", () => {
  const body = "# T\n- [ ] a\n  - [x] b\n1. [ ] c\n```\n- [ ] fenced\n```\n";
  const offA = body.indexOf("- [ ] a");
  assert.equal(toggleTaskAt(body, offA), body.replace("- [ ] a", "- [x] a"));
  const offB = body.indexOf("- [x] b");
  assert.equal(toggleTaskAt(body, offB), body.replace("- [x] b", "- [ ] b"));
  const offC = body.indexOf("1. [ ] c");
  assert.equal(toggleTaskAt(body, offC), body.replace("1. [ ] c", "1. [x] c"));
  assert.equal(toggleTaskAt(body, 0), null); // heading, not a task
  assert.equal(toggleTaskAt(body, offA + 1), null); // stale offset
  const crlf = "- [ ] a\r\n- [ ] b\r\n";
  assert.equal(
    toggleTaskAt(crlf, crlf.indexOf("- [ ] b")),
    "- [ ] a\r\n- [x] b\r\n",
  );
  assert.equal(toggleTaskAt("- [ ]", 0), "- [x]");
});

test("shiftListIndent is the editor Tab on a list line", () => {
  let r = shiftListIndent("- [ ] a\n- [ ] b", 12, 12, false);
  assert.equal(r?.value, "- [ ] a\n  - [ ] b");
  assert.equal(r?.ss, 14);
  r = shiftListIndent("- [ ] a\n    - [ ] b", 19, 19, true);
  assert.equal(r?.value, "- [ ] a\n  - [ ] b");
  assert.equal(r?.ss, 17);
  assert.equal(shiftListIndent("- [ ] a", 3, 3, true), null); // nothing to take out

  // a plain bullet nests by 2, and comes back out
  r = shiftListIndent("- a\n- b", 7, 7, false);
  assert.equal(r?.value, "- a\n  - b");
  assert.equal(r?.ss, 9);
  assert.equal(shiftListIndent("- a\n  - b", 9, 9, true)?.value, "- a\n- b");
  // a number nests by the marker's width plus one (CommonMark: under `1. a` only from 3 spaces)
  r = shiftListIndent("1. a\n2. b", 9, 9, false);
  assert.equal(r?.value, "1. a\n   2. b");
  assert.equal(r?.ss, 12);
  r = shiftListIndent("1. a\n   2. b", 12, 12, true);
  assert.equal(r?.value, "1. a\n2. b");
  assert.equal(r?.ss, 9);
  assert.equal(shiftListIndent("10. a", 5, 5, false)?.value, "    10. a");
  // not a list line: normal Tab
  assert.equal(shiftListIndent("abc", 3, 3, false), null);
  assert.equal(shiftListIndent("- - -", 5, 5, false), null); // a rule
  assert.equal(shiftListIndent("1.", 2, 2, false), null); // no text after the marker
});

test("shiftListIndent moves every selected line", () => {
  const v = "- a\n- b\n- c";
  // b and c selected: both go in, the selection still covers the same words
  let r = shiftListIndent(v, 4, 11, false);
  assert.equal(r?.value, "- a\n  - b\n  - c");
  assert.equal(r?.value.slice(r.ss, r.se), "- b\n  - c");
  // and both come out again, to where they were
  r = r && shiftListIndent(r.value, r.ss, r.se, true);
  assert.deepEqual(r, { value: v, ss: 4, se: 11 });

  // a selection that ends at the start of a line leaves that line alone
  r = shiftListIndent(v, 0, 8, false);
  assert.equal(r?.value, "  - a\n  - b\n- c");
  assert.equal(r?.se, 12);
  // a triple-click on one line takes the line with its newline
  assert.equal(shiftListIndent("- a\n- b", 0, 4, false)?.value, "  - a\n- b");

  // a list line moves by its level, any other line by two spaces, and a blank line stays blank
  r = shiftListIndent("intro\n- a\n\n1. b", 0, 15, false);
  assert.equal(r?.value, "  intro\n  - a\n\n   1. b");
  // plain lines come out by up to two spaces
  r = shiftListIndent("    x\n  y\nz", 0, 11, true);
  assert.equal(r?.value, "  x\ny\nz");
  assert.equal(shiftListIndent("a\nb", 0, 3, true), null); // nothing to take out
  assert.equal(shiftListIndent("\n\n", 0, 2, false), null); // only blank lines

  // inside a code block ("plain") a number is code too: two spaces
  assert.equal(
    shiftListIndent("1. a\n- b", 0, 8, false, true)?.value,
    "  1. a\n  - b",
  );
  // a caret or a selection inside one plain line keeps the ordinary Tab
  assert.equal(shiftListIndent("abc\ndef", 1, 3, false), null);
  assert.equal(shiftListIndent("abc\ndef", 1, 1, false, true), null);
});

test("doneLast puts the ticked items of a checklist below the open ones", () => {
  const list = "- [x] a\n- [ ] b\n- [x] c\n- [ ] d";
  assert.equal(doneLast(list, 0), "- [ ] b\n- [ ] d\n- [x] a\n- [x] c");
  // from any item of the list, and the text around it stays
  const lead = "intro\n\n";
  assert.equal(
    doneLast(`${lead + list}\n\nafter`, lead.length + 10),
    `${lead}- [ ] b\n- [ ] d\n- [x] a\n- [x] c\n\nafter`,
  );
  // a sub-list moves with its item, and a sub-list is put in order on its own
  const nested = "- [x] a\n  - [ ] a1\n  - [x] a2\n- [ ] b";
  assert.equal(doneLast(nested, 0), "- [ ] b\n- [x] a\n  - [ ] a1\n  - [x] a2");
  assert.equal(doneLast(nested, nested.indexOf("[ ] a1") - 2), null); // in order already
  assert.equal(
    doneLast("- [ ] a\n  - [x] a1\n  - [ ] a2", 10),
    "- [ ] a\n  - [ ] a2\n  - [x] a1",
  );
  // in order already, or a run that a blank line or another kind of line cuts short
  assert.equal(doneLast("- [ ] a\n- [x] b", 0), null);
  assert.equal(doneLast("- [x] a\n\n- [ ] b", 0), null);
  assert.equal(doneLast("- [x] a\n- plain\n- [ ] b", 0), null);
  // each line keeps its own ending, with or without one at the very end; a capital X and a number count
  assert.equal(doneLast("- [x] a\r\n- [ ] b", 0), "- [ ] b\r\n- [x] a");
  assert.equal(doneLast("- [x] a\n- [ ] b\n", 0), "- [ ] b\n- [x] a\n");
  assert.equal(doneLast("1. [X] a\n2. [ ] b", 0), "2. [ ] b\n1. [X] a");
  // not a task line, out of range, inside a code fence
  assert.equal(doneLast("hello\n- [x] a\n- [ ] b", 0), null);
  assert.equal(doneLast("- [x] a", 99), null);
  const fence = "`".repeat(3);
  assert.equal(doneLast(`${fence}\n- [x] a\n- [ ] b\n${fence}`, 8), null);
});

test("neighbourTaskItem names the item a step up or down would trade places with", () => {
  const list = "- [ ] a\n  - [ ] a1\n  - [x] a2\n- [x] b\n- [ ] c";
  const at = (s: string) => list.indexOf(s);
  const step = (s: string, d: -1 | 1) => neighbourTaskItem(list, at(s), d);
  const line = (s: string) => list.lastIndexOf("\n", at(s)) + 1; // where the item's first line starts
  // the first of the list has nothing above, the last nothing below
  assert.equal(step("a\n", -1), null);
  assert.equal(step("a\n", 1), line("b"));
  assert.equal(step("b", -1), line("a\n"));
  assert.equal(step("b", 1), line("c"));
  assert.equal(step("c", 1), null);
  // a sub-list is its own checklist: its items step among themselves, never out into the list above
  assert.equal(step("a1", -1), null);
  assert.equal(step("a1", 1), line("a2"));
  assert.equal(step("a2", 1), null);
  // moving one step with moveTaskItem keeps the sub-items with their item
  const down = step("a\n", 1);
  assert.equal(
    down === null ? null : moveTaskItem(list, at("a\n"), down, true),
    "- [x] b\n- [ ] a\n  - [ ] a1\n  - [x] a2\n- [ ] c",
  );
  // no task, a list of one, past the end, inside a fence
  assert.equal(neighbourTaskItem("just text", 2, 1), null);
  assert.equal(neighbourTaskItem("- [ ] only", 2, 1), null);
  assert.equal(neighbourTaskItem(list, list.length + 5, -1), null);
  assert.equal(neighbourTaskItem("```\n- [ ] a\n- [ ] b\n```", 6, 1), null);
});

test("moveTaskItem moves an item, with its sub-items, among the items of its checklist", () => {
  const list = "- [ ] a\n- [x] b\n- [ ] c\n- [ ] d";
  const at = (s: string) => list.indexOf(s);
  const move = (from: string, to: string, after: boolean) =>
    moveTaskItem(list, at(from), at(to), after);
  assert.equal(move("a", "c", false), "- [x] b\n- [ ] a\n- [ ] c\n- [ ] d");
  assert.equal(move("a", "c", true), "- [x] b\n- [ ] c\n- [ ] a\n- [ ] d");
  assert.equal(move("d", "a", false), "- [ ] d\n- [ ] a\n- [x] b\n- [ ] c");
  assert.equal(move("a", "d", true), "- [x] b\n- [ ] c\n- [ ] d\n- [ ] a");
  // where it already is: onto itself, right before the next one, right after the one before
  assert.equal(move("b", "b", true), null);
  assert.equal(move("b", "c", false), null);
  assert.equal(move("b", "a", true), null);
  // the text around the list stays
  const around = `intro\n${list}\n\nafter`;
  assert.equal(
    moveTaskItem(around, around.indexOf("a"), around.indexOf("d"), true),
    "intro\n- [x] b\n- [ ] c\n- [ ] d\n- [ ] a\n\nafter",
  );

  // an item takes its sub-items along, and a sub-list trades places on its own
  const nested = "- [ ] a\n  - [ ] a1\n  - [ ] a2\n- [ ] b";
  assert.equal(
    moveTaskItem(nested, 0, nested.indexOf("b"), true),
    "- [ ] b\n- [ ] a\n  - [ ] a1\n  - [ ] a2",
  );
  assert.equal(
    moveTaskItem(nested, nested.indexOf("a2"), nested.indexOf("a1"), false),
    "- [ ] a\n  - [ ] a2\n  - [ ] a1\n- [ ] b",
  );
  // two checklists (a sub-list, or a blank line between): the item lands next to the one it is dropped on, and takes its indent
  assert.equal(
    moveTaskItem(nested, nested.indexOf("a1"), nested.indexOf("b"), true),
    "- [ ] a\n  - [ ] a2\n- [ ] b\n- [ ] a1",
  );
  const cut = "- [ ] a\n\n- [ ] b";
  assert.equal(
    moveTaskItem(cut, 0, cut.indexOf("b"), true),
    "\n- [ ] b\n- [ ] a",
  );
  // never into itself
  assert.equal(moveTaskItem(nested, 0, nested.indexOf("a2"), false), null);

  // every line keeps its own ending, with or without one at the very end
  assert.equal(
    moveTaskItem("- [ ] a\r\n- [ ] b", 0, 11, true),
    "- [ ] b\r\n- [ ] a",
  );
  assert.equal(
    moveTaskItem("- [ ] a\n- [ ] b\n", 0, 9, true),
    "- [ ] b\n- [ ] a\n",
  );
  // not a task, out of range, inside a code fence
  assert.equal(moveTaskItem("hello\n- [ ] a\n- [ ] b", 0, 9, true), null);
  assert.equal(moveTaskItem(list, 0, 999, true), null);
  assert.equal(moveTaskItem(list, -1, 0, true), null);
  const fence = "`".repeat(3);
  assert.equal(
    moveTaskItem(`${fence}\n- [ ] a\n- [ ] b\n${fence}`, 8, 16, true),
    null,
  );
});

test("moveTaskItem moves an item to the checklist under another title", () => {
  const doc = "## Fixes\n- [ ] one\n- [x] two\n\n## Done\n- [x] old\n";
  const at = (s: string) => doc.indexOf(s);
  assert.equal(
    moveTaskItem(doc, at("two"), at("old"), true),
    "## Fixes\n- [ ] one\n\n## Done\n- [x] old\n- [x] two\n",
  );
  assert.equal(
    moveTaskItem(doc, at("one"), at("old"), false),
    "## Fixes\n- [x] two\n\n## Done\n- [ ] one\n- [x] old\n",
  );
  // and back up, from the last line of a text that has no ending
  const open = "## A\n- [ ] a\n\n## B\n- [ ] b";
  assert.equal(
    moveTaskItem(open, open.indexOf("b"), open.indexOf("a"), true),
    "## A\n- [ ] a\n- [ ] b\n\n## B",
  );

  // an item takes its sub-items along and the indent of the item it lands next to; a sub-item moves out or in the same way
  const nested = "## A\n- [ ] a\n  - [ ] a1\n\n## B\n- [ ] b";
  assert.equal(
    moveTaskItem(nested, nested.indexOf("a\n"), nested.indexOf("b"), true),
    "## A\n\n## B\n- [ ] b\n- [ ] a\n  - [ ] a1",
  );
  assert.equal(
    moveTaskItem(nested, nested.indexOf("a1"), nested.indexOf("b"), false),
    "## A\n- [ ] a\n\n## B\n- [ ] a1\n- [ ] b",
  );
  assert.equal(
    moveTaskItem(nested, nested.indexOf("b"), nested.indexOf("a1"), true),
    "## A\n- [ ] a\n  - [ ] a1\n  - [ ] b\n\n## B",
  );

  // CRLF stays CRLF
  assert.equal(
    moveTaskItem("- [ ] a\r\n\r\n- [ ] b", 0, 13, true),
    "\r\n- [ ] b\r\n- [ ] a",
  );
});

test("taskRunner tells which items are one checklist", () => {
  const text = "intro\n- [ ] a\n  - [ ] a1\n  - [ ] a2\n- [x] b\n\n- [ ] c\n";
  const run = taskRunner(text);
  const at = (s: string) => text.indexOf(s);
  assert.equal(run(at("- [ ] a\n")), 6); // the first line after "intro"
  assert.equal(run(at("b")), 6); // the same checklist
  assert.equal(run(at("a1")), at("  - [ ] a1")); // a sub-list is its own
  assert.equal(run(at("a2")), at("  - [ ] a1"));
  assert.equal(run(at("c")), at("- [ ] c")); // a blank line cut it
  assert.equal(run(0), null); // plain text
  assert.equal(taskRunner("")(0), null);
});

test("the task button and ul format toggle between each other", () => {
  assert.equal(formatText("buy milk", 0, 0, "task").value, "- [ ] buy milk");
  assert.equal(formatText("- [ ] buy milk", 3, 3, "task").value, "buy milk");
  assert.equal(formatText("- [x] buy milk", 3, 3, "task").value, "buy milk");
  assert.equal(formatText("- buy milk", 2, 2, "task").value, "- [ ] buy milk");
  assert.equal(formatText("- [ ] buy milk", 3, 3, "ul").value, "- buy milk"); // task becomes a bullet
  assert.equal(formatText("- buy milk", 2, 2, "ul").value, "buy milk"); // plain bullet still toggles off
  assert.equal(formatText("milk", 0, 0, "ul").value, "- milk");
  assert.ok(!activeFormats("- [ ] a", 4, 4).has("ul"));
  assert.ok(activeFormats("- [ ] a", 4, 4).has("task"));
  assert.ok(activeFormats("- a", 2, 2).has("ul"));
  assert.ok(!activeFormats("- a", 2, 2).has("task"));
});

test("continueList carries a task onto the next line", () => {
  let v = "- [ ] a";
  let r = continueList(v, v.length, v.length);
  assert.equal(r?.value, "- [ ] a\n- [ ] ");
  assert.equal(r?.ss, r?.value.length);
  v = "  - [x] done";
  r = continueList(v, v.length, v.length);
  assert.equal(r?.value, "  - [x] done\n  - [ ] ");
  v = "1. [ ] one";
  assert.equal(
    continueList(v, v.length, v.length)?.value,
    "1. [ ] one\n2. [ ] ",
  );
  v = "x\n- [ ] ";
  r = continueList(v, v.length, v.length);
  assert.equal(r?.value, "x\n"); // empty task clears
  assert.equal(r?.ss, 2);
  v = "- [ ] foobar";
  r = continueList(v, 9, 9);
  assert.equal(r?.value, "- [ ] foo\n- [ ] bar");
  assert.equal(r?.ss, "- [ ] foo\n- [ ] ".length);
  assert.equal(continueList("- [ ] a", 2, 2), null); // caret inside the marker
  assert.equal(continueList("- [ ] abc", 4, 7), null); // selection
});

test("continueList carries a bullet or a number onto the next line", () => {
  assert.equal(continueList("- a", 3, 3)?.value, "- a\n- ");
  assert.equal(continueList("* a", 3, 3)?.value, "* a\n* ");
  assert.equal(continueList("+ a", 3, 3)?.value, "+ a\n+ ");
  assert.equal(continueList("1. a", 4, 4)?.value, "1. a\n2. ");
  assert.equal(continueList("1) a", 4, 4)?.value, "1) a\n2) ");
  assert.equal(continueList("9. a", 4, 4)?.value, "9. a\n10. ");
  assert.equal(continueList("  - a", 5, 5)?.value, "  - a\n  - "); // the indent is kept
  assert.equal(continueList("-   a", 5, 5)?.value, "-   a\n-   "); // so is the gap
  let v = "x\n- a";
  let r = continueList(v, v.length, v.length);
  assert.equal(r?.value, "x\n- a\n- ");
  assert.equal(r?.ss, r?.value.length); // the caret lands after the new marker

  // text after the caret moves down with the new marker
  r = continueList("- foobar", 5, 5);
  assert.equal(r?.value, "- foo\n- bar");
  assert.equal(r?.ss, "- foo\n- ".length);

  // Enter on an empty item ends the list: the line is cleared, indent and all
  v = "x\n- ";
  r = continueList(v, v.length, v.length);
  assert.equal(r?.value, "x\n");
  assert.equal(r?.ss, 2);
  v = "1. a\n2. ";
  assert.equal(continueList(v, v.length, v.length)?.value, "1. a\n");
  v = "- a\n  - ";
  assert.equal(continueList(v, v.length, v.length)?.value, "- a\n");

  // normal Enter: caret inside the marker, a selection, no list, a rule, a marker with no text
  assert.equal(continueList("- a", 1, 1), null);
  assert.equal(continueList("- abc", 3, 4), null);
  assert.equal(continueList("abc", 3, 3), null);
  assert.equal(continueList("- - -", 5, 5), null);
  assert.equal(continueList("* * *", 5, 5), null);
  assert.equal(continueList("1.", 2, 2), null);
  assert.equal(continueList("-a", 2, 2), null);
});
