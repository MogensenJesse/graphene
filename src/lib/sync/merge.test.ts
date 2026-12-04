// src/lib/sync/merge.test.ts
import assert from "node:assert/strict";
import { test } from "vitest";
import { mergeById, mergeDoc, mergeNote, mergeText } from "./merge";
import { noteJson, parseNotePayload } from "./payload";

test("text: a side that did not change takes the other, equal sides agree", () => {
  assert.equal(mergeText("a\nb", "a\nb", "a\nB"), "a\nB");
  assert.equal(mergeText("a\nb", "a\nB", "a\nb"), "a\nB");
  assert.equal(mergeText("a\nb", "x", "x"), "x");
});

test("text: edits on different lines merge, the same line is a clash", () => {
  const base = "one\ntwo\nthree\nfour\nfive";
  assert.equal(
    mergeText(
      base,
      "ONE\ntwo\nthree\nfour\nfive",
      "one\ntwo\nthree\nfour\nFIVE",
    ),
    "ONE\ntwo\nthree\nfour\nFIVE",
  );
  assert.equal(
    mergeText(base, "one\nTWO\nthree\nfour\nfive", "one\n2\nthree\nfour\nfive"),
    null,
  );
  // the same edit on both sides is not a clash
  assert.equal(
    mergeText(
      base,
      "one\nsame\nthree\nfour\nfive",
      "one\nsame\nthree\nfour\nfive",
    ),
    "one\nsame\nthree\nfour\nfive",
  );
});

test("text: no base means no merge unless the sides agree", () => {
  assert.equal(mergeText(null, "a", "b"), null);
  assert.equal(mergeText(null, "a", "a"), "a");
});

const note = (over: Partial<Parameters<typeof noteJson>[0]> = {}) => ({
  title: "Plan",
  folderId: null,
  body: "one\ntwo\nthree",
  createdAt: "c",
  updatedAt: "u0",
  ...over,
});

test("note: title and body changed on different sides keep both", () => {
  const base = note();
  const { merged, copy } = mergeNote(
    base,
    note({ title: "Plan B", updatedAt: "u2" }),
    note({ body: "one\ntwo\nthree\nfour", updatedAt: "u3" }),
  );
  assert.equal(copy, null);
  assert.equal(merged.title, "Plan B");
  assert.equal(merged.body, "one\ntwo\nthree\nfour");
  assert.equal(merged.updatedAt, "u3"); // the later one
});

test("note: extra frontmatter lines changed on one side are taken", () => {
  const extra = ["tags: [a]"];
  const { merged } = mergeNote(
    note({ extra }),
    note({ extra, title: "Plan B", updatedAt: "u2" }),
    note({ extra: ["tags: [a, b]"], updatedAt: "u3" }),
  );
  assert.deepEqual(merged.extra, ["tags: [a, b]"]);
  assert.equal(merged.title, "Plan B");
});

test("note: a clash keeps the local text and makes a copy of the other", () => {
  const { merged, copy } = mergeNote(
    note(),
    note({ body: "one\nMINE\nthree" }),
    note({ body: "one\nTHEIRS\nthree" }),
  );
  assert.equal(merged.body, "one\nMINE\nthree");
  assert.equal(copy?.body, "one\nTHEIRS\nthree");
  assert.equal(copy?.title, "Plan (conflict copy)");
});

test("note: edited on one side and put in the trash on the other stays in the trash, edit kept", () => {
  const { merged, copy } = mergeNote(
    note(),
    note({ body: "one\ntwo\nthree\nnew" }),
    note({ trashed: true }),
  );
  assert.equal(copy, null);
  assert.equal(merged.trashed, true);
  assert.equal(merged.body, "one\ntwo\nthree\nnew");
});

test("note: moved on one side and edited on the other", () => {
  const { merged } = mergeNote(
    note(),
    note({ folderId: "Work" }),
    note({ body: "one\ntwo\nthree\nmore" }),
  );
  assert.equal(merged.folderId, "Work");
  assert.equal(merged.body, "one\ntwo\nthree\nmore");
});

test("records: added on either side stay, removed on either side stay removed, the rest merges per field", () => {
  type T = { id: string; title: string; done?: boolean };
  const base: T[] = [
    { id: "a", title: "A" },
    { id: "b", title: "B" },
    { id: "c", title: "C" },
  ];
  const local: T[] = [
    { id: "a", title: "A2" }, // retitled here
    { id: "c", title: "C" }, // b removed here
    { id: "x", title: "X" }, // added here
  ];
  const remote: T[] = [
    { id: "a", title: "A", done: true }, // ticked there
    { id: "b", title: "B2" }, // edited there, removed here: gone
    { id: "c", title: "C" },
    { id: "y", title: "Y" }, // added there
  ];
  assert.deepEqual(mergeById(base, local, remote), [
    { id: "a", title: "A2", done: true },
    { id: "c", title: "C" },
    { id: "x", title: "X" },
    { id: "y", title: "Y" },
  ]);
});

test("task lists: a tick on one side and a new step on the other both survive", () => {
  const task = (over: object = {}) => ({
    id: "t1",
    title: "Pay",
    done: false,
    steps: [{ id: "s1", title: "one", done: false }],
    createdAt: "c",
    updatedAt: "u0",
    ...over,
  });
  const file = (t: object) => JSON.stringify({ version: 1, tasks: [t] });
  const base = file(task());
  const local = file(task({ done: true, updatedAt: "u1" }));
  const remote = file(
    task({
      steps: [
        { id: "s1", title: "one", done: false },
        { id: "s2", title: "two", done: false },
      ],
      updatedAt: "u2",
    }),
  );
  const { payload } = mergeDoc("tasklist", base, local, remote);
  const merged = JSON.parse(payload).tasks[0];
  assert.equal(merged.done, true);
  assert.equal(merged.steps.length, 2);
  assert.equal(merged.updatedAt, "u2");
});

test("a payload that is not a note is left to this device", () => {
  const mine = noteJson(note());
  assert.deepEqual(mergeDoc("note", null, mine, "not json"), {
    payload: mine,
    copies: [],
  });
  assert.equal(parseNotePayload("not json"), null);
});
