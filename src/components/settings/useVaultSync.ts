// The sync side of one vault in Settings > Vaults (the row in VaultCard): whether it is paired with a vault of the account (on by default for a
// paid account, see lib/sync/autoSync.ts), switching that on and off, and joining a vault of the account. (A vault that is on the account and not
// on this device is brought here from the Add a vault dialog or "Download all" at the top of the section.)
import { useEffect, useState, useSyncExternalStore } from "react";
import { getSession, subscribeSession } from "../../lib/sync/account";
import type { ScopeInfo } from "../../lib/sync/neonApi";
import {
  deleteSyncedCopy,
  joinVault,
  pairedScope,
  startSyncing,
  stopSyncing,
} from "../../lib/sync/service";
import { explain } from "../../lib/sync/syncMessages";
import { getStatus, subscribeStatus } from "../../lib/sync/syncStatus";
import type { VaultEntry } from "../../lib/vault/vaultList";

interface UseVaultSyncProps {
  vault: VaultEntry;
  missing: boolean;
  /** The vaults of the account that this device does not have; null while signed out or not looked up yet */
  remotes: ScopeInfo[] | null;
  /** The person keeps this vault on this device only (true), or lets the account sync it (false) */
  setSyncOff: (syncOff: boolean) => void;
  /** A vault of the account was joined: the list of what this device lacks is to be looked up again */
  onJoined: () => void;
}

const nameKey = (name: string) => name.trim().toLowerCase();

/** "Sync": on makes a vault on the server from this one and uploads it; off stops here and leaves every copy as it is. */
export function useVaultSync({
  vault,
  missing,
  remotes,
  setSyncOff,
  onJoined,
}: UseVaultSyncProps) {
  const session = useSyncExternalStore(subscribeSession, getSession);
  const status = useSyncExternalStore(subscribeStatus, () =>
    getStatus(vault.path),
  );
  // undefined until the state file has been looked at
  const [scope, setScope] = useState<string | null | undefined>(undefined);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // The state file is also made when a vault downloads (its first sync), so look again when a status changes
  // biome-ignore lint/correctness/useExhaustiveDependencies: status is the trigger
  useEffect(() => {
    let cancelled = false;
    if (missing) setScope(null);
    else pairedScope(vault.path).then((s) => !cancelled && setScope(s));
    return () => {
      cancelled = true;
    };
  }, [vault.path, missing, status]);

  // One action at a time: the switch, joining and deleting the copy all wait on the server
  const run = async (job: () => Promise<void>) => {
    setBusy(true);
    setError(null);
    try {
      await job();
      setScope(await pairedScope(vault.path));
    } catch (err) {
      setError(explain(err));
    } finally {
      setBusy(false);
    }
  };

  const toggle = (on: boolean) =>
    run(async () => {
      if (on) {
        await startSyncing(vault.path, vault.name);
        setSyncOff(false);
      } else {
        await stopSyncing(vault.path);
        setSyncOff(true);
      }
    });

  const join = (remote: ScopeInfo) =>
    run(async () => {
      await joinVault(vault.path, remote.id);
      setSyncOff(false);
      onJoined();
    });

  const eraseCopy = (id: string) =>
    run(async () => {
      await deleteSyncedCopy(vault.path, id);
      setSyncOff(true); // it would start again by itself otherwise
    });

  // The copy on the account is gone: forget it, and make a new one from the notes that are here
  const startAgain = () =>
    run(async () => {
      await stopSyncing(vault.path);
      await startSyncing(vault.path, vault.name);
      setSyncOff(false);
    });

  // The vault of the account that has this vault's name comes first: it is most likely the same vault
  const joinable = [...(remotes ?? [])].sort(
    (a, b) =>
      Number(nameKey(b.name) === nameKey(vault.name)) -
      Number(nameKey(a.name) === nameKey(vault.name)),
  );

  return {
    session,
    status,
    scope,
    busy,
    /** What went wrong just now, or what the last sync said */
    problem: error ?? (status.state === "error" ? status.message : null),
    clearError: () => setError(null),
    toggle,
    join,
    eraseCopy,
    startAgain,
    joinable,
    sameName: (remote: ScopeInfo) =>
      nameKey(remote.name) === nameKey(vault.name),
  };
}
