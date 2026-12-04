// src/lib/sync/payload.test.ts
import assert from "node:assert/strict";
import { test } from "vitest";
import {
  cleanNotePayload,
  itemToPayload,
  type NotePayload,
  normalizePayload,
  noteJson,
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
