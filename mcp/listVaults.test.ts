// list_vaults tells an assistant whether a vault is synced, and passes on a notice when this connection is older than the app.
import assert from "node:assert/strict";
import { mkdirSync, writeFileSync } from "node:fs";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { test } from "vitest";
import pkg from "../package.json";
import { joinPath } from "../src/lib/paths";
import { createServer } from "./server";
import { withScratchDir } from "./testVault";

interface Listed {
  vaults: { name: string; active: boolean; synced: boolean }[];
  notice?: string;
}

/** What list_vaults answers for one vault at `path`, when the app that wrote the config was `appVersion`. */
async function listVaults(path: string, appVersion?: string): Promise<Listed> {
  const [clientSide, serverSide] = InMemoryTransport.createLinkedPair();
  const client = new Client({ name: "test", version: "0" });
  await createServer(async () => ({
    vaults: [{ name: "Home", path }],
    active: "Home",
    appVersion,
  })).connect(serverSide);
  await client.connect(clientSide);
  const result = await client.callTool({ name: "list_vaults", arguments: {} });
  await client.close();
  return JSON.parse((result.content as { text: string }[])[0].text);
}

test("a vault is synced when the app wrote a sync state for it", async () => {
  await withScratchDir("synced", async (vault) => {
    assert.equal((await listVaults(vault)).vaults[0].synced, false); // no .graphene folder

    mkdirSync(joinPath(vault, ".graphene"));
    writeFileSync(joinPath(vault, ".graphene", "sync.json"), "not json");
    assert.equal((await listVaults(vault)).vaults[0].synced, false);

    writeFileSync(
      joinPath(vault, ".graphene", "sync.json"),
      JSON.stringify({ version: 1, scope: "s1", cursor: 0, docs: {} }),
    );
    assert.deepEqual((await listVaults(vault)).vaults, [
      { name: "Home", active: true, synced: true },
    ]);
  });
});

test("a notice appears only when the app that wrote the config is newer than this server", async () => {
  await withScratchDir("notice", async (vault) => {
    const [major] = pkg.version.split(".");
    const newer = `${Number(major) + 1}.0.0`;
    const notice = (await listVaults(vault, newer)).notice ?? "";
    assert.ok(notice.includes(newer) && notice.includes(pkg.version), notice);
    assert.match(notice, /Settings, AI assistants/);

    for (const app of [pkg.version, "0.0.1", undefined])
      assert.equal(
        (await listVaults(vault, app)).notice,
        undefined,
        String(app),
      );
  });
});
