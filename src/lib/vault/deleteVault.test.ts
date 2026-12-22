// Deleting a vault never deletes a file that is not Graphene's: over a disk in memory with the rules of the fs plugin (a folder that is not
// empty is only removed with `recursive`).
import assert from "node:assert/strict";
import { beforeEach, test, vi } from "vitest";

const V = "D:/Vault";
const h = vi.hoisted(() => ({
  files: new Set<string>(),
  notes: [] as string[],
  links: new Set<string>(),
}));

const inside = (dir: string) =>
  [...h.files].filter((f) => f.startsWith(`${dir}/`));

vi.mock("@tauri-apps/plugin-fs", () => ({
  readDir: async (dir: string) => {
    const names = new Map<string, boolean>();
    for (const f of inside(dir)) {
      const [name, ...rest] = f.slice(dir.length + 1).split("/");
      names.set(name, rest.length > 0);
    }
    return [...names].map(([name, isDirectory]) => ({
      name,
      isDirectory,
      isFile: !isDirectory,
      isSymlink: h.links.has(`${dir}/${name}`),
    }));
  },
  remove: async (path: string, options?: { recursive?: boolean }) => {
    if (inside(path).length > 0 && !options?.recursive)
      throw new Error("the folder is not empty");
    for (const f of inside(path)) h.files.delete(f);
    h.files.delete(path);
  },
}));
vi.mock("./vaultScan", () => ({
  scanVault: async () => ({ notes: h.notes.map((path) => ({ path })) }),
}));

const { deleteVaultFolder } = await import("./deleteVault");

const OURS = [
  "a-n1.md",
  "Plans/b-n2.md",
  "Plans/Deep/c-n3.md",
  "attachments/AbCdEfGh12.png",
  ".trash/old-n4.md",
  ".tasks/index.json",
  ".graphene/sync.json",
  ".folder-order.json",
];
beforeEach(() => {
  h.links.clear();
  h.notes = OURS.filter((f) => f.endsWith(".md") && !f.startsWith("."));
  h.files = new Set(OURS.map((f) => `${V}/${f}`));
});

test("a vault that holds only Graphene's files goes with its folder", async () => {
  h.files.add(`${V}/desktop.ini`);
  assert.equal(await deleteVaultFolder(V), "erased");
  assert.deepEqual([...h.files], []);
});

test("every other file stays where it is, and so does the folder it is in", async () => {
  const theirs = [
    "budget.xlsx",
    "readme.md", // no note of ours: the scan does not list it
    "Plans/Deep/drawing.svg",
    "attachments/holiday photo.png",
    ".git/HEAD",
    ".obsidian/app.json",
    "src/.graphene/sync.json", // only the one at the top is ours
  ];
  for (const f of theirs) h.files.add(`${V}/${f}`);
  assert.equal(await deleteVaultFolder(V), "kept");
  assert.deepEqual([...h.files].sort(), theirs.map((f) => `${V}/${f}`).sort());
});

test("a link to another folder is not followed", async () => {
  h.files.add(`${V}/Shortcut/a-n1.md`);
  h.links.add(`${V}/Shortcut`);
  assert.equal(await deleteVaultFolder(V), "kept");
  assert.deepEqual([...h.files], [`${V}/Shortcut/a-n1.md`]);
});
