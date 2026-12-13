// What the tools say about shares: read from the records the app keeps on this device, never changed.
import assert from "node:assert/strict";
import { mkdirSync, writeFileSync } from "node:fs";
import { test } from "vitest";
import { joinPath } from "../src/lib/paths";
import { createFolder, listFolders } from "./noteTools";
import { listShares } from "./shareTools";
import { listTaskLists } from "./taskTools";
import { withScratchDir } from "./testVault";

const record = (scope: string, extra: Record<string, unknown>) => ({
  v: 1,
  scope,
  name: "Trip",
  role: "owner",
  user: "me",
  state: { scope, cursor: 0, docs: {} },
  ...extra,
});

function write(vault: string, scope: string, content: unknown) {
  const dir = joinPath(vault, ".graphene", "shares");
  mkdirSync(dir, { recursive: true });
  writeFileSync(
    joinPath(dir, `${scope}.json`),
    typeof content === "string" ? content : JSON.stringify(content),
  );
}

test("a vault with no shares lists none", () =>
  withScratchDir("share", async (vault) => {
    assert.deepEqual(await listShares(vault), { shares: [] });
    await createFolder(vault, { path: "Plans" });
    assert.deepEqual((await listFolders(vault)).folders, [
      { path: "Plans", notes: 0 },
    ]);
  }));

test("shares are listed, and the folders and lists in them are marked", () =>
  withScratchDir("share", async (vault) => {
    write(
      vault,
      "scope-one",
      record("scope-one", { root: "Trips", name: "Spain" }),
    );
    write(
      vault,
      "scope-two",
      record("scope-two", {
        list: "tasks",
        name: "Groceries",
        role: "editor",
        from: "anna",
      }),
    );
    write(vault, "broken", "{ not json");
    write(
      vault,
      "scope-bad",
      record("scope-bad", { name: "Neither folder nor list" }),
    );
    for (const p of ["Trips", "Trips/Spain", "Trips2", "Plans"])
      await createFolder(vault, { path: p });

    const { shares } = await listShares(vault);
    assert.deepEqual(
      shares.sort((a, b) => a.name.localeCompare(b.name)),
      [
        {
          kind: "task_list",
          name: "Groceries",
          list: "Tasks",
          role: "editor",
          shared_by: "anna",
        },
        { kind: "folder", name: "Spain", folder: "Trips", role: "owner" },
      ],
    );

    const folders = (await listFolders(vault)).folders;
    assert.deepEqual(
      folders.map((f) => [f.path, "shared" in f]),
      [
        ["Plans", false],
        ["Trips", true],
        ["Trips/Spain", true], // inside a shared folder
        ["Trips2", false], // a name that only starts the same way
      ],
    );
    const lists = (await listTaskLists(vault)).lists;
    assert.equal("shared" in lists[0], true);
  }));

test("a share of one note is listed as a note", () =>
  withScratchDir("share", async (vault) => {
    write(
      vault,
      "scope-note",
      record("scope-note", { note: "abc123", name: "Plan", place: "From Ann" }),
    );
    write(
      vault,
      "scope-two-things",
      record("scope-two-things", { note: "abc123", root: "Trips" }),
    );
    const { shares } = await listShares(vault);
    assert.deepEqual(shares, [
      { kind: "note", name: "Plan", note: "abc123", role: "owner" },
    ]);
  }));
