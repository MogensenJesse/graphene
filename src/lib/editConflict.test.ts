import assert from "node:assert/strict";
import { test } from "vitest";
import type { Item } from "../types";
import {
  conflictCopyTitle,
  leaveAction,
  mapCaret,
  mergeEdit,
  outsideChange,
} from "./editConflict";

const note = (over: Partial<Item> = {}): Item => ({
  id: "n1",
  title: "Plan",
  folderId: null,
  body: "text",
  createdAt: "2026-01-01T00:00:00.000Z",
  updatedAt: "2026-01-01T00:00:00.000Z",
  ...over,
});
const open = (over: Partial<Parameters<typeof outsideChange>[0]> = {}) => ({
  mine: note(),
  disk: note({ body: "theirs" }),
  dirty: true,
  unsaved: false,
  ...over,
});

test("a dirty editor whose note differs on disk from what was last saved is a conflict, and it is their version", () => {
  const theirs = note({ body: "theirs" });
  assert.equal(outsideChange(open({ disk: theirs })), theirs);
  // any of what the editor shows counts: the title, the folder, the rank
  assert.ok(outsideChange(open({ disk: note({ title: "Roadmap" }) })));
  assert.ok(outsideChange(open({ disk: note({ folderId: "Work" }) })));
  assert.ok(outsideChange(open({ disk: note({ order: 2048 }) })));
});

test("no conflict when the file is what Graphene saved (our own autosave, or nobody touched it), whatever the dates say", () => {
  assert.equal(
    outsideChange(
      open({ disk: note({ updatedAt: "2026-02-02T00:00:00.000Z" }) }),
    ),
    null,
  );
});

test("no conflict, and no question, when the editor is clean, the last write failed, or the file is gone", () => {
  assert.equal(outsideChange(open({ dirty: false })), null); // the editor just reopens on their text
  assert.equal(outsideChange(open({ unsaved: true })), null); // memory is ahead of the disk: the retry answers
  assert.equal(outsideChange(open({ disk: undefined })), null);
  assert.equal(outsideChange(open({ mine: undefined })), null);
});

test("a note whose text has not been read is never compared (its empty body would differ from any file)", () => {
  assert.equal(
    outsideChange(
      open({ mine: note({ body: "", unloaded: { kind: "note" } }) }),
    ),
    null,
  );
  assert.equal(
    outsideChange(
      open({ disk: note({ body: "", unloaded: { kind: "note" } }) }),
    ),
    null,
  );
});

test("leaving with a question open never saves over the file: typing becomes a copy, no typing just reloads", () => {
  assert.equal(leaveAction(true, true), "copy");
  assert.equal(leaveAction(true, false), "reload");
  assert.equal(leaveAction(false, true), "save");
  assert.equal(leaveAction(false, false), "none");
});

test("the copy is named after the note, and an empty title still gets a name", () => {
  assert.equal(conflictCopyTitle("Plan"), "Plan (conflict copy)");
  assert.equal(conflictCopyTitle("  Plan "), "Plan (conflict copy)");
  assert.equal(conflictCopyTitle(""), "Untitled (conflict copy)");
});

test("typing and their version merge unless both changed the same thing", () => {
  const mine = note({ body: "One two three", title: "Plan" });
  const typed = { title: "Plan", body: "One TWO three", folderId: null };
  // they changed another word, the title and the folder: all of it is kept with the typing
  assert.deepEqual(
    mergeEdit(
      mine,
      typed,
      note({ body: "One two THREE", title: "Roadmap", folderId: "Work" }),
    ),
    { title: "Roadmap", body: "One TWO THREE", folderId: "Work" },
  );
  // the same word: the person is asked
  assert.equal(mergeEdit(mine, typed, note({ body: "One 2 three" })), null);
  // the title changed to two different things: asked as well
  assert.equal(
    mergeEdit(
      mine,
      { ...typed, title: "A" },
      note({ title: "B", body: "One two three" }),
    ),
    null,
  );
  // the folder changed on both sides to two places
  assert.equal(
    mergeEdit(
      note({ folderId: "A" }),
      { ...typed, folderId: "B" },
      note({ folderId: "C" }),
    ),
    null,
  );
  // line endings of a Windows file do not make a difference
  assert.deepEqual(
    mergeEdit(
      note({ body: "a\r\nb" }),
      { title: "Plan", body: "a\nB", folderId: null },
      note({ body: "A\r\nb" }),
    ),
    { title: "Plan", body: "A\nB", folderId: null },
  );
  // nothing new on their side: the typing as it is
  assert.deepEqual(
    mergeEdit(mine, typed, note({ body: "One two three" })),
    typed,
  );
});

test("the caret follows its text when other people's edits come in", () => {
  const from = "The first line\nThe second line, typed here|";
  const at = from.length - 1; // before the "|"
  // an edit above the caret moves it down with the text
  const above = "The FIRST line, longer\nThe second line, typed here|";
  assert.equal(mapCaret(from, above, at), above.length - 1);
  // an edit below the caret leaves it alone
  const below = `${from}\nA new last line`;
  assert.equal(mapCaret(from, below, at), at);
  // the same text twice: the one nearest to where the caret was
  assert.equal(mapCaret("ab", "ab ab", 1), 1);
  assert.equal(mapCaret("ab", "xx ab ab", 1), 4);
  // nothing to find it by: the same offset, kept inside the text
  assert.equal(mapCaret("hello", "", 3), 0);
  assert.equal(mapCaret("", "abc", 0), 0);
});
