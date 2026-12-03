// src/lib/vaultZip.test.ts
// The zip of a vault: what goes in (everything but the device's own state and temp files), what comes out when unzipped, and that a
// file that cannot be read stops it.
import assert from "node:assert/strict";
import { strFromU8, strToU8, unzipSync } from "fflate";
import { test } from "vitest";
import { type ZipSource, zipFileName, zipVault } from "./vaultZip";

type Node = string | Uint8Array | "link" | Node[] | { [name: string]: Node };

/** A fake disk: a folder is an object, a file a string or bytes. */
function fakeDisk(tree: { [name: string]: Node }, broken?: string): ZipSource {
  const at = (path: string) => {
    let node: unknown = tree;
    for (const part of path.split("/").slice(2)) {
      node = (node as Record<string, unknown>)[part];
    }
    return node;
  };
  return {
    async list(dir) {
      const node = at(dir) as Record<string, unknown>;
      return Object.entries(node).map(([name, v]) => ({
        name,
        kind:
          v === "link"
            ? "other"
            : typeof v === "object" && !(v instanceof Uint8Array)
              ? "dir"
              : "file",
      }));
    },
    async read(path) {
      if (path === broken) throw new Error("denied");
      const v = at(path);
      return typeof v === "string" ? strToU8(v) : (v as Uint8Array);
    },
  };
}

async function zipped(disk: ZipSource) {
  const chunks: Uint8Array[] = [];
  const files = await zipVault("/v", disk, async (c) => {
    chunks.push(c);
  });
  const all = new Uint8Array(chunks.reduce((n, c) => n + c.length, 0));
  let o = 0;
  for (const c of chunks) {
    all.set(c, o);
    o += c.length;
  }
  return { files, calls: chunks.length, zip: unzipSync(all) };
}

const vault = {
  "Plan-abc.md": "---\nid: abc\n---\nHello",
  "Ünïcode ✓-def.md": "text",
  Work: { "Spec-ghi.md": "spec", Empty: {} },
  ".tasks": { "index.json": '{"version":1}' },
  ".trash": { "Old-jkl.md": "old" },
  attachments: { "Pic01.png": new Uint8Array([137, 80, 78, 71, 0, 255]) },
  ".graphene": { "sync.json": "{}", "vault.json": '{"id":"x"}' },
  ".Plan-abc.md.tmp": "half",
  "Pic02.png.tmp": "half",
  link: "link" as Node,
};

test("a vault zips as it is on disk, without the sync state, temp files and links", async () => {
  const { files, zip } = await zipped(fakeDisk(vault));
  assert.equal(files, 6);
  assert.deepEqual(
    Object.keys(zip).sort(),
    [
      ".tasks/",
      ".tasks/index.json",
      ".trash/",
      ".trash/Old-jkl.md",
      "Plan-abc.md",
      "Work/",
      "Work/Empty/",
      "Work/Spec-ghi.md",
      "attachments/",
      "attachments/Pic01.png",
      "Ünïcode ✓-def.md",
    ].sort(),
  );
  assert.equal(strFromU8(zip["Plan-abc.md"]), "---\nid: abc\n---\nHello");
  assert.deepEqual(
    [...zip["attachments/Pic01.png"]],
    [137, 80, 78, 71, 0, 255],
  );
});

test("the file goes out one file at a time, not as one block", async () => {
  const { files, calls } = await zipped(fakeDisk(vault));
  assert.ok(calls >= files, `${calls} writes for ${files} files`);
});

test("a vault with nothing in it is a valid, empty zip", async () => {
  const { files, zip } = await zipped(fakeDisk({}));
  assert.equal(files, 0);
  assert.deepEqual(Object.keys(zip), []);
});

test("a file that cannot be read stops the export", async () => {
  await assert.rejects(
    zipVault("/v", fakeDisk(vault, "/v/Plan-abc.md"), async () => {}),
    /denied/,
  );
});

test("a write that fails stops the export", async () => {
  await assert.rejects(
    zipVault("/v", fakeDisk(vault), async () => {
      throw new Error("disk full");
    }),
    /disk full/,
  );
});

test("the zip's name has the vault's name and the day, and nothing a file name cannot hold", () => {
  const day = new Date(2026, 11, 3);
  assert.equal(zipFileName("Notes", day), "Notes-2026-12-03.zip");
  assert.equal(zipFileName('Work: "a/b"?', day), "Work- -a-b--2026-12-03.zip");
  assert.equal(zipFileName("a\\b", day), "a-b-2026-12-03.zip");
  assert.equal(zipFileName("  ", day), "vault-2026-12-03.zip");
});
