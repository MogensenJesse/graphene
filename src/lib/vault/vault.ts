import { invoke } from "@tauri-apps/api/core";
import { appDataDir, join } from "@tauri-apps/api/path";
import { open } from "@tauri-apps/plugin-dialog";
import {
  BaseDirectory,
  exists,
  mkdir,
  remove,
  rename,
  writeTextFile,
} from "@tauri-apps/plugin-fs";
import {
  addVault,
  EMPTY_CONFIG,
  isInsidePath,
  parseVaultConfig,
  pathKey,
  serializeVaultConfig,
  type VaultConfig,
} from "./vaultList";

const CONFIG_DIR = "graphene";
const CONFIG_FILE = "graphene/config.json";
const CONFIG_TMP = "graphene/config.json.tmp";
const CONFIG_BACKUP = "graphene/config.json.bak";
const IN_APP_DATA = { baseDir: BaseDirectory.AppData };

/** What the Rust command `boot_config` (src-tauri/src/boot.rs) returns: the file's raw text, and whether each listed folder is there. */
interface BootConfig {
  /** null: there is no config.json (the first run) */
  text: string | null;
  /** By the path as written in the file; empty when the text is not JSON */
  exists: Record<string, boolean>;
}

/**
 * Reads config.json (see vaultList.ts for what is in it) with ONE call to Rust, which only reads: the file's text, and whether the
 * folder of each vault in it is there (`missing`, as pathKeys). All the meaning stays here. No file is the first run: an empty list.
 * A file that cannot be read is kept as config.json.bak (when its text could be read at all) and reported, not mistaken for the first
 * run, so the list in it is not silently replaced.
 */
export async function loadVaultConfig(): Promise<{
  config: VaultConfig;
  corrupt: boolean;
  missing: Set<string>;
}> {
  const unreadable = {
    config: EMPTY_CONFIG,
    corrupt: true,
    missing: new Set<string>(),
  };
  let boot: BootConfig;
  try {
    boot = await invoke<BootConfig>("boot_config");
  } catch (err) {
    // The file is there but cannot be read as text (or the command failed): nothing to copy
    console.error("[vault] config.json cannot be read:", err);
    return unreadable;
  }
  if (boot.text === null)
    return { config: EMPTY_CONFIG, corrupt: false, missing: new Set() };
  try {
    const json: unknown = JSON.parse(boot.text);
    if (typeof json === "object" && json !== null && !Array.isArray(json)) {
      const config = parseVaultConfig(json);
      // A folder Rust could not look at counts as missing, as in vaultFolderExists
      const gone = config.vaults.filter((v) => boot.exists[v.path] !== true);
      return {
        config,
        corrupt: false,
        missing: new Set(gone.map((v) => pathKey(v.path))),
      };
    }
  } catch (err) {
    console.error("[vault] config.json cannot be read:", err);
  }
  try {
    await writeTextFile(CONFIG_BACKUP, boot.text, IN_APP_DATA);
  } catch {
    // no backup; the message still tells the person
  }
  return unreadable;
}

// Saves go one after another in the order they were asked for, so a slow one cannot land after a newer one
let saving: Promise<void> = Promise.resolve();

/** Writes the whole config: to a temp file first, then renamed over, so a crash never leaves half a file. */
export function saveVaultConfig(config: VaultConfig): Promise<void> {
  const text = JSON.stringify(serializeVaultConfig(config), null, 2);
  const write = async () => {
    await mkdir(CONFIG_DIR, { ...IN_APP_DATA, recursive: true });
    await writeTextFile(CONFIG_TMP, text, IN_APP_DATA);
    await rename(CONFIG_TMP, CONFIG_FILE, {
      oldPathBaseDir: BaseDirectory.AppData,
      newPathBaseDir: BaseDirectory.AppData,
    });
  };
  const result = saving.then(write);
  saving = result.catch(() => undefined);
  return result;
}

/**
 * Android has no folder picker, so the first start makes a vault in the app's own storage (`allow_vault_folders` in lib.rs lets
 * the page use it) and opens it. When that fails the config stays as it was and the first-run screen shows.
 */
export async function withPrivateVault(
  config: VaultConfig,
): Promise<VaultConfig> {
  try {
    const path = await join(await appDataDir(), "Notes");
    await mkdir(path, { recursive: true });
    const made = addVault(config, path);
    if ("kind" in made) return config;
    await saveVaultConfig(made.config);
    return made.config;
  } catch (err) {
    console.error("[vault] could not make the app's own vault:", err);
    return config;
  }
}

/**
 * A new, empty vault in the app's own storage (Android): `vaults/<id>`, named by the vault's id so that renaming the vault never
 * moves a file. The id is also written inside it, in `.graphene/vault.json`, where syncing will look for it. Returns
 * the folder's path.
 */
export async function makePrivateVaultFolder(id: string): Promise<string> {
  const path = await join(await appDataDir(), "vaults", id);
  const meta = await join(path, ".graphene");
  await mkdir(meta, { recursive: true });
  await writeTextFile(
    await join(meta, "vault.json"),
    JSON.stringify({ id }, null, 2),
  );
  return path;
}

/**
 * Deletes a vault's folder with everything in it. Only a folder inside the app's own storage: a folder the person picked on a
 * computer is never deleted by the app, whatever the caller asks.
 */
export async function deletePrivateVaultFolder(path: string): Promise<void> {
  // A ".." would leave the storage while still starting with its name
  if (
    /(^|[\\/])\.\.([\\/]|$)/.test(path) ||
    !isInsidePath(path, await appDataDir())
  )
    throw new Error(`not in the app's own storage: ${path}`);
  await remove(path, { recursive: true });
}

/** Whether the vault's folder is there. One that cannot be looked at counts as missing. */
export async function vaultFolderExists(path: string): Promise<boolean> {
  try {
    return await exists(path);
  } catch {
    return false;
  }
}

/** The system's folder dialog; `title` says what the folder is for, and it opens at `startAt` when that is given. */
export async function pickVaultPath(
  title: string,
  startAt?: string,
): Promise<string | null> {
  // `recursive` lets the app read the whole folder tree, not only the top of it
  const selected = await open({
    title,
    defaultPath: startAt,
    directory: true,
    multiple: false,
    recursive: true,
  });
  return typeof selected === "string" ? selected : null;
}
