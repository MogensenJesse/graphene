# Graphene MCP server

A stdio [MCP](https://modelcontextprotocol.io) server over a Graphene vault: it reads and writes the vault's folders with `node:fs`, so it works with Graphene open or closed. The tools are listed in the table in the [main README](../README.md#use-your-notes-from-ai-assistants-mcp); a test fails when that table and `server.ts` disagree.

## Build and run

```bash
npm run build:mcp                      # dist-mcp/graphene-mcp.mjs, one file, runs with plain node 20 or newer
node dist-mcp/graphene-mcp.mjs         # serves the vaults Graphene shares with assistants, over stdio
node dist-mcp/graphene-mcp.mjs --vault <folder>   # or one folder (also GRAPHENE_VAULT)
npm run pack:mcpb                      # dist-mcp/graphene.mcpb, the Claude app's extension
npm run test:mcp-bundle                # starts the built file over stdio on a scratch vault and uses it
```

Three flags print one answer and exit, to see from a terminal what an assistant would get:

- `--version` prints the version (the same as Graphene's)
- `--tools` prints every tool's name and description as JSON; `pack-mcpb.mjs` puts them in the extension's manifest
- `--check` prints JSON: ok, versions, the config file it reads, and for each vault whether it can be read and how many notes it holds. The exit code is 1 when it could serve nothing. Settings > AI assistants runs it as **Test connection**

## Which vaults

`--vault`, `GRAPHENE_VAULT` or the Claude extension's folder setting pin one folder. Otherwise `config.json` (`%APPDATA%\com.graphene.app\graphene\config.json` on Windows; `~/Library/Application Support/...` on macOS) says which vaults have **Share with AI assistants** on. It is read again on every call, so a change in Graphene applies at once.

## What the files may do

- A write never lands on a file that changed since it was read (`ChangedError` in `vault.ts`): the app saves and syncs into the same folder. The call runs once more from a fresh read, then reports it. This is a stat before the rename, not a lock.
- A rename that Windows refuses for a moment (a scan, an antivirus) is tried again.
- Start-up only lists the vault folders. Notes are read when a tool needs them, and a note is found by the id in its file name.

## When it does not work

1. Run `node <path>/graphene-mcp.mjs --check`. It names the Node it runs on, the config file it read and what it found.
2. "No vault found": open Graphene once and choose a vault, or pass `--vault`.
3. "No vault is shared with AI assistants": turn on **Share with AI assistants** for a vault in Graphene's Settings > Vaults.
4. The client cannot find `node`: Settings > AI assistants fills in the full path of the Node it found.
5. An old tool list in the Claude app: the app keeps its own copy of the extension. `list_vaults` carries a notice when it is older than Graphene; add it again from Settings > AI assistants.

## Code map

`main.ts` entry and flags, `check.ts` the `--check` and `--tools` answers, `server.ts` the tools and their descriptions, `vault.ts` scan, stamps, atomic writes and which vaults, `noteTools.ts`, `taskTools.ts`, `pictureTools.ts`, `shareTools.ts` (read only), `ranking.ts` the order of things. Note format, search and tasks are the app's own modules in `src/lib`. Tests sit next to the files (`npx vitest run mcp`).
