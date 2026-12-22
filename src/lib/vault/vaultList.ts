// The list of vaults in config.json, with no file or app code in it: the app (src/lib/vault/vault.ts) and the MCP server (mcp/vault.ts) both
// read the file through this, so they agree on what it means.
//
// {
//   "active": "<path of the vault open in the app>",
//   "vaultPath": "<the same, for Graphene and MCP servers from before there were several vaults>",
//   "vaults": [ { "path": "...", "name": "Notes", "assistantAccess": true, "shared": true } ]
// }
// `assistantAccess` says whether AI assistants may use the vault. `shared` is the same flag under its old name (sharing with people
// needs that word for itself), written too for an MCP bundle installed from before; reading takes `assistantAccess` first.
// `accountName` is what the vault's copy on the account was called when this device last looked: another name there now means that another
// device renamed the vault. Not there for a vault that does not sync, or that has not been looked up yet.
// `syncOff` (written only when true) is "keep this vault on this device only": a paid account syncs a vault by itself unless it is set.
import { joinPath } from "../paths";

export interface VaultEntry {
  path: string;
  name: string;
  /** Whether AI assistants may use it */
  assistantAccess: boolean;
  /** Never started syncing by itself (lib/sync/autoSync.ts); the person switched it off. Absent means false. */
  syncOff?: boolean;
  /** What its copy on the account was called when this device last looked (see `adoptAccountName`) */
  accountName?: string;
}

export interface VaultConfig {
  /** Path of the open vault; null when there are no vaults */
  active: string | null;
  vaults: VaultEntry[];
  /** Keys this code does not know (a newer Graphene wrote them): written back as they were */
  extra: Record<string, unknown>;
}

export const EMPTY_CONFIG: VaultConfig = {
  active: null,
  vaults: [],
  extra: {},
};

/** What two paths are compared by: "/" for "\", no trailing slash, and Windows' case-blindness */
export const pathKey = (path: string): string => joinPath(path).toLowerCase();

const samePath = (a: string, b: string) => pathKey(a) === pathKey(b);

export const isInsidePath = (child: string, parent: string) =>
  pathKey(child).startsWith(`${pathKey(parent)}/`);

/** The folder's own name; "Vault" for a bare drive such as D:\ */
export function folderName(path: string): string {
  const last = joinPath(path).split("/").pop() ?? "";
  return last === "" || last.endsWith(":") ? "Vault" : last;
}

/** `name`, or "name 2", "name 3"... when another vault (not `exceptPath`) already has it. Case does not matter. */
export function uniqueName(
  name: string,
  vaults: VaultEntry[],
  exceptPath?: string,
): string {
  const taken = new Set(
    vaults
      .filter((v) => exceptPath === undefined || !samePath(v.path, exceptPath))
      .map((v) => v.name.toLowerCase()),
  );
  let candidate = name;
  for (let n = 2; taken.has(candidate.toLowerCase()); n++)
    candidate = `${name} ${n}`;
  return candidate;
}

function readEntry(value: unknown): {
  path: string;
  name: string | null;
  assistantAccess: boolean;
  syncOff?: true;
  accountName?: string;
} | null {
  if (typeof value !== "object" || value === null) return null;
  const { path, name, assistantAccess, shared, syncOff, accountName } =
    value as Record<string, unknown>;
  if (typeof path !== "string" || path.trim() === "") return null;
  return {
    path,
    name: typeof name === "string" && name.trim() !== "" ? name.trim() : null,
    // on unless it was switched off; the new key wins, the old one is for a file an older Graphene wrote
    assistantAccess:
      typeof assistantAccess === "boolean" ? assistantAccess : shared !== false,
    ...(syncOff === true ? { syncOff: true as const } : {}),
    ...(typeof accountName === "string" ? { accountName } : {}),
  };
}

/**
 * Reads the parsed JSON of config.json. The old shape, { "vaultPath": "..." }, becomes one vault open to assistants.
 * Entries that are not objects with a path are dropped, repeated paths and names are made unique.
 */
export function parseVaultConfig(raw: unknown): VaultConfig {
  if (typeof raw !== "object" || raw === null || Array.isArray(raw))
    return { ...EMPTY_CONFIG, extra: {} };
  const { active, vaultPath, vaults, ...extra } = raw as Record<
    string,
    unknown
  >;

  const entries = Array.isArray(vaults)
    ? vaults.map(readEntry)
    : typeof vaultPath === "string" && vaultPath.trim() !== ""
      ? [readEntry({ path: vaultPath })]
      : [];

  const list: VaultEntry[] = [];
  for (const entry of entries) {
    if (!entry || list.some((v) => samePath(v.path, entry.path))) continue;
    list.push({
      ...entry,
      name: uniqueName(entry.name ?? folderName(entry.path), list),
    });
  }

  // The open vault: the one named by `active`, else by the old `vaultPath`, else the first
  const open =
    [active, vaultPath]
      .map((p) => (typeof p === "string" ? findVault(list, p) : undefined))
      .find((v) => v !== undefined) ?? list[0];
  return { active: open?.path ?? null, vaults: list, extra };
}

/** The JSON to write: what was kept, the vaults, the open one, and `vaultPath` for the older programs that read it */
export function serializeVaultConfig(
  config: VaultConfig,
): Record<string, unknown> {
  const active = findVault(config.vaults, config.active);
  // An older program has one vault in mind; it must not be handed one that assistants may not use
  const legacy =
    active?.assistantAccess === true
      ? active
      : config.vaults.find((v) => v.assistantAccess);
  return {
    ...config.extra,
    ...(config.active ? { active: config.active } : {}),
    ...(legacy ? { vaultPath: legacy.path } : {}),
    // `shared` is the old name of `assistantAccess`, kept for an MCP bundle from before it
    vaults: config.vaults.map((v) => ({ ...v, shared: v.assistantAccess })),
  };
}

export function findVault(
  vaults: VaultEntry[],
  path: string | null,
): VaultEntry | undefined {
  return path === null ? undefined : vaults.find((v) => samePath(v.path, path));
}

export const assistantVaults = (config: VaultConfig): VaultEntry[] =>
  config.vaults.filter((v) => v.assistantAccess);

export type VaultProblem = {
  /** the folder is already a vault, is inside one, or has one inside it */
  kind: "duplicate" | "inside" | "contains";
  vault: VaultEntry;
};

export function vaultProblemText({ kind, vault }: VaultProblem): string {
  if (kind === "duplicate")
    return `That folder is already a vault ("${vault.name}").`;
  const where = kind === "inside" ? "is inside" : "has";
  const tail = kind === "inside" ? "" : " inside it";
  return `That folder ${where} the vault "${vault.name}"${tail}. Vaults cannot overlap, or notes would show twice.`;
}

/** Notes found twice (the inner vault's are also in the outer one's folders) make a mess, so vaults may not overlap */
export function checkNewVault(
  config: VaultConfig,
  path: string,
): VaultProblem | null {
  for (const vault of config.vaults) {
    if (samePath(vault.path, path)) return { kind: "duplicate", vault };
    if (isInsidePath(path, vault.path)) return { kind: "inside", vault };
    if (isInsidePath(vault.path, path)) return { kind: "contains", vault };
  }
  return null;
}

/** Whether a vault already has this name. Case does not matter. */
export const nameTaken = (vaults: VaultEntry[], name: string): boolean =>
  vaults.some((v) => v.name.toLowerCase() === name.trim().toLowerCase());

/** A folder name for a vault called `name`: what a folder cannot have is left out; "Vault" when nothing is left */
export const folderNameFor = (name: string): string =>
  name
    .replace(/[<>:"/\\|?*]/g, "")
    .trim()
    .replace(/[. ]+$/, "") || "Vault";

/** Why a new vault cannot have this name, or null. `asFolder`: the name becomes the name of its folder (not on Android, where the folder is the app's own). */
export function newVaultNameProblem(
  name: string,
  vaults: VaultEntry[],
  asFolder = true,
): string | null {
  const clean = name.trim();
  if (clean === "") return "Give the vault a name.";
  if (asFolder && (/[<>:"/\\|?*]/.test(clean) || clean.endsWith(".")))
    return 'A name cannot have any of < > : " / \\ | ? * in it, or end with a dot.';
  if (nameTaken(vaults, clean))
    return `Another vault is already called "${clean}".`;
  return null;
}

/**
 * Adds a vault at the end, open to assistants. It does not become the open one. Without a `name` it is the folder's; a name a vault has gets
 * a number. `syncOff`: the vault is kept on this device only.
 */
export function addVault(
  config: VaultConfig,
  path: string,
  name?: string,
  syncOff = false,
): { config: VaultConfig; entry: VaultEntry } | VaultProblem {
  const problem = checkNewVault(config, path);
  if (problem) return problem;
  const entry: VaultEntry = {
    path,
    name: uniqueName(name ?? folderName(path), config.vaults),
    assistantAccess: true,
    ...(syncOff ? { syncOff: true } : {}),
  };
  return {
    config: {
      ...config,
      active: config.active ?? path,
      vaults: [...config.vaults, entry],
    },
    entry,
  };
}

/** Takes a vault off the list (never its folder). When it was the open one, the first remaining one is. */
export function removeVault(config: VaultConfig, path: string): VaultConfig {
  const vaults = config.vaults.filter((v) => !samePath(v.path, path));
  const keeps = findVault(vaults, config.active);
  return { ...config, vaults, active: keeps?.path ?? vaults[0]?.path ?? null };
}

/** null when the name is empty or another vault has it */
export function renameVault(
  config: VaultConfig,
  path: string,
  name: string,
): VaultConfig | null {
  const clean = name.trim();
  if (clean === "") return null;
  const others = config.vaults.filter((v) => !samePath(v.path, path));
  if (others.some((v) => v.name.toLowerCase() === clean.toLowerCase()))
    return null;
  return mapVault(config, path, (v) => ({ ...v, name: clean }));
}

/** The copy on the account is called `accountName` now: this device gave it that name, or has just looked. */
export const sawAccountName = (
  config: VaultConfig,
  path: string,
  accountName: string,
): VaultConfig => mapVault(config, path, (v) => ({ ...v, accountName }));

/**
 * Takes the name another device gave a vault: `name` is what its copy on the account is called now, `was` what this device had seen there
 * when it asked. The first look only remembers the name, so a vault that is called differently here on purpose (or "Notes 2", because there is
 * a "Notes" already) keeps its name until the one on the account changes. The same config when there is nothing to do.
 */
export function adoptAccountName(
  config: VaultConfig,
  path: string,
  name: string,
  was: string | undefined,
): VaultConfig {
  const vault = findVault(config.vaults, path);
  // Renamed here while the account was asked: the answer is from before that
  if (!vault || vault.accountName !== was || was === name) return config;
  const seen = sawAccountName(config, path, name);
  const clean = name.trim();
  if (was === undefined || clean === "") return seen;
  return mapVault(seen, path, (v) => ({
    ...v,
    name: uniqueName(clean, config.vaults, path),
  }));
}

export const setAssistantAccess = (
  config: VaultConfig,
  path: string,
  assistantAccess: boolean,
): VaultConfig => mapVault(config, path, (v) => ({ ...v, assistantAccess }));

/**
 * `syncOff` is kept in the file only when true, so the entry of a vault that syncs is what it always was. The switch, joining a vault of the
 * account and starting again all come here, and each may pair the vault with another copy: what the last one was called is forgotten.
 */
export const setSyncOff = (
  config: VaultConfig,
  path: string,
  syncOff: boolean,
): VaultConfig =>
  mapVault(config, path, ({ syncOff: _was, accountName: _name, ...rest }) =>
    syncOff ? { ...rest, syncOff: true } : rest,
  );

/** The vault with this path becomes the open one; a path that is not on the list changes nothing */
export function setActive(config: VaultConfig, path: string): VaultConfig {
  const vault = findVault(config.vaults, path);
  return vault ? { ...config, active: vault.path } : config;
}

/** One place up (-1) or down (1) the list */
export function moveVault(
  config: VaultConfig,
  path: string,
  delta: -1 | 1,
): VaultConfig {
  const from = config.vaults.findIndex((v) => samePath(v.path, path));
  const to = from + delta;
  if (from < 0 || to < 0 || to >= config.vaults.length) return config;
  const vaults = [...config.vaults];
  [vaults[from], vaults[to]] = [vaults[to], vaults[from]];
  return { ...config, vaults };
}

function mapVault(
  config: VaultConfig,
  path: string,
  change: (vault: VaultEntry) => VaultEntry,
): VaultConfig {
  return {
    ...config,
    vaults: config.vaults.map((v) => (samePath(v.path, path) ? change(v) : v)),
  };
}
