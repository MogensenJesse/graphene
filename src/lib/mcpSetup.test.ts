import { readFileSync } from "node:fs";
import { expect, test } from "vitest";
import {
  CLIENTS,
  connectSnippet,
  extensionIsOld,
  installLinks,
} from "./mcpSetup";
import { fromBase64 } from "./sync/base64";

const path = "C:\\Program Files\\Graphene\\mcp\\graphene-mcp.mjs";

test("terminal clients get the path quoted", () => {
  for (const [id, start] of [
    ["claude-code", "claude mcp add --scope user graphene -- "],
    ["gemini", "gemini mcp add --scope user graphene -- "],
  ] as const) {
    expect(connectSnippet(id, path)).toEqual({
      text: `${start}node "${path}"`,
    });
  }
});

test("Codex gets the command, and the same server as a config file entry with the backslashes escaped", () => {
  const snippet = connectSnippet("codex", path);
  expect(snippet.text).toBe(`codex mcp add graphene -- node "${path}"`);
  expect(snippet.alt).toEqual({
    file: "~/.codex/config.toml",
    text: '[mcp_servers.graphene]\ncommand = "node"\nargs = ["C:\\\\Program Files\\\\Graphene\\\\mcp\\\\graphene-mcp.mjs"]',
  });
});

test("JSON clients get the escaped path as an argument, and the file their client reads", () => {
  for (const [id, file] of [
    ["cursor", "~/.cursor/mcp.json"],
    ["other", undefined],
  ] as const) {
    const snippet = connectSnippet(id, path);
    expect(snippet.file).toBe(file);
    expect(JSON.parse(snippet.text)).toEqual({
      mcpServers: { graphene: { command: "node", args: [path] } },
    });
  }
});

test("VS Code gets its own shape: `servers`, with the transport named, and no file to name", () => {
  const snippet = connectSnippet("vscode", path);
  expect(snippet.file).toBeUndefined();
  expect(JSON.parse(snippet.text)).toEqual({
    servers: { graphene: { type: "stdio", command: "node", args: [path] } },
  });
});

test("with the full path of a Node that was found, every client runs that one", () => {
  const node = "C:\\Program Files\\nodejs\\node.exe";
  expect(connectSnippet("claude-code", path, node).text).toBe(
    `claude mcp add --scope user graphene -- "${node}" "${path}"`,
  );
  expect(connectSnippet("codex", path, node).alt?.text).toContain(
    'command = "C:\\\\Program Files\\\\nodejs\\\\node.exe"',
  );
  for (const id of ["cursor", "other"] as const)
    expect(JSON.parse(connectSnippet(id, path, node).text)).toEqual({
      mcpServers: { graphene: { command: node, args: [path] } },
    });
  expect(JSON.parse(connectSnippet("vscode", path, node).text)).toEqual({
    servers: { graphene: { type: "stdio", command: node, args: [path] } },
  });
  const [vscode] = installLinks("vscode", path, node);
  expect(
    JSON.parse(decodeURIComponent(vscode.url.split("?")[1])),
  ).toMatchObject({
    command: node,
  });
  const [cursor] = installLinks("cursor", path, node);
  const config = new URL(cursor.url).searchParams.get("config") ?? "";
  expect(JSON.parse(new TextDecoder().decode(fromBase64(config)))).toEqual({
    command: node,
    args: [path],
  });
});

test("every client in the picker has a snippet", () => {
  for (const { id, label, hint } of CLIENTS) {
    expect(label && hint).toBeTruthy();
    expect(connectSnippet(id, path).text).toContain("graphene-mcp.mjs");
  }
});

test("VS Code links carry the server as URL-encoded JSON, for VS Code and for Insiders", () => {
  const [stable, insiders] = installLinks("vscode", path);
  expect(stable.label).toBe("Add to VS Code");
  expect(insiders.label).toBe("VS Code Insiders");
  const server = {
    name: "graphene",
    type: "stdio",
    command: "node",
    args: [path],
  };
  for (const [{ url }, scheme] of [
    [stable, "vscode"],
    [insiders, "vscode-insiders"],
  ] as const) {
    expect(url.startsWith(`${scheme}:mcp/install?`)).toBe(true);
    expect(JSON.parse(decodeURIComponent(url.split("?")[1]))).toEqual(server);
  }
});

test("the Cursor link carries the server as base64 of UTF-8 JSON, so a path with accents survives", () => {
  const accented = "C:\\Users\\Jørgen Åse\\Graphene\\mcp\\graphene-mcp.mjs";
  const [link] = installLinks("cursor", accented);
  expect(link.label).toBe("Add to Cursor");
  const url = new URL(link.url);
  expect(`${url.protocol}//${url.host}${url.pathname}`).toBe(
    "cursor://anysphere.cursor-deeplink/mcp/install",
  );
  expect(url.searchParams.get("name")).toBe("graphene");
  const config = url.searchParams.get("config") ?? "";
  expect(JSON.parse(new TextDecoder().decode(fromBase64(config)))).toEqual({
    command: "node",
    args: [accented],
  });
});

test("only VS Code and Cursor have an install link, and each is short enough for Windows", () => {
  for (const { id } of CLIENTS) {
    const links = installLinks(id, path);
    expect(links.length > 0).toBe(id === "vscode" || id === "cursor");
    for (const { url } of links) expect(url.length).toBeLessThan(2000);
  }
});

test("the app is allowed to open exactly the links it builds", () => {
  const capabilities = JSON.parse(
    readFileSync("src-tauri/capabilities/default.json", "utf8"),
  ) as {
    permissions: (
      | { identifier?: string; allow?: { url: string }[] }
      | string
    )[];
  };
  const scope = capabilities.permissions.find(
    (p) => typeof p !== "string" && p.identifier === "opener:allow-open-url",
  );
  const prefixes = (typeof scope === "object" ? (scope.allow ?? []) : []).map(
    ({ url }) => url.replace(/\*$/, ""),
  );
  expect(prefixes.length).toBe(3);
  for (const id of ["vscode", "cursor"] as const)
    for (const { url } of installLinks(id, path))
      expect(prefixes.some((prefix) => url.startsWith(prefix))).toBe(true);
});

test("the extension is old only when Graphene is newer than the version it was added at", () => {
  expect(extensionIsOld(null, "1.5.0")).toBe(false); // never added from here
  expect(extensionIsOld("1.4.0", "1.4.0")).toBe(false);
  expect(extensionIsOld("1.4.0", "1.4.1")).toBe(true);
  expect(extensionIsOld("1.4.0", "1.10.0")).toBe(true); // numbers, not text
  expect(extensionIsOld("1.5.0", "1.4.0")).toBe(false); // a downgrade
  expect(extensionIsOld("1.4.0", "")).toBe(false); // the version has not loaded yet
});
