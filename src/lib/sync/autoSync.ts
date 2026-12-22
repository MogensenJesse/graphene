// Sync on by default: which vaults of a device signed in to a paid account start syncing by themselves, and what becomes of each.
// A vault is left alone when the person switched it off (`syncOff`), when its folder is missing, or when it syncs already. A vault whose name
// an account vault that this device does not have also carries is not started either: it would make a second, duplicate server vault next to
// that one, so the person chooses (join it, or sync this one as a new vault: Settings > Vaults). No network call is made until a vault is waiting.
import { pathKey, type VaultEntry } from "../vault/vaultList";
import { ApiError, type ScopeInfo, type Tier } from "./neonApi";
import { explain } from "./syncMessages";

export interface AutoSyncDeps {
  /** The plan of the signed-in account */
  tier: () => Promise<Tier>;
  /** The vaults of the account */
  remotes: () => Promise<ScopeInfo[]>;
  /** The server's id of a vault that syncs on this device (or is about to download one), else null. Rejects when it cannot be told now */
  scopeOf: (path: string) => Promise<string | null>;
  /** Makes the server vault and starts the first sync (`startSyncing`) */
  start: (path: string, name: string) => Promise<void>;
}

export interface AutoSyncOutcome {
  /** The account is on the free plan: nothing was done, and there is no reason to ask again until the plan changes */
  free: boolean;
  /** The account could not be reached: nothing was done and nothing was marked as tried */
  offline: boolean;
  started: VaultEntry[];
  /** Not started: an account vault that is not on this device has the same name */
  sameName: VaultEntry[];
  /** Refused or failed: what to tell the person (it goes in the vault's sync status) */
  failed: { vault: VaultEntry; message: string }[];
}

const nameKey = (name: string) => name.trim().toLowerCase();

/** What the person is told once about vaults that wait because the account has a vault of the same name. */
export function sameNameNotice(names: string[]): string {
  if (names.length === 1)
    return `"${names[0]}" is not syncing yet: your account already has a vault with that name. Open Settings > Vaults to join it or to sync this one as a new vault.`;
  return `${names.length} vaults are not syncing yet because your account has vaults with the same names (${names.map((n) => `"${n}"`).join(", ")}). Open Settings > Vaults to join them or to sync them as new vaults.`;
}

/**
 * Starts syncing each vault that is waiting, one after the other. `tried` holds the vaults looked at in this run of the app (by `pathKey`): a
 * vault is looked at once, so a refusal (over the 250 MB, 20 vaults) is not asked again at every change of the list, but a failure that
 * is not the server's (offline) is tried again at the next reason.
 */
export async function autoStartSync(
  vaults: VaultEntry[],
  isMissing: (vault: VaultEntry) => boolean,
  tried: Set<string>,
  deps: AutoSyncDeps,
): Promise<AutoSyncOutcome> {
  const out: AutoSyncOutcome = {
    free: false,
    offline: false,
    started: [],
    sameName: [],
    failed: [],
  };
  const waiting = vaults.filter(
    (v) => !v.syncOff && !isMissing(v) && !tried.has(pathKey(v.path)),
  );
  if (waiting.length === 0) return out;

  // A vault whose sync state cannot be read stays out of the map: it is skipped now and looked at again at the next reason
  const scopes = new Map<string, string | null>();
  await Promise.all(
    vaults.map(async (v) => {
      try {
        scopes.set(pathKey(v.path), await deps.scopeOf(v.path));
      } catch (err) {
        console.error("[autoSync]", err);
      }
    }),
  );
  const unsynced: VaultEntry[] = [];
  for (const v of waiting) {
    const scope = scopes.get(pathKey(v.path));
    if (scope === null) unsynced.push(v);
    else if (scope !== undefined) tried.add(pathKey(v.path)); // it syncs: nothing to start, and no need to look at it again
  }
  if (unsynced.length === 0) return out;

  let remotes: ScopeInfo[];
  try {
    if ((await deps.tier()) !== "paid") return { ...out, free: true };
    remotes = await deps.remotes();
  } catch {
    return { ...out, offline: true };
  }
  const here = new Set([...scopes.values()].filter((s) => s !== null));
  const elsewhere = new Set(
    remotes.filter((r) => !here.has(r.id)).map((r) => nameKey(r.name)),
  );

  for (const vault of unsynced) {
    tried.add(pathKey(vault.path));
    if (elsewhere.has(nameKey(vault.name))) {
      out.sameName.push(vault);
      continue;
    }
    try {
      await deps.start(vault.path, vault.name);
      out.started.push(vault);
    } catch (err) {
      out.failed.push({ vault, message: explain(err) });
      // Only the server's own refusal ends it for this run; not being able to reach it is tried again
      if (!(err instanceof ApiError)) tried.delete(pathKey(vault.path));
    }
  }
  return out;
}
