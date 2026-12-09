// The page's side of the Rust commands in src-tauri/src/mcp_install.rs: which assistants can be registered with a button here, whether the
// computer has what that needs, and the test that Graphene's assistant server starts. What the buttons run is the command the tab shows.
import { invoke } from "@tauri-apps/api/core";
import type { CheckReport } from "../../mcp/check";

/** The clients that have a command line to register the server with. The names are the ones the Rust side accepts. */
export type InstallableClient = "claude-code" | "codex";

export const CLIENT_NAMES: Record<InstallableClient, string> = {
  "claude-code": "Claude Code",
  codex: "Codex",
};

export interface ClientStatus {
  node: { path: string; version: string; supported: boolean } | null;
  claude: boolean;
  codex: boolean;
}

export interface Installed {
  ok: boolean;
  line: string;
}

export const clientStatus = () => invoke<ClientStatus>("mcp_client_status");

/** Rejects with a sentence for the person when it could not even be tried (no Node, no client). */
export const installClient = (client: InstallableClient) =>
  invoke<Installed>("mcp_client_install", { client });

export const checkConnection = () => invoke<CheckReport>("mcp_check");

/** Why the Add button cannot work on this computer, or null. Null too while the status is not known yet: the command checks again. */
export function installBlock(
  status: ClientStatus | null,
  client: InstallableClient,
): string | null {
  if (!status) return null;
  if (!status.node)
    return "Node.js 20 or newer was not found. Install it from nodejs.org, then reopen Settings.";
  if (!status.node.supported)
    return `Node.js ${status.node.version} is older than 20.`;
  const there = client === "claude-code" ? status.claude : status.codex;
  return there
    ? null
    : `${CLIENT_NAMES[client]} was not found. Copy the command instead.`;
}

/** What the Test connection button shows: whether the server could serve, then a line for each vault. */
export function describeCheck(report: CheckReport): {
  ok: boolean;
  lines: string[];
} {
  const lines = [
    report.ok
      ? `Working: Node.js ${report.node.replace(/^v/, "")}, server ${report.server}.`
      : (report.error ?? "No vault can be served."),
  ];
  for (const vault of report.vaults)
    lines.push(
      vault.readable
        ? `${vault.name}: ${vault.notes} ${vault.notes === 1 ? "note" : "notes"}`
        : `${vault.name}: cannot be read (${vault.error ?? "unknown error"})`,
    );
  return { ok: report.ok, lines };
}
