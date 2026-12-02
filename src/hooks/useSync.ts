// src/hooks/useSync.ts
import { useEffect, useRef } from "react";
import { onAppFocus } from "../lib/appFocus";
import { rescanDue } from "../lib/rescanGate";
import { getSession, subscribeSession } from "../lib/sync/account";
import { onApplied, syncVaultNow } from "../lib/sync/service";
import { pathKey } from "../lib/vaultList";
import { useLatest, useStable } from "./useLatest";

// A change waits this long for more before it is sent, and a window left open asks for news now and then. The server is a free
// database that sleeps when nobody asks, so this is not made faster.
const AFTER_CHANGE_MS = 5000;
const POLL_MS = 120_000;

interface SyncOptions {
  vaultPath: string;
  /** Changes whenever a note, folder or task did: a sync is asked for a moment after. */
  changeKey: unknown;
  /** What the sync wrote into the vault has to be read: the notes (rescan) and the tasks. */
  onApplied: () => void;
}

/**
 * Keeps the open vault in step with the server, when it syncs: at start, when the window comes back, a few seconds after a change,
 * when this device signs in, and every two minutes while the window is open. Everything stops while the window is hidden (Android: the
 * page is paused too).
 * A vault that does not sync, or a device that is signed out, makes each call a quick read of one small file.
 */
export function useSync({
  vaultPath,
  changeKey,
  onApplied: applied,
}: SyncOptions) {
  const apply = useLatest(applied);
  const last = useRef(0);

  const run = useStable(() => {
    if (document.hidden) return;
    last.current = Date.now();
    void syncVaultNow(vaultPath);
  });

  useEffect(() => {
    run();
    const stop = onAppFocus(() => {
      if (rescanDue(last.current, Date.now())) run();
    });
    const poll = setInterval(() => run(), POLL_MS);
    const off = onApplied((vault) => {
      if (pathKey(vault) === pathKey(vaultPath)) apply.current();
    });
    // Signing in is a reason to sync now: a device that started signed out shows "signed out" on the vault until something runs a sync
    const signedIn = subscribeSession(() => {
      if (getSession()) run();
    });
    return () => {
      stop();
      clearInterval(poll);
      off();
      signedIn();
    };
  }, [vaultPath, apply, run]);

  const first = useRef(true);
  // biome-ignore lint/correctness/useExhaustiveDependencies: changeKey is the trigger, not a value read here
  useEffect(() => {
    if (first.current) {
      first.current = false;
      return;
    }
    const timer = setTimeout(() => run(), AFTER_CHANGE_MS);
    return () => clearTimeout(timer);
  }, [changeKey, run]);
}
