import { useCallback, useEffect, useRef, useState } from "react";
import { onAppFocus } from "../lib/appFocus";
import { getSession, subscribeSession } from "../lib/sync/account";
import { cameBack, pollDelay } from "../lib/sync/pollDelay";
import { syncVaultNow } from "../lib/sync/service";
import { autoSetUpShares } from "../lib/sync/shareService";
import { onApplied } from "../lib/sync/syncStatus";
import type { SyncReport } from "../lib/sync/types";
import { rescanDue } from "../lib/vault/rescanGate";
import { pathKey } from "../lib/vault/vaultList";
import { useLatest, useStable } from "./useLatest";

// A change waits this long for more before it is sent, and a window left open asks for news now and then (lib/sync/pollDelay). The
// server is a free database that sleeps when nobody asks, so this is not made faster than that.
const AFTER_CHANGE_MS = 5000;

interface SyncOptions {
  vaultPath: string;
  /** Changes whenever a note, folder or task did: a sync is asked for a moment after. */
  changeKey: unknown;
  /** What the sync wrote into the vault has to be read: the notes (rescan) and the tasks. */
  onApplied: (report: SyncReport) => void;
}

/**
 * Keeps the open vault in step with the server, when it syncs: at start, when the window comes back, when the network comes back, a few
 * seconds after a change, when this device signs in, when someone comes back to a window that stayed open after a pause, and by a poll
 * while the window is open (every minute while the person is about, every ten minutes after five without a key or a click, every thirty
 * after an hour: `pollDelay`). A poll is the quick kind: with nothing changed here and nothing new on the server
 * it is one small `head` call. Everything stops while the window is hidden (Android: the page is paused too).
 * Returns `syncSoon`, for a change that `changeKey` does not see (the trash: Delete forever, Empty trash). The trash is not in the key
 * because it is also read again after a sync and when its bodies load, which would ask for more.
 */
export function useSync({
  vaultPath,
  changeKey,
  onApplied: applied,
}: SyncOptions) {
  const apply = useLatest(applied);
  const last = useRef(0);
  // When the person last did something here; a poll does not count
  const active = useRef(Date.now());

  const run = useStable((poll?: boolean) => {
    if (document.hidden) return;
    last.current = Date.now();
    if (!poll) active.current = last.current;
    return syncVaultNow(vaultPath, poll);
  });

  useEffect(() => {
    // At start the shares of the account that this device has not got are set up, once the folder list has come (and again after a sync that
    // brought something: below)
    void run()?.then(() => autoSetUpShares(vaultPath));
    const stop = onAppFocus(() => {
      if (rescanDue(last.current, Date.now())) run();
    });
    // The network coming back is a reason to sync now: a sync that failed offline otherwise waits for the next poll
    const online = () => run();
    window.addEventListener("online", online);
    const touch = () => {
      active.current = Date.now();
    };
    let poll: ReturnType<typeof setTimeout>;
    const tick = () => {
      run(true);
      poll = setTimeout(tick, pollDelay(Date.now() - active.current));
    };
    // Someone back at a window that stayed open does not wait for the next poll: after a long pause it is half an hour off
    const wake = () => {
      const idle = Date.now() - active.current;
      touch();
      if (!cameBack(idle)) return;
      clearTimeout(poll);
      tick();
    };
    window.addEventListener("pointerdown", wake, { passive: true });
    window.addEventListener("pointermove", wake, { passive: true });
    window.addEventListener("keydown", wake, { passive: true });
    poll = setTimeout(tick, pollDelay(0));
    const off = onApplied((vault, report) => {
      if (pathKey(vault) !== pathKey(vaultPath)) return;
      touch();
      apply.current(report);
      void autoSetUpShares(vault);
    });
    // Signing in is a reason to sync now: a device that started signed out shows "signed out" on the vault until something runs a sync
    const signedIn = subscribeSession(() => {
      if (getSession()) run();
    });
    return () => {
      stop();
      clearTimeout(poll);
      window.removeEventListener("online", online);
      window.removeEventListener("pointerdown", wake);
      window.removeEventListener("pointermove", wake);
      window.removeEventListener("keydown", wake);
      off();
      signedIn();
    };
  }, [vaultPath, apply, run]);

  const [asked, setAsked] = useState(0);
  const syncSoon = useCallback(() => setAsked((n) => n + 1), []);

  const first = useRef(true);
  // biome-ignore lint/correctness/useExhaustiveDependencies: changeKey and asked are the triggers, not values read here
  useEffect(() => {
    if (first.current) {
      first.current = false;
      return;
    }
    const timer = setTimeout(() => run(), AFTER_CHANGE_MS);
    return () => clearTimeout(timer);
  }, [changeKey, asked, run]);

  return syncSoon;
}
