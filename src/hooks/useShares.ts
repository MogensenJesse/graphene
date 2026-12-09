import { useEffect, useState } from "react";
import { listShares, type ShareInfo } from "../lib/sync/shareService";
import { subscribeShares } from "../lib/sync/syncStatus";

/** The shares this vault has on this device: a folder or a task list whose notes sync to a scope of their own. Read again when they change. */
export function useShares(vault: string): ShareInfo[] {
  const [shares, setShares] = useState<ShareInfo[]>([]);
  useEffect(() => {
    let cancelled = false;
    const load = () =>
      void listShares(vault).then((s) => {
        if (!cancelled) setShares(s);
      });
    load();
    const off = subscribeShares(load);
    return () => {
      cancelled = true;
      off();
    };
  }, [vault]);
  return shares;
}
