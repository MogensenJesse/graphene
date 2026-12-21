import { useCallback, useEffect, useState, useSyncExternalStore } from "react";
import { getSession, subscribeSession } from "../lib/sync/account";
import type { ScopeInfo } from "../lib/sync/neonApi";
import { downloadScope, pairedScope, remoteVaults } from "../lib/sync/service";
import type { VaultEntry } from "../lib/vault/vaultList";

/**
 * The vaults of the signed-in account that this device does not have (not synced here, not waiting to download); null until they have
 * been looked up, and while signed out. A failed look-up is an empty list: the account side is an extra, not something to stop the screen for.
 * `refresh` looks again (a vault was joined or downloaded).
 */
export function useUnpairedRemotes(vaults: VaultEntry[]) {
  const session = useSyncExternalStore(subscribeSession, getSession);
  const [remotes, setRemotes] = useState<ScopeInfo[] | null>(null);
  const [again, setAgain] = useState(0);

  // biome-ignore lint/correctness/useExhaustiveDependencies: `again` is the trigger of `refresh`
  useEffect(() => {
    if (!session) {
      setRemotes(null);
      return;
    }
    let cancelled = false;
    (async () => {
      try {
        const here = new Set(
          await Promise.all(
            vaults.map(
              async (v) => (await pairedScope(v.path)) ?? downloadScope(v.path),
            ),
          ),
        );
        const found = (await remoteVaults()).filter((s) => !here.has(s.id));
        if (!cancelled) setRemotes(found);
      } catch {
        if (!cancelled) setRemotes([]);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [session, vaults, again]);

  const refresh = useCallback(() => setAgain((n) => n + 1), []);
  return { remotes, refresh };
}
