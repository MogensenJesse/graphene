// `--check` and `--tools`: what a person or the app sees without an assistant in between.
import assert from "node:assert/strict";
import { mkdirSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import { test } from "vitest";
import { serializeItem } from "../src/lib/fileFormat";
import { joinPath } from "../src/lib/paths";
import { itemFilePath } from "../src/lib/vault/itemPaths";
import type { Item } from "../src/types";
import { checkSetup, listTools } from "./check";
import { withScratchDir } from "./testVault";
import { configFile, NONE_SHARED } from "./vault";

const note = (id: string): Item => ({
  id,
  title: `Note ${id}`,
  folderId: null,
  body: "",
  createdAt: "2026-01-01T00:00:00.000Z",
  updatedAt: "2026-01-02T00:00:00.000Z",
});

/** A vault with two notes, a dot folder and a picture folder that are not content */
const makeVault = (vault: string) => {
  for (const id of ["a", "b"])
    writeFileSync(itemFilePath(vault, note(id)), serializeItem(note(id)));
  mkdirSync(joinPath(vault, ".trash"));
  writeFileSync(joinPath(vault, ".trash", "old.md"), "x");
};

test("--check on a pinned folder says it is readable and how many notes it holds, without a config", async () => {
  await withScratchDir("check", async (vault) => {
    makeVault(vault);
    const report = await checkSetup(["--check", "--vault", vault], {});
    assert.equal(report.ok, true);
    assert.equal(report.config, null);
    assert.equal(report.node, process.version);
    assert.match(report.server, /^\d+\.\d+\.\d+/);
    assert.deepEqual(
      report.vaults.map(({ readable, notes }) => ({ readable, notes })),
      [{ readable: true, notes: 2 }],
    );
    assert.equal(report.error, undefined);
  });
});

test("--check on a folder that is not there is not ok, and says why", async () => {
  await withScratchDir("check-missing", async (dir) => {
    const report = await checkSetup(["--vault", joinPath(dir, "gone")], {});
    assert.equal(report.ok, false);
    assert.equal(report.vaults[0].readable, false);
    assert.match(report.error ?? "", /Cannot read the vault folder/);
  });
});

test("--check follows Graphene's config: the vaults open to assistants, or why there are none", async () => {
  await withScratchDir("check-config", async (appData) => {
    const env = { APPDATA: appData };
    // nothing there yet: Graphene was never opened
    const none = await checkSetup(["--check"], env);
    assert.equal(none.ok, false);
    assert.equal(none.config, configFile(env));
    assert.match(none.error ?? "", /No vault found/);

    await withScratchDir("check-vault", async (vault) => {
      makeVault(vault);
      const file = configFile(env);
      mkdirSync(dirname(file), { recursive: true });
      writeFileSync(
        file,
        JSON.stringify({
          active: vault,
          vaults: [{ path: vault, name: "Notes", assistantAccess: false }],
        }),
      );
      const closed = await checkSetup(["--check"], env);
      assert.equal(closed.ok, false);
      assert.equal(closed.error, NONE_SHARED);

      writeFileSync(
        file,
        JSON.stringify({
          active: vault,
          vaults: [{ path: vault, name: "Notes", assistantAccess: true }],
        }),
      );
      const open = await checkSetup(["--check"], env);
      assert.equal(open.ok, true);
      assert.deepEqual(
        open.vaults.map((v) => [v.name, v.notes]),
        [["Notes", 2]],
      );
    });
  });
});

test("--tools lists every tool with its description", async () => {
  const tools = await listTools();
  const names = tools.map((t) => t.name);
  for (const name of ["list_vaults", "search_notes", "create_note", "add_task"])
    assert.ok(names.includes(name), name);
  assert.equal(new Set(names).size, names.length);
  for (const { name, description } of tools)
    assert.ok(description.length > 10, `${name} has a description`);
});
