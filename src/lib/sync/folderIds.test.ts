import assert from "node:assert/strict";
import { test } from "vitest";
import {
  type FolderMap,
  fidFor,
  isFid,
  ownersOf,
  pathsOf,
  reconcile,
  recordsOf,
} from "./folderIds";

const X = "f~aaaaaaaaaa";
const Y = "f~bbbbbbbbbb";
const Z = "f~cccccccccc";

test("an id is made from the path, so two devices agree, and it cannot be taken for a path", () => {
  assert.equal(fidFor("Work"), fidFor("Work"));
  assert.notEqual(fidFor("Work"), fidFor("Work/sub"));
  assert.ok(isFid(fidFor("Work")));
  for (const path of ["Work", "f", "feedback", "f~short", "a/f~aaaaaaaaaa"])
    assert.equal(isFid(path), false, path);
});

test("reconcile gives a new directory an id, the folders above first, and a known one keeps its id", () => {
  const map: FolderMap = { [X]: "A" };
  reconcile(map, ["A", "A/b", "C"], []);
  assert.equal(map[X], "A");
  assert.deepEqual(Object.values(map).sort(), ["A", "A/b", "C"]);
  assert.ok(Object.keys(map).every(isFid));
  assert.equal(map[fidFor("C")], "C");
  // nothing changes when nothing did
  const before = { ...map };
  reconcile(map, ["A", "A/b", "C"], []);
  assert.deepEqual(map, before);
});

test("a folder whose notes turned up together in a new one was renamed, and the folders under it follow", () => {
  const map: FolderMap = { [X]: "Work", [Y]: "Work/sub", [Z]: "Work/empty" };
  reconcile(
    map,
    ["Projects", "Projects/sub", "Projects/empty"],
    [
      { folder: "Projects", was: "Work" },
      { folder: "Projects", was: "Work" },
      { folder: "Projects/sub", was: "Work/sub" },
    ],
  );
  assert.deepEqual(map, {
    [X]: "Projects",
    [Y]: "Projects/sub",
    [Z]: "Projects/empty",
  });
});

test("a folder moved under another is a rename too, and the one it moved under keeps its id", () => {
  const map: FolderMap = { [X]: "Work", [Y]: "Archive" };
  reconcile(
    map,
    ["Archive", "Archive/Work"],
    [{ folder: "Archive/Work", was: "Work" }],
  );
  assert.deepEqual(map, { [X]: "Archive/Work", [Y]: "Archive" });
});

test("a case change of a name is a rename", () => {
  const map: FolderMap = { [X]: "work" };
  reconcile(map, ["Work"], [{ folder: "Work", was: "work" }]);
  assert.deepEqual(map, { [X]: "Work" });
});

test("a folder that is gone with nothing moved is deleted, and a new one gets a new id", () => {
  const map: FolderMap = { [X]: "Gone" };
  reconcile(map, ["New"], []);
  assert.equal(X in map, false);
  assert.deepEqual(Object.values(map), ["New"]);
  // where the notes were is not known: no rename
  const unknown: FolderMap = { [X]: "Work" };
  reconcile(unknown, ["Docs"], [{ folder: "Docs", was: undefined }]);
  assert.equal(X in unknown, false);
});

test("notes that went to a folder that already had an id, or that split up, are no rename", () => {
  const merged: FolderMap = { [X]: "Work", [Y]: "Other" };
  reconcile(merged, ["Other"], [{ folder: "Other", was: "Work" }]);
  assert.deepEqual(merged, { [Y]: "Other" });

  const split: FolderMap = { [X]: "Work" };
  reconcile(
    split,
    ["One", "Two"],
    [
      { folder: "One", was: "Work" },
      { folder: "Two", was: "Work" },
    ],
  );
  assert.equal(X in split, false);
  assert.deepEqual(Object.values(split).sort(), ["One", "Two"]);
});

test("the id of a folder that was renamed away is not given to a new folder with the old name", () => {
  const map: FolderMap = { [fidFor("A")]: "Z" };
  reconcile(map, ["A", "Z"], []);
  assert.equal(map[fidFor("A")], "Z"); // still the folder it was
  const a = Object.entries(map).find(([, p]) => p === "A")?.[0] ?? "";
  assert.ok(isFid(a));
  assert.notEqual(a, fidFor("A"));
});

test("two ids for one path: the smaller stands for it", () => {
  assert.equal(ownersOf({ [Y]: "A", [X]: "A" }).get("A"), X);
});

test("a folder with two ids keeps both in the list, and both follow it when it is renamed", () => {
  const map: FolderMap = { [Y]: "Work", [X]: "Work", [Z]: "Work/sub" };
  // both ids are sent, the smaller one is the parent of what is under it
  assert.deepEqual(
    recordsOf(map, new Map()).sort((a, b) => (a.id < b.id ? -1 : 1)),
    [
      { id: X, name: "Work", parent: null },
      { id: Y, name: "Work", parent: null },
      { id: Z, name: "sub", parent: X },
    ],
  );
  reconcile(map, ["Docs", "Docs/sub"], [{ folder: "Docs", was: "Work" }]);
  assert.deepEqual(map, { [X]: "Docs", [Y]: "Docs", [Z]: "Docs/sub" });
});

test("a folder that is a share says so in the list, and only that one", () => {
  const map: FolderMap = { [X]: "A", [Y]: "A/B" };
  const records = recordsOf(map, new Map(), { [X]: "scope-1", other: "nope" });
  assert.deepEqual(
    records.sort((a, b) => (a.id < b.id ? -1 : 1)),
    [
      { id: X, name: "A", parent: null, share: "scope-1" },
      { id: Y, name: "B", parent: X },
    ],
  );
});

test("the list names every folder and points it at its parent, and paths come back from it", () => {
  const map: FolderMap = { [X]: "A", [Y]: "A/B", [Z]: "C" };
  const records = recordsOf(map, new Map([["C", 3]]));
  assert.deepEqual(
    records.sort((a, b) => (a.id < b.id ? -1 : 1)),
    [
      { id: X, name: "A", parent: null },
      { id: Y, name: "B", parent: X },
      { id: Z, name: "C", parent: null, order: 3 },
    ],
  );
  assert.deepEqual(Object.fromEntries(pathsOf(records)), {
    [X]: "A",
    [Y]: "A/B",
    [Z]: "C",
  });
});

test("an entry that would make a bad directory is left out, with what is under it", () => {
  const paths = pathsOf([
    { id: X, name: "Good", parent: null },
    { id: Y, name: "../up", parent: null },
    { id: Z, name: "under bad", parent: Y },
    { id: "f~loop000001", name: "a", parent: "f~loop000002" },
    { id: "f~loop000002", name: "b", parent: "f~loop000001" },
    { id: "f~orphan0001", name: "orphan", parent: "f~nowhere001" },
    { id: "f~dotname001", name: ".hidden", parent: null },
    { id: "Legacy", order: 1 }, // a path of before ids is not an entry with a name
  ]);
  assert.deepEqual(Object.fromEntries(paths), { [X]: "Good" });
  // too deep
  const deep = Array.from({ length: 18 }, (_, i) => ({
    id: `f~deep${String(i).padStart(6, "0")}`,
    name: `d${i}`,
    parent: i === 0 ? null : `f~deep${String(i - 1).padStart(6, "0")}`,
  }));
  assert.equal(pathsOf(deep).size, 16);
});
