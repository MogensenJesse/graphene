import { useEffect, useState } from "react";
import { api } from "../lib/sync/account";
import type { ScopeInfo } from "../lib/sync/neonApi";
import { vaultHint } from "../lib/sync/vaultHint";

/**
 * A few words about what each vault of the account holds, by its id, so that two with the same name can be told apart: one small call for
 * each that is not empty. One that cannot be looked at has none.
 */
export function useVaultHints(
  remotes: ScopeInfo[] | null,
): ReadonlyMap<string, string> {
  const [hints, setHints] = useState<ReadonlyMap<string, string>>(new Map());
  useEffect(() => {
    let cancelled = false;
    for (const remote of remotes ?? [])
      Promise.resolve(remote.head === 0 ? [] : api().activity(remote.id, 1))
        .then((entries) => {
          if (!cancelled)
            setHints((now) => new Map(now).set(remote.id, vaultHint(entries)));
        })
        .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [remotes]);
  return hints;
}
