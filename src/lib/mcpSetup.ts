// Connecting an AI client to the Graphene MCP server (mcp/server.ts, shipped as mcp/graphene-mcp.mjs): where the installer put it, what
// to show for each client, and when the Claude app's copy of the extension is out of date.
import { resolveResource } from "@tauri-apps/api/path";
import { readPref, writePref } from "./prefs";
import { toBase64 } from "./sync/base64";
import { compareVersions } from "./version";

// ── The files the installer puts next to the app ─────────────────────────────────────────────────────────────────────────────────
// Windows can hand back the \\?\ form of a path, which nobody should have to paste into an AI client
const plain = (path: string) => path.replace(/^\\\\\?\\/, "");

/** The server script, which every client but the Claude app runs with node. */
export const mcpScriptPath = () =>
  resolveResource("mcp/graphene-mcp.mjs").then(plain);

/** The Claude Desktop extension (.mcpb) that wraps the same script. */
export const mcpExtensionPath = () =>
  resolveResource("mcp/graphene.mcpb").then(plain);

// ── What to show for each client ──────────────────────────────────────────────────────────────────────────────────────────────────
// What to show someone who connects their own AI client to the Graphene MCP server (mcp/server.ts, shipped as mcp/graphene-mcp.mjs).
// Every client runs the same thing: `node <script>`. They differ in how it is registered. The Claude app takes the .mcpb instead.

export type ClientId =
  | "claude-code"
  | "codex"
  | "cursor"
  | "vscode"
  | "gemini"
  | "other";

export interface Client {
  id: ClientId;
  label: string;
  hint: string;
}

export const CLIENTS: Client[] = [
  {
    id: "claude-code",
    label: "Claude Code",
    hint: "Run this in a terminal.",
  },
  {
    id: "cursor",
    label: "Cursor",
    hint: "Confirm in Cursor, or merge this into the file below and restart Cursor.",
  },
  {
    id: "codex",
    label: "ChatGPT desktop / Codex",
    hint: "Run this in a terminal, or use the file entry below. ChatGPT desktop shares Codex's servers.",
  },
  {
    id: "vscode",
    label: "VS Code (Copilot)",
    hint: "Confirm in VS Code, or merge this in via MCP: Open User Configuration (command palette).",
  },
  {
    id: "gemini",
    label: "Gemini CLI",
    hint: "Run this in a terminal.",
  },
  {
    id: "other",
    label: "Other",
    hint: "Most clients take this JSON; check yours for where it goes.",
  },
];

export interface Snippet {
  /** A command for a terminal, or JSON to paste into `file`. */
  text: string;
  /** Set when `text` is JSON and the client reads it from a known file. */
  file?: string;
  /** The same thing as an entry for a config file, when the client has both ways */
  alt?: { text: string; file: string };
}

/** One button that hands the client its own install screen */
export interface InstallLink {
  label: string;
  url: string;
}

const SERVER_NAME = "graphene";

// ponytail: a path holding ", $ or ` is not escaped for a shell; install paths do not, and the JSON forms do escape.
const quote = (path: string) => `"${path}"`;

// `node` is the program that runs the script: "node" for whatever the client finds, or the full path of the one Graphene found
const nodeServer = (script: string, node: string) => ({
  command: node,
  args: [script],
});

const json = (script: string, node: string, file?: string): Snippet => ({
  text: JSON.stringify(
    { mcpServers: { [SERVER_NAME]: nodeServer(script, node) } },
    null,
    2,
  ),
  file,
});

// VS Code keeps its servers under `servers` and wants the transport named, unlike the `mcpServers` of the others
const vscodeServer = (script: string, node: string) => ({
  type: "stdio",
  ...nodeServer(script, node),
});

// A JSON string is a valid TOML basic string, so the path's backslashes come out escaped
const codexToml = (script: string, node: string) =>
  `[mcp_servers.${SERVER_NAME}]\ncommand = ${JSON.stringify(node)}\nargs = [${JSON.stringify(script)}]`;

/** The command or JSON that registers the server at `scriptPath`, run by `node` (a program name, or the path of one). */
export function connectSnippet(
  client: ClientId,
  scriptPath: string,
  node = "node",
): Snippet {
  // `--` ends the client's own options, so what follows is the command to run (it is not run by the shell, so a quoted path is fine)
  const run = `${node === "node" ? node : quote(node)} ${quote(scriptPath)}`;
  switch (client) {
    case "claude-code":
      return { text: `claude mcp add --scope user graphene -- ${run}` };
    case "codex":
      return {
        text: `codex mcp add graphene -- ${run}`,
        alt: {
          text: codexToml(scriptPath, node),
          file: "~/.codex/config.toml",
        },
      };
    case "gemini":
      return { text: `gemini mcp add --scope user graphene -- ${run}` };
    case "cursor":
      return json(scriptPath, node, "~/.cursor/mcp.json");
    case "vscode":
      return {
        text: JSON.stringify(
          { servers: { [SERVER_NAME]: vscodeServer(scriptPath, node) } },
          null,
          2,
        ),
      };
    case "other":
      return json(scriptPath, node);
  }
}

/**
 * The buttons that open a client's own install screen, where the person confirms. Only VS Code and Cursor have such a link;
 * the others are registered by their command.
 */
export function installLinks(
  client: ClientId,
  scriptPath: string,
  node = "node",
): InstallLink[] {
  switch (client) {
    case "vscode": {
      const config = encodeURIComponent(
        JSON.stringify({
          name: SERVER_NAME,
          ...vscodeServer(scriptPath, node),
        }),
      );
      return [
        { label: "Add to VS Code", url: `vscode:mcp/install?${config}` },
        {
          label: "VS Code Insiders",
          url: `vscode-insiders:mcp/install?${config}`,
        },
      ];
    }
    case "cursor": {
      // the server's own settings, as base64 of UTF-8 JSON, so a path with accents survives
      const config = encodeURIComponent(
        toBase64(
          new TextEncoder().encode(
            JSON.stringify(nodeServer(scriptPath, node)),
          ),
        ),
      );
      return [
        {
          label: "Add to Cursor",
          url: `cursor://anysphere.cursor-deeplink/mcp/install?name=${SERVER_NAME}&config=${config}`,
        },
      ];
    }
    default:
      return [];
  }
}

// ── The Claude app's copy of the extension ─────────────────────────────────────────────────────────────────────────────────────────
// The Claude app keeps its own copy of graphene.mcpb and never updates it, so Graphene remembers which of its versions
// the extension was last handed over at and tells the person when an update has made the Claude app's copy old.
const ADDED_KEY = "graphene.claudeExtensionVersion";

/** The Graphene version the extension was last added to the Claude app at, or null when it never was from here. */
export const extensionAddedAt = () => readPref(ADDED_KEY);

// ponytail: noted when the file is opened or revealed; Claude does not say whether the install was finished or cancelled.
export const rememberExtensionAdded = (version: string) =>
  writePref(ADDED_KEY, version);

/** True when Graphene has been updated since the extension was last added. */
export const extensionIsOld = (addedAt: string | null, current: string) =>
  addedAt !== null && current !== "" && compareVersions(current, addedAt) > 0;
