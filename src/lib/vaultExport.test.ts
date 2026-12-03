// src/lib/vaultExport.test.ts
// The computer's side of the zip export (the phone's is MainActivity's): nothing is written when the dialog is cancelled, the file is
// started over and then appended to, and a failure removes the half zip.
import assert from "node:assert/strict";
import { strToU8, unzipSync } from "fflate";
import { beforeEach, test, vi } from "vitest";

const h = vi.hoisted(() => ({
  target: null as string | null,
  writes: [] as { path: string; data: Uint8Array; append: boolean }[],
  removed: [] as string[],
  readFails: false,
}));

vi.mock("@tauri-apps/plugin-dialog", () => ({ save: async () => h.target }));
vi.mock("@tauri-apps/api/path", () => ({
  appDataDir: async () => "/app",
  join: async (...p: string[]) => p.join("/"),
}));
vi.mock("@tauri-apps/plugin-fs", () => ({
  readDir: async () => [
    { name: "a.md", isDirectory: false, isFile: true, isSymlink: false },
  ],
  readFile: async () => {
    if (h.readFails) throw new Error("denied");
    return strToU8("hello");
  },
  writeFile: async (
    path: string,
    data: Uint8Array,
    options?: { append?: boolean },
  ) => {
    h.writes.push({ path, data, append: options?.append === true });
  },
  remove: async (path: string) => {
    h.removed.push(path);
  },
}));

const { exportVault } = await import("./vaultExport");

beforeEach(() => {
  h.target = "D:/backup/Notes.zip";
  h.writes = [];
  h.removed = [];
  h.readFails = false;
});

test("a cancelled dialog writes nothing", async () => {
  h.target = null;
  assert.equal(await exportVault({ name: "Notes", path: "/v" }), "cancelled");
  assert.deepEqual(h.writes, []);
});

test("the file is started over, then appended to, and holds the vault", async () => {
  assert.equal(await exportVault({ name: "Notes", path: "/v" }), "saved");
  assert.equal(h.writes[0].append, false);
  assert.equal(h.writes[0].data.length, 0);
  assert.ok(h.writes.slice(1).every((w) => w.append));
  const all = new Uint8Array(h.writes.reduce((n, w) => n + w.data.length, 0));
  let at = 0;
  for (const w of h.writes) {
    all.set(w.data, at);
    at += w.data.length;
  }
  assert.deepEqual(Object.keys(unzipSync(all)), ["a.md"]);
  assert.deepEqual(h.removed, []);
});

test("a failure removes the half zip and is not hidden", async () => {
  h.readFails = true;
  await assert.rejects(exportVault({ name: "Notes", path: "/v" }), /denied/);
  assert.deepEqual(h.removed, ["D:/backup/Notes.zip"]);
});
