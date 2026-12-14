// Retitling and moving notes and folders, and putting things first: the tools an assistant uses to tidy a vault.
import assert from "node:assert/strict";
import {
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  writeFileSync,
} from "node:fs";
import { test } from "vitest";
import { serializeItem } from "../src/lib/fileFormat";
import { joinPath } from "../src/lib/paths";
import { FOLDER_ORDER_FILE, itemFilePath } from "../src/lib/vault/itemPaths";
import type { Item } from "../src/types";
import {
  createFolder,
  moveFolder,
  moveNote,
  orderFolders,
  orderNotes,
  readNote,
  renameNote,
} from "./noteTools";
import { withScratchDir } from "./testVault";

const note = (
  id: string,
  title: string,
  folderId: string | null,
  body: string,
  order?: number,
): Item => ({
  id,
  title,
  folderId,
  body,
  createdAt: "2026-01-01T00:00:00.000Z",
  updatedAt: "2026-01-02T00:00:00.000Z",
  ...(order === undefined ? {} : { order }),
});

/** Writes a note where the app would. */
function put(vault: string, item: Item) {
  const path = itemFilePath(vault, item);
  mkdirSync(path.slice(0, path.lastIndexOf("/")), { recursive: true });
  writeFileSync(path, serializeItem(item));
}

const text = (vault: string, item: Item) =>
  readFileSync(itemFilePath(vault, item), "utf8");

test("a note is retitled: the file follows the title and nothing is copied", () =>
  withScratchDir("org", async (vault) => {
    put(vault, note("a1", "Old name", "Work", "text\n"));
    const renamed = await renameNote(vault, { id: "a1", title: "New\nname" });
    assert.equal(renamed.title, "New name"); // one line, like every title
    assert.deepEqual(readdirSync(joinPath(vault, "Work")), ["new-name-a1.md"]);
    const read = await readNote(vault, { id: "a1" });
    assert.equal(read.title, "New name");
    assert.equal(read.body, "text\n");
    assert.equal(read.folder, "Work");
    assert.notEqual(read.updated, "2026-01-02T00:00:00.000Z");

    // the same title again changes nothing
    const again = await renameNote(vault, { id: "a1", title: "New name" });
    assert.equal(again.title, "New name");
    await assert.rejects(
      renameNote(vault, { id: "a1", title: " \n " }),
      /needs a title/,
    );
    await assert.rejects(
      renameNote(vault, { id: "zz", title: "x" }),
      /No note with id/,
    );
    assert.deepEqual(readdirSync(joinPath(vault, "Work")), ["new-name-a1.md"]);
  }));

test("moving a note keeps its picture links right and drops its rank, as the app does; staying put keeps the rank", () =>
  withScratchDir("org", async (vault) => {
    put(vault, note("m1", "Pic", "A/B", "![](../../attachments/x.png)\n", 5));
    await moveNote(vault, { id: "m1", folder: null });
    assert.equal(
      (await readNote(vault, { id: "m1" })).body,
      "![](attachments/x.png)\n",
    );
    assert.doesNotMatch(text(vault, note("m1", "Pic", null, "")), /\norder:/);

    put(vault, note("m2", "Ranked", "A", "x\n", 7));
    await moveNote(vault, { id: "m2", folder: "A" });
    assert.match(text(vault, note("m2", "Ranked", "A", "")), /\norder: 7\n/);

    await moveNote(vault, { id: "m1", folder: "A/B/C" });
    assert.equal(
      (await readNote(vault, { id: "m1" })).body,
      "![](../../../attachments/x.png)\n",
    );
  }));

test("a folder moves with its notes: their picture links get the new depth, its own rank goes, the ranks inside stay", () =>
  withScratchDir("org", async (vault) => {
    put(
      vault,
      note("n1", "One", "Projects/Old", "![](../../attachments/p.png)\n"),
    );
    put(
      vault,
      note(
        "n2",
        "Two",
        "Projects/Old/Deep",
        "![](../../../attachments/q.png)\n",
      ),
    );
    put(vault, note("n3", "Plain", "Projects/Old", "no picture\n"));
    await createFolder(vault, { path: "Archive" });
    writeFileSync(
      joinPath(vault, FOLDER_ORDER_FILE),
      JSON.stringify({
        "Projects/Old": 2048,
        "Projects/Old/Deep": 1024,
        Archive: 1,
      }),
    );

    // to the top level: one level less
    assert.deepEqual(await moveFolder(vault, { path: "Projects/Old" }), {
      path: "Old",
    });
    assert.equal(existsSync(joinPath(vault, "Projects/Old")), false);
    assert.equal((await readNote(vault, { id: "n1" })).folder, "Old");
    assert.equal(
      (await readNote(vault, { id: "n1" })).body,
      "![](../attachments/p.png)\n",
    );
    assert.equal(
      (await readNote(vault, { id: "n2" })).body,
      "![](../../attachments/q.png)\n",
    );
    assert.equal((await readNote(vault, { id: "n3" })).body, "no picture\n");
    assert.deepEqual(
      JSON.parse(readFileSync(joinPath(vault, FOLDER_ORDER_FILE), "utf8")),
      { "Old/Deep": 1024, Archive: 1 },
    );

    // into another folder: one level more again
    assert.deepEqual(
      await moveFolder(vault, { path: "old", into: "archive" }),
      {
        path: "Archive/Old",
      },
    );
    assert.equal(
      (await readNote(vault, { id: "n1" })).body,
      "![](../../attachments/p.png)\n",
    );
  }));

test("a folder that cannot move says why and stays", () =>
  withScratchDir("org", async (vault) => {
    await createFolder(vault, { path: "Archive/Old" });
    await createFolder(vault, { path: "Old" });
    await assert.rejects(moveFolder(vault, { path: "Nope" }), /no folder/);
    await assert.rejects(
      moveFolder(vault, { path: "Old", into: "Missing" }),
      /no folder "Missing" to move it into/,
    );
    await assert.rejects(
      moveFolder(vault, { path: "Archive", into: "Archive/Old" }),
      /cannot move there/, // into a folder inside itself
    );
    await assert.rejects(
      moveFolder(vault, { path: "Old", into: "Archive" }),
      /cannot move there/, // "Archive" has an "Old" already
    );
    await assert.rejects(
      moveFolder(vault, { path: "Archive/Old" }),
      /cannot move there/, // top level has an "Old" already
    );
    await assert.rejects(
      moveFolder(vault, { path: "Old", into: "../x" }),
      /not a usable folder path/,
    );
    assert.deepEqual(readdirSync(vault).sort(), ["Archive", "Old"]);
  }));

const orderOf = (vault: string, item: Item) =>
  /\norder: (\S+)\n/.exec(text(vault, item))?.[1];

test("notes named go first in their order; the others are not written, and the same call again changes nothing", () =>
  withScratchDir("org", async (vault) => {
    const a = note("a", "A", "F", "a\n", 10);
    const b = note("b", "B", "F", "b\n", 20);
    put(vault, a);
    put(vault, b);
    put(vault, note("c", "C", "F", "c\n"));
    put(vault, note("d", "D", "F", "d\n"));
    put(vault, note("o", "Other folder", "G", "o\n"));
    const aBefore = text(vault, a);

    const done = await orderNotes(vault, { folder: "F", ids: ["d", "c"] });
    assert.deepEqual(done, { folder: "F", first: ["d", "c"], changed: 2 });
    const d = Number(orderOf(vault, note("d", "D", "F", "")));
    const c = Number(orderOf(vault, note("c", "C", "F", "")));
    assert.ok(
      d < c && c < 10,
      "d, then c, ahead of the lowest rank of the rest",
    );
    assert.equal(text(vault, a), aBefore); // a note not named is not touched
    assert.equal(orderOf(vault, note("o", "Other folder", "G", "")), undefined);

    assert.equal(
      (await orderNotes(vault, { folder: "f", ids: ["d", "c"] })).changed, // folder in any case
      0,
    );

    await assert.rejects(
      orderNotes(vault, { folder: "F", ids: ["o"] }),
      /Not among the notes of "F": o/,
    );
    await assert.rejects(
      orderNotes(vault, { folder: "F", ids: ["a", "a"] }),
      /Name each one once/,
    );
    await assert.rejects(
      orderNotes(vault, { folder: "Nope", ids: ["a"] }),
      /no folder "Nope"/,
    );
  }));

test("with no ranks yet the notes named get the first ranks and the rest stay unranked", () =>
  withScratchDir("org", async (vault) => {
    put(vault, note("x", "X", null, "x\n"));
    put(vault, note("y", "Y", null, "y\n"));
    put(vault, note("z", "Z", null, "z\n"));
    await orderNotes(vault, { ids: ["y"] });
    assert.equal(orderOf(vault, note("y", "Y", null, "")), "1024");
    assert.equal(orderOf(vault, note("x", "X", null, "")), undefined);
  }));

test("folders go first among their siblings through .folder-order.json, which keeps what it held", () =>
  withScratchDir("org", async (vault) => {
    for (const p of ["A", "B", "C", "P/x", "P/y"])
      await createFolder(vault, { path: p });
    const file = joinPath(vault, FOLDER_ORDER_FILE);
    writeFileSync(file, JSON.stringify({ A: 5 }));

    const done = await orderFolders(vault, { ids: ["c", "B"] });
    assert.deepEqual(done, { parent: null, first: ["C", "B"], changed: 2 });
    const ranks = JSON.parse(readFileSync(file, "utf8"));
    assert.equal(ranks.A, 5);
    assert.ok(ranks.C < ranks.B && ranks.B < 5);
    assert.equal((await orderFolders(vault, { ids: ["C", "B"] })).changed, 0);

    await orderFolders(vault, { parent: "P", ids: ["P/y"] });
    assert.equal(JSON.parse(readFileSync(file, "utf8"))["P/y"], 1024);

    await assert.rejects(
      orderFolders(vault, { ids: ["P/x"] }),
      /Not among the top-level folders: P\/x/,
    );
    await assert.rejects(
      orderFolders(vault, { ids: ["Nope"] }),
      /no folder "Nope"/,
    );
  }));
