// Pictures through the tools: added as base64, linked from a note, handed back by file name.
import assert from "node:assert/strict";
import { existsSync, mkdirSync, readdirSync, writeFileSync } from "node:fs";
import { test } from "vitest";
import { serializeItem } from "../src/lib/fileFormat";
import { joinPath } from "../src/lib/paths";
import { itemFilePath } from "../src/lib/vault/itemPaths";
import type { Item } from "../src/types";
import { readNote } from "./noteTools";
import { addPicture, MAX_PICTURE_BYTES, readPicture } from "./pictureTools";
import { withScratchDir } from "./testVault";

const PNG = Buffer.concat([
  Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
  Buffer.alloc(16, 7),
]);
const JPG = Buffer.concat([
  Buffer.from([0xff, 0xd8, 0xff, 0xe0]),
  Buffer.alloc(16),
]);
const GIF = Buffer.concat([Buffer.from("GIF89a"), Buffer.alloc(16)]);
const WEBP = Buffer.concat([
  Buffer.from("RIFF"),
  Buffer.alloc(4),
  Buffer.from("WEBP"),
  Buffer.alloc(8),
]);

const note = (id: string, folderId: string | null, body: string): Item => ({
  id,
  title: "Trip",
  folderId,
  body,
  createdAt: "2026-01-01T00:00:00.000Z",
  updatedAt: "2026-01-02T00:00:00.000Z",
});

function put(vault: string, item: Item) {
  const path = itemFilePath(vault, item);
  mkdirSync(path.slice(0, path.lastIndexOf("/")), { recursive: true });
  writeFileSync(path, serializeItem(item));
}

const pictures = (vault: string) => {
  const dir = joinPath(vault, "attachments");
  return existsSync(dir) ? readdirSync(dir) : [];
};

test("a picture is saved and linked at the end of a note, with the ../ count of the note's folder", () =>
  withScratchDir("pic", async (vault) => {
    put(vault, note("n1", "A/B", "Day one"));
    const added = await addPicture(vault, {
      data: PNG.toString("base64"),
      note: "n1",
      alt: "the [beach]\nat dusk",
    });
    assert.match(added.file, /^[\w-]{10}\.png$/); // the name the app gives its own pictures
    assert.equal(added.note, "n1");
    assert.equal(
      added.markdown,
      `![the beach at dusk](../../attachments/${added.file})`,
    );
    assert.equal(
      (await readNote(vault, { id: "n1" })).body,
      `Day one\n${added.markdown}`,
    );
    assert.deepEqual(pictures(vault), [added.file]); // no temp file is left

    // and it can be looked at, by name or by the link as the note has it
    const byName = await readPicture(vault, { file: added.file });
    assert.equal(byName.mimeType, "image/png");
    assert.equal(byName.bytes, PNG.length);
    assert.equal(byName.data, PNG.toString("base64"));
    const byLink = await readPicture(vault, {
      file: `../../attachments/${added.file}`,
    });
    assert.equal(byLink.file, added.file);
  }));

test("without a note the answer carries the markdown for a note outside any folder", () =>
  withScratchDir("pic", async (vault) => {
    const added = await addPicture(vault, {
      data: `data:image/jpeg;base64,${JPG.toString("base64")}`,
    });
    assert.match(added.file, /\.jpg$/);
    assert.equal(added.note, null);
    assert.equal(added.markdown, `![](attachments/${added.file})`);
  }));

test("the kind comes from the bytes, not from a claim: PNG, JPEG, GIF and WebP only", () =>
  withScratchDir("pic", async (vault) => {
    for (const [bytes, ext] of [
      [PNG, "png"],
      [JPG, "jpg"],
      [GIF, "gif"],
      [WEBP, "webp"],
    ] as const)
      assert.match(
        (await addPicture(vault, { data: bytes.toString("base64") })).file,
        new RegExp(`\\.${ext}$`),
      );

    const svg = Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"></svg>');
    await assert.rejects(
      addPicture(vault, { data: svg.toString("base64") }),
      /not a PNG, JPEG, GIF or WebP/,
    );
    await assert.rejects(
      addPicture(vault, { data: "not base64 at all!" }),
      /base64/,
    );
    assert.equal(pictures(vault).length, 4);
  }));

test("too big a picture, and a note that does not exist, leave nothing behind", () =>
  withScratchDir("pic", async (vault) => {
    const big = Buffer.concat([PNG, Buffer.alloc(MAX_PICTURE_BYTES)]);
    await assert.rejects(
      addPicture(vault, { data: big.toString("base64") }),
      /MB/,
    );
    await assert.rejects(
      addPicture(vault, { data: PNG.toString("base64"), note: "nope" }),
      /No note with id/,
    );
    assert.deepEqual(pictures(vault), []);
  }));

test("a picture is read by file name only: no path leads out of attachments", () =>
  withScratchDir("pic", async (vault) => {
    mkdirSync(joinPath(vault, "attachments"));
    writeFileSync(joinPath(vault, "secret.png"), PNG);
    writeFileSync(joinPath(vault, "attachments", "ok.png"), PNG);
    writeFileSync(joinPath(vault, "attachments", "doc.svg"), "<svg/>");
    writeFileSync(joinPath(vault, "attachments", ".hidden.png"), PNG);

    assert.equal(
      (await readPicture(vault, { file: "ok.png" })).bytes,
      PNG.length,
    );
    // a path is cut to its file name, which is then looked for in attachments
    await assert.rejects(
      readPicture(vault, { file: "../secret.png" }),
      /no picture "secret.png"/,
    );
    await assert.rejects(
      readPicture(vault, { file: "..\\..\\secret.png" }),
      /no picture "secret.png"/,
    );
    await assert.rejects(
      readPicture(vault, { file: "doc.svg" }),
      /Only PNG, JPEG, GIF and WebP/,
    );
    await assert.rejects(
      readPicture(vault, { file: "notes.md" }),
      /Only PNG, JPEG, GIF and WebP/,
    );
    await assert.rejects(
      readPicture(vault, { file: ".hidden.png" }),
      /not a picture's file name/,
    );
    await assert.rejects(
      readPicture(vault, { file: ".." }),
      /not a picture's file name/,
    );
    await assert.rejects(
      readPicture(vault, { file: "gone.png" }),
      /no picture "gone.png"/,
    );
  }));
