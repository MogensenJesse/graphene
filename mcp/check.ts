// What `graphene-mcp --check` and `--tools` print (main.ts): a way for a person, a build script or the app to see that the server starts,
// which vaults it would serve and which tools it has, without an assistant in between.
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import pkg from "../package.json";
import { createServer } from "./server";
import {
  checkVault,
  configFile,
  countNoteFiles,
  NONE_SHARED,
  pinnedVault,
  singleVault,
  vaultSource,
} from "./vault";

export interface VaultCheck {
  name: string;
  path: string;
  readable: boolean;
  /** Markdown files in it, counted without reading them */
  notes: number;
  error?: string;
}

export interface CheckReport {
  /** Whether the server could serve at least one vault right now */
  ok: boolean;
  server: string;
  node: string;
  platform: string;
  /** Graphene's config.json, which says which vaults assistants may use; null when a folder was named instead */
  config: string | null;
  vaults: VaultCheck[];
  error?: string;
}

const message = (err: unknown) =>
  err instanceof Error ? err.message : String(err);

export async function checkSetup(
  argv: string[],
  env: NodeJS.ProcessEnv,
): Promise<CheckReport> {
  const base = {
    server: pkg.version,
    node: process.version,
    platform: process.platform,
    config: pinnedVault(argv, env) ? null : configFile(env),
  };
  try {
    const { vaults } = await vaultSource(argv, env)();
    const rows: VaultCheck[] = await Promise.all(
      vaults.map(async ({ name, path }) => {
        try {
          await checkVault(path);
          return {
            name,
            path,
            readable: true,
            notes: await countNoteFiles(path),
          };
        } catch (err) {
          return { name, path, readable: false, notes: 0, error: message(err) };
        }
      }),
    );
    const ok = rows.some((r) => r.readable);
    const error = ok ? undefined : (rows[0]?.error ?? NONE_SHARED);
    return { ok, ...base, vaults: rows, ...(error ? { error } : {}) };
  } catch (err) {
    return { ok: false, ...base, vaults: [], error: message(err) };
  }
}

/** The server's tools as an assistant would list them, so a build can put them in the extension's manifest. */
export async function listTools(): Promise<
  { name: string; description: string }[]
> {
  const [clientSide, serverSide] = InMemoryTransport.createLinkedPair();
  const client = new Client({
    name: "graphene-mcp-tools",
    version: pkg.version,
  });
  // Listing tools asks the vault source for nothing, so any folder will do
  await Promise.all([
    createServer(singleVault(".")).connect(serverSide),
    client.connect(clientSide),
  ]);
  const { tools } = await client.listTools();
  await client.close();
  return tools.map(({ name, description }) => ({
    name,
    description: description ?? "",
  }));
}
