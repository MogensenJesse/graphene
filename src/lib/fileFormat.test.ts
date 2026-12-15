import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { test } from "vitest";
import {
  isExtraLine,
  noteColor,
  parseNoteFile,
  serializeItem,
  withColor,
} from "./fileFormat";
import { itemKind } from "./utils";

const item = {
  id: "abc",
  title: "A: title",
  folderId: "work/notes",
  createdAt: "2026-01-01T00:00:00.000Z",
  updatedAt: "2026-01-02T00:00:00.000Z",
  body: "# Hi\n\n- [ ] one\n",
};

test("a note survives serialize then parse", () => {
  assert.deepEqual(parseNoteFile(serializeItem(item)), item);
});

test("a file with Windows line endings parses like one with LF", () => {
  const crlf = serializeItem(item).replace(/\n/g, "\r\n");
  assert.deepEqual(parseNoteFile(crlf), item);
});

test("a byte order mark is ignored", () => {
  assert.equal(parseNoteFile(`﻿${serializeItem(item)}`).id, "abc");
});

test("a file without frontmatter has no id (the scan skips it)", () => {
  const parsed = parseNoteFile("just text");
  assert.equal(parsed.id, "");
  assert.equal(parsed.body, "just text");
});

test("a rank is written only when set and read back as a number", () => {
  assert.doesNotMatch(serializeItem(item), /^order:/m);
  assert.equal("order" in parseNoteFile(serializeItem(item)), false);
  const ranked = { ...item, order: 1536.5 };
  assert.match(serializeItem(ranked), /^order: 1536\.5$/m);
  assert.deepEqual(parseNoteFile(serializeItem(ranked)), ranked);
  const junk = serializeItem(item).replace("---\n", "---\norder: soon\n");
  assert.equal("order" in parseNoteFile(junk), false);
});

test("a note with no extra lines is written exactly as it always was", () => {
  assert.equal(
    serializeItem(item),
    "---\nid: abc\ntitle: A: title\nfolderId: work/notes\ncreatedAt: 2026-01-01T00:00:00.000Z\nupdatedAt: 2026-01-02T00:00:00.000Z\n---\n# Hi\n\n- [ ] one\n",
  );
  assert.equal("extra" in parseNoteFile(serializeItem(item)), false);
});

test("frontmatter lines the app does not own survive a rewrite, after the ones it owns", () => {
  const raw = [
    "---",
    "tags: [a, b]",
    "id: abc",
    "title: T",
    "aliases:",
    "  - x",
    '  - "y: z"',
    "folderId: null",
    "createdAt: c",
    "updatedAt: u",
    "---",
    "body",
  ].join("\n");
  const parsed = parseNoteFile(raw);
  assert.deepEqual(parsed.extra, [
    "tags: [a, b]",
    "aliases:",
    "  - x",
    '  - "y: z"',
  ]);
  const out = serializeItem(parsed);
  assert.equal(
    out,
    [
      "---",
      "id: abc",
      "title: T",
      "folderId: null",
      "createdAt: c",
      "updatedAt: u",
      "tags: [a, b]",
      "aliases:",
      "  - x",
      '  - "y: z"',
      "---",
      "body",
    ].join("\n"),
  );
  // Written once, it stays: the same lines come back and the same file is written again
  assert.deepEqual(parseNoteFile(out), parsed);
  assert.equal(serializeItem(parseNoteFile(out)), out);
});

test("a file with Windows line endings gives extra lines without the carriage return", () => {
  const raw = "---\r\nid: abc\r\ntags: [a]\r\n---\r\nbody";
  assert.deepEqual(parseNoteFile(raw).extra, ["tags: [a]"]);
});

test("blank lines and the keys the app owns are not extra lines", () => {
  const raw = "---\nid: abc\n\n   \ntitle: T\n  order : 3\n---\nx";
  assert.equal("extra" in parseNoteFile(raw), false);
});

test("isExtraLine keeps what cannot change the note and refuses the rest", () => {
  for (const line of [
    "tags: [a]",
    "  - x",
    "# a comment",
    ": a colon first",
    "id2: x",
    "Title: x",
  ])
    assert.equal(isExtraLine(line), true, line);
  // blank; a key the app writes itself (it would win when the file is read); a fence; a line break
  for (const line of [
    "",
    "  ",
    "id: x",
    " title : x",
    "folderId:",
    "createdAt: x",
    "updatedAt: x",
    "order: 1",
    "---",
    "--- x",
    "a\nid: x",
    "a\rb",
  ])
    assert.equal(isExtraLine(line), false, JSON.stringify(line));
});

test("a root-level note stores folderId null", () => {
  const raw = serializeItem({ ...item, folderId: null });
  assert.match(raw, /^folderId: null$/m);
  assert.equal(parseNoteFile(raw).folderId, null);
});

// The shared fixtures. The Rust scan (src-tauri/tests/vault_scan.rs) and the MCP scan (mcp/vault.test.ts) are held to the same files and
// the same expected values, so the three implementations of the vault rules (and the frontmatter subset) cannot drift apart.
const FIXTURES = resolve(import.meta.dirname, "../../fixtures");

interface ExpectedNote {
  id: string;
  title: string;
  folderId: string | null;
  createdAt: string | null;
  updatedAt: string | null;
  order?: number;
  extra?: string[];
  kind: string;
  path: string;
  body: string;
}

const expected: { notes: ExpectedNote[]; noId: string[] } = JSON.parse(
  readFileSync(`${FIXTURES}/vault.expected.json`, "utf8"),
);

// How the app reads a file: Tauri's readTextFile hands the bytes to a TextDecoder, which is lossy and drops a byte order mark
const readFixture = (path: string) =>
  parseNoteFile(
    new TextDecoder().decode(readFileSync(`${FIXTURES}/vault/${path}`)),
  );

test("every fixture note parses to the expected values", () => {
  for (const want of expected.notes) {
    const parsed = readFixture(want.path);
    const at = want.path.lastIndexOf("/");
    // The folder a note sits in wins over the one in its frontmatter (the Rust scan, src-tauri/src/vault_scan.rs)
    const folderId = at < 0 ? parsed.folderId : want.path.slice(0, at);
    assert.equal(parsed.id, want.id, want.path);
    assert.equal(parsed.title, want.title, want.path);
    assert.equal(folderId, want.folderId, want.path);
    assert.equal(parsed.order, want.order, want.path);
    assert.deepEqual(parsed.extra, want.extra, want.path);
    assert.equal(parsed.body, want.body, want.path);
    assert.equal(itemKind(parsed), want.kind, want.path);
    for (const key of ["createdAt", "updatedAt"] as const) {
      // A line the file lacks becomes the time of the parse; the Rust scan says null
      if (want[key] === null)
        assert.ok(!Number.isNaN(Date.parse(parsed[key])), want.path);
      else assert.equal(parsed[key], want[key], want.path);
    }
  }
});

test("the fixtures keep a note in a folder spelled NFD, as Finder makes it (a tool that turned it into NFC would leave the case testing nothing)", () => {
  const nfd = expected.notes.find((n) => n.id === "n37");
  assert.ok(nfd?.folderId);
  assert.notEqual(nfd.folderId, nfd.folderId.normalize("NFC"));
  assert.equal(nfd.path, `${nfd.folderId}/cafe-n37.md`);
  // the note itself remembers the folder in NFC; the folder it sits in wins, spelled as the disk has it (the test above)
  assert.equal(readFixture(nfd.path).folderId, nfd.folderId.normalize("NFC"));
});

test("a note's colour is its color line: one of the six in any case, and anything else shows none", () => {
  const colorOf = (...extra: string[]) => noteColor({ extra });
  assert.equal(colorOf("color: red"), "red");
  assert.equal(colorOf("tags: [a]", "Color:  Blue "), "blue");
  assert.equal(colorOf("color: pink"), null);
  assert.equal(colorOf("  color: red"), null); // nested under another key
  assert.equal(colorOf("colors: red"), null);
  assert.equal(noteColor({}), null);
  assert.equal(colorOf("color: pink", "color: green"), "green"); // the first one it can show
});

test("withColor swaps the color line and keeps every other line as it is", () => {
  assert.deepEqual(withColor(undefined, "red"), ["color: red"]);
  assert.deepEqual(
    withColor(["tags: [a]", "color: red", "  color: x"], "blue"),
    ["tags: [a]", "  color: x", "color: blue"],
  );
  assert.deepEqual(withColor(["tags: [a]", "color: red"], null), ["tags: [a]"]);
  // nothing left is no extra at all, as a file with none parses
  assert.equal(withColor(["color: red"], null), undefined);
  assert.equal(withColor(undefined, null), undefined);
});

test("a colour is written once, after the other lines, and read back from the file", () => {
  const coloured = { ...item, extra: withColor(["tags: [a]"], "green") };
  const text = serializeItem(coloured);
  assert.match(text, /updatedAt: [^\n]+\ntags: \[a\]\ncolor: green\n---\n/);
  const back = parseNoteFile(text.replace(/\n/g, "\r\n"));
  assert.equal(noteColor(back), "green");
  assert.deepEqual(back.extra, ["tags: [a]", "color: green"]);
  // none is a file as it always was
  const plain = {
    ...item,
    extra: withColor(coloured.extra, null)?.filter(
      (l) => !l.startsWith("tags"),
    ),
  };
  assert.equal(serializeItem(plain), serializeItem(item));
});

test("the fixture files that are no note have no id", () => {
  assert.ok(expected.noId.length > 0);
  for (const path of expected.noId)
    assert.equal(readFixture(path).id, "", path);
});
