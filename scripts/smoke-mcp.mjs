// Starts the built MCP server (dist-mcp/graphene-mcp.mjs) with plain node, the way an assistant does, and uses it on a scratch vault:
// the tools it lists are the ones the extension's manifest names, and a note can be made, found, renamed, read and appended to.
// Needs `npm run build:mcp` (and `npm run pack:mcpb` for the manifest check). Run as `npm run test:mcp-bundle`.
// Exits 1 with the first thing that was wrong.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";

const SERVER = "dist-mcp/graphene-mcp.mjs";
const MANIFEST = "dist-mcp/mcpb/manifest.json";
const { version } = JSON.parse(readFileSync("package.json", "utf8"));

assert.ok(
  existsSync(SERVER),
  `${SERVER} is missing: run npm run build:mcp first`,
);
const vault = mkdtempSync(join(tmpdir(), "graphene-smoke-"));

const run = (...args) =>
  execFileSync(process.execPath, [SERVER, ...args], { encoding: "utf8" });

const client = new Client({ name: "graphene-smoke", version: "0.0.0" });
try {
  console.log(`node ${process.version}, graphene-mcp ${version}`);

  // The flags that print and exit
  assert.equal(run("--version").trim(), version, "--version");
  const listed = JSON.parse(run("--tools"));
  const check = JSON.parse(run("--check", "--vault", vault));
  assert.equal(check.ok, true, "--check on the scratch vault");
  assert.equal(check.server, version);
  assert.equal(check.node, process.version);

  // The protocol over stdio, as an assistant speaks it
  await client.connect(
    new StdioClientTransport({
      command: process.execPath,
      args: [SERVER, "--vault", vault],
      stderr: "ignore",
    }),
  );
  const names = (await client.listTools()).tools.map((t) => t.name).sort();
  assert.deepEqual(
    names,
    listed.map((t) => t.name).sort(),
    "--tools lists what the server serves",
  );
  console.log(`${names.length} tools`);

  if (existsSync(MANIFEST)) {
    const manifest = JSON.parse(readFileSync(MANIFEST, "utf8"));
    assert.equal(manifest.version, version, "the extension has this version");
    assert.deepEqual(
      manifest.tools.map((t) => t.name).sort(),
      names,
      "the extension's manifest names the tools the server has",
    );
    console.log("the extension's manifest names the same tools");
  } else {
    console.log(
      `(no ${MANIFEST}: run npm run pack:mcpb to check the manifest too)`,
    );
  }

  const call = async (name, args) => {
    const result = await client.callTool({ name, arguments: args });
    const text = result.content[0].text;
    assert.ok(!result.isError, `${name}: ${text}`);
    return JSON.parse(text);
  };
  const made = await call("create_note", {
    title: "Smoke test",
    body: "one\n",
  });
  assert.equal(
    (await call("search_notes", { query: "smoke" })).notes[0].id,
    made.id,
  );
  await call("rename_note", { id: made.id, title: "Smoke test renamed" });
  await call("append_to_note", { id: made.id, text: "two" });
  const read = await call("read_note", { id: made.id });
  assert.equal(read.title, "Smoke test renamed");
  assert.equal(read.body, "one\ntwo");
  console.log("make, find, rename, append and read a note: ok");
} catch (err) {
  console.error(
    `SMOKE TEST FAILED: ${err instanceof Error ? err.message : err}`,
  );
  process.exitCode = 1;
} finally {
  await client.close().catch(() => {});
  rmSync(vault, { recursive: true, force: true });
}
