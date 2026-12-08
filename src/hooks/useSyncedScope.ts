import { useEffect, useState, useSyncExternalStore } from "react";
import { pairedScope } from "../lib/sync/service";
import { getStatus, subscribeStatus } from "../lib/sync/syncStatus";

/**
 * The server's id of the vault when it syncs on this device, else null (and null until the state file has been looked at). The state
 * file is also made when a vault downloads, and goes when syncing stops, and both change the status, so it is looked at again then.
 */
export function useSyncedScope(vaultPath: string): string | null {
  const status = useSyncExternalStore(subscribeStatus, () =>
    getStatus(vaultPath),
  );
  const [scope, setScope] = useState<string | null>(null);
  // biome-ignore lint/correctness/useExhaustiveDependencies: the status is the trigger
  useEffect(() => {
    let cancelled = false;
    pairedScope(vaultPath).then((s) => {
      if (!cancelled) setScope(s);
    });
    return () => {
      cancelled = true;
    };
  }, [vaultPath, status.state, status.at]);
  return scope;
}
