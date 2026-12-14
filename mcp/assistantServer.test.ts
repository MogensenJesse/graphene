// The new tools spoken to through the protocol, as an assistant would: what the schemas accept and what comes back.
import assert from "node:assert/strict";
import { mkdirSync, readdirSync, writeFileSync } from "node:fs";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { test } from "vitest";
import { serializeItem } from "../src/lib/fileFormat";
import { joinPath } from "../src/lib/paths";
import { itemFilePath } from "../src/lib/vault/itemPaths";
import type { Item } from "../src/types";
import { createServer } from "./server";
import { withScratchDir } from "./testVault";

const note = (id: string, title: string, folderId: string | null): Item => ({
  id,
  title,
  folderId,
  body: "text\n",
  createdAt: "2026-01-01T00:00:00.000Z",
  updatedAt: "2026-01-02T00:00:00.000Z",
});

const PNG = Buffer.concat([
  Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
  Buffer.alloc(16, 3),
]);

async function withClient(run: (call: Call, vault: string) => Promise<void>) {
  await withScratchDir("assistant", async (vault) => {
    for (const n of [
      note("a", "Alpha", "F"),
      note("b", "Beta", "F"),
      note("c", "Gamma", "F"),
    ]) {
      const path = itemFilePath(vault, n);
      mkdirSync(path.slice(0, path.lastIndexOf("/")), { recursive: true });
      writeFileSync(path, serializeItem(n));
    }
    const [clientSide, serverSide] = InMemoryTransport.createLinkedPair();
    await createServer(vault).connect(serverSide);
    const client = new Client({ name: "test", version: "0" });
    await client.connect(clientSide);
    const call: Call = (name, args) =>
      client.callTool({ name, arguments: args }) as Promise<Reply>;
    try {
      await run(call, vault);
    } finally {
      await client.close();
    }
  });
}

interface Reply {
  isError?: boolean;
  content: { type: string; text?: string; data?: string; mimeType?: string }[];
}
type Call = (name: string, args: Record<string, unknown>) => Promise<Reply>;
const json = (r: Reply) => JSON.parse(r.content[0].text ?? "null");

test("set_order and rename_note through the protocol", () =>
  withClient(async (call) => {
    const ordered = await call("set_order", {
      kind: "notes",
      parent: "F",
      ids: ["c"],
    });
    assert.deepEqual(json(ordered).first, ["c"]);
    const bad = await call("set_order", {
      kind: "notes",
      parent: "F",
      ids: ["nope"],
    });
    assert.equal(bad.isError, true);
    assert.match(bad.content[0].text ?? "", /Not among the notes of "F"/);
    const wrongKind = await call("set_order", { kind: "pages", ids: ["a"] });
    assert.equal(wrongKind.isError, true);

    assert.equal(
      json(await call("rename_note", { id: "a", title: "Alpha two" })).title,
      "Alpha two",
    );
  }));

test("move_folder says it cannot move a folder to where it already is", () =>
  withClient(async (call) => {
    const same = await call("move_folder", { path: "F" });
    assert.equal(same.isError, true);
    assert.match(same.content[0].text ?? "", /already there/);
    const made = await call("create_folder", { path: "Archive" });
    assert.equal(made.isError, undefined);
    assert.equal(
      json(await call("move_folder", { path: "F", into: "Archive" })).path,
      "Archive/F",
    );
    assert.equal(json(await call("list_folders", {})).folders.length, 2);
  }));

test("add_picture and read_picture: bytes in, an image content block out", () =>
  withClient(async (call, vault) => {
    const added = json(
      await call("add_picture", {
        data: PNG.toString("base64"),
        note: "b",
        alt: "logo",
      }),
    );
    assert.match(
      added.markdown,
      /^!\[logo\]\(\.\.\/attachments\/[\w-]{10}\.png\)$/,
    );
    assert.equal(readdirSync(joinPath(vault, "attachments")).length, 1);

    const shown = await call("read_picture", { file: added.file });
    assert.equal(shown.content[0].type, "image");
    assert.equal(shown.content[0].mimeType, "image/png");
    assert.equal(shown.content[0].data, PNG.toString("base64"));
    assert.equal(json({ content: [shown.content[1]] }).bytes, PNG.length);

    const refused = await call("read_picture", { file: "../../outside.png" });
    assert.equal(refused.isError, true);
  }));

test("update_task_list takes a colour from the app's palette only; list_shares answers with no shares", () =>
  withClient(async (call) => {
    await call("create_task_list", { name: "Home" });
    assert.equal(
      json(await call("update_task_list", { list: "Home", color: "blue" }))
        .color,
      "blue",
    );
    const pink = await call("update_task_list", {
      list: "Home",
      color: "pink",
    });
    assert.equal(pink.isError, true);
    assert.deepEqual(json(await call("list_shares", {})), {
      vault: json(await call("list_vaults", {})).vaults[0].name,
      shares: [],
    });
  }));
