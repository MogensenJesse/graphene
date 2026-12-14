import assert from "node:assert/strict";
import { test } from "vitest";
import {
  cleanNotePayload,
  foldersJson,
  itemToPayload,
  type NotePayload,
  normalizePayload,
  noteJson,
  parseFolders,
  parseNotePayload,
  payloadToItem,
  trashedPayload,
} from "./payload";

const base: NotePayload = {
  title: "t",
  folderId: null,
  body: "b",
  createdAt: "c",
  updatedAt: "u",
};

test("a note payload with no extra lines is the text it always was", () => {
  assert.equal(
    noteJson(base),
    '{"v":1,"title":"t","folderId":null,"createdAt":"c","updatedAt":"u","body":"b"}',
  );
  assert.equal(noteJson({ ...base, extra: [] }), noteJson(base));
});

test("extra frontmatter lines go through the payload and back to the note", () => {
  const extra = ["tags: [a]", "aliases:", "  - x"];
  const json = noteJson({ ...base, extra });
  const parsed = parseNotePayload(json) as NotePayload;
  assert.deepEqual(parsed.extra, extra);
  const { item } = payloadToItem("id1", parsed);
  assert.deepEqual(item.extra, extra);
  assert.equal(itemToPayload(item, false), json);
  // in the trash, and in the normal form, they stay
  const trashed = trashedPayload("note", json) as string;
  assert.deepEqual(parseNotePayload(trashed)?.extra, extra);
  assert.equal(normalizePayload("note", json), json);
  // an extra that is no list of text is no extra
  assert.equal(
    parseNotePayload('{"title":"t","body":"b","extra":[1,null]}')?.extra,
    undefined,
  );
});

test("a payload cannot add a key or end the frontmatter through its extra lines", () => {
  const evil = {
    ...base,
    extra: ["id: other", " title : x", "---", "a\nid: y", "", "tags: ok"],
  };
  assert.deepEqual(cleanNotePayload(evil).extra, ["tags: ok"]);
  assert.equal(
    "extra" in cleanNotePayload({ ...base, extra: ["id: x"] }),
    false,
  );
  // written as a file and read again, it is the same note
  const back = parseNotePayload(normalizePayload("note", noteJson(evil)));
  assert.deepEqual(back?.extra, ["tags: ok"]);
  assert.equal(back?.title, "t");
  assert.equal(back?.body, "b");
});

test("a folder's share link is kept by the folder list, round trips, and is read only when it looks like a scope id", () => {
  const text = foldersJson([
    { id: "f~aaaaaaaaaa", name: "Plans", parent: null, share: "abc-123" },
    { id: "f~bbbbbbbbbb", name: "Mine", parent: null },
  ]);
  assert.match(text, /"share":"abc-123"/);
  assert.equal(normalizePayload("folders", text), text);
  assert.equal(parseFolders(text)[0].share, "abc-123");
  assert.equal("share" in parseFolders(text)[1], false);
  // another device's text is not trusted: a link that could not be a file name is left out, and an entry without a name has none
  const bad = JSON.stringify({
    v: 2,
    folders: [
      { id: "f~cccccccccc", name: "A", parent: null, share: "../x" },
      { id: "f~dddddddddd", name: "B", parent: null, share: 5 },
      { id: "Old", share: "abc-123" },
    ],
  });
  assert.deepEqual(
    parseFolders(bad).map((f) => f.share),
    [undefined, undefined, undefined],
  );
});

test("the task index keeps whether groups and lists share one order, so a pull does not undo a drag", () => {
  const index = {
    version: 1,
    groups: [{ id: "g1", name: "G1", order: 2048 }],
    lists: [
      { id: "tasks", name: "Tasks" },
      { id: "a", name: "A", order: 1024 },
    ],
    mixed: true,
  };
  const text = `${JSON.stringify(index, null, 2)}\n`;
  assert.equal(normalizePayload("taskindex", text), text);
  const plain = { ...index, mixed: undefined };
  const without = `${JSON.stringify(plain, null, 2)}\n`;
  assert.equal(normalizePayload("taskindex", without), without); // no flag in, none out
});
