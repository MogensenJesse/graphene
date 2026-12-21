import { getVersion } from "@tauri-apps/api/app";
import { nanoid } from "nanoid";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { perfMark } from "../lib/perf";
import { IS_MOBILE } from "../lib/platform";
import { startVault } from "../lib/vault/startVault";
import {
  deletePrivateVaultFolder,
  loadVaultConfig,
  makePrivateVaultFolder,
  saveVaultConfig,
  vaultFolderExists,
  withPrivateVault,
} from "../lib/vault/vault";
import {
  addVault,
  EMPTY_CONFIG,
  findVault,
  moveVault,
  nameTaken,
  pathKey,
  removeVault,
  renameVault,
  setActive,
  setAssistantAccess,
  setSyncOff,
  type VaultConfig,
  type VaultEntry,
  type VaultProblem,
} from "../lib/vault/vaultList";
import { useLatest } from "./useLatest";

/** How a vault is added: `open` (default true) makes it the open one, `syncOff` keeps it on this device only. */
export interface AddOptions {
  open?: boolean;
  syncOff?: boolean;
}

type CreateResult = "created" | "empty" | "taken" | "unsaved" | "failed";
type EraseResult = "erased" | "last" | "unsaved" | "failed";

export interface Vaults {
  /** False until config.json has been read */
  ready: boolean;
  /** config.json could not be read: it was kept as config.json.bak and the list starts empty */
  corrupt: boolean;
  /** The saved list was empty at start: a new install (or every vault had been removed) */
  firstRun: boolean;
  /** At start the saved vault's folder was missing and another vault was opened instead: their names, for a notice (null otherwise) */
  fellBack: { wanted: string; opened: string } | null;
  vaults: VaultEntry[];
  /** The open vault; null when there are none (the first-run screen) */
  active: string | null;
  /** Whether the folder of this vault was missing the last time it was looked at */
  isMissing: (path: string) => boolean;
  /** Looks at every folder again (a drive came back, a folder was deleted) */
  recheck: () => Promise<void>;
  /** "missing": the folder is gone. "unsaved": a note or a task could not be saved, so the switch was held back once (the toast says so) */
  switchTo: (path: string) => Promise<"opened" | "missing" | "unsaved">;
  /** Adds the folder and opens it. A problem (already a vault, overlaps one) means nothing was added; so does null when the unsaved changes held it back (the toast says so). */
  add: (path: string, options?: AddOptions) => Promise<VaultProblem | null>;
  /** Takes it off the list; the folder and its notes stay on disk. False when the unsaved changes held it back (the open vault stays). */
  remove: (path: string) => Promise<boolean>;
  /**
   * Android: a new, empty vault in the app's own storage, opened at once. "unsaved": the unsaved changes held it back (the toast says
   * so); "failed": the folder could not be made. `prepare` gets the folder's path once it is made, before the vault opens (a vault
   * that downloads from the server is told what to download there).
   */
  create: (
    name: string,
    prepare?: (path: string) => void,
    options?: AddOptions,
  ) => Promise<CreateResult>;
  /**
   * Android, first run: makes the app's own vault `Notes` and opens it. The first start does not make it itself, so that the
   * welcome screen can ask for the sign-in first (and offer the vaults of the account instead). When it fails, nothing changes.
   */
  startPrivate: () => Promise<void>;
  /**
   * Android: takes it off the list AND deletes its folder, with every note in it. Never the last vault: the app would have none and no
   * way to make one. "failed": it is off the list but its files could not be deleted.
   */
  erase: (path: string) => Promise<EraseResult>;
  /** False when the name is empty or taken */
  rename: (path: string, name: string) => boolean;
  move: (path: string, delta: -1 | 1) => void;
  setAssistantAccess: (path: string, assistantAccess: boolean) => void;
  /** The person keeps this vault on this device only (true), or lets the account sync it again (false). Does not start or stop a sync. */
  setSyncOff: (path: string, syncOff: boolean) => void;
}

async function missingKeys(vaults: VaultEntry[]): Promise<Set<string>> {
  const found = await Promise.all(
    vaults.map(async (v) => [v, await vaultFolderExists(v.path)] as const),
  );
  return new Set(found.filter(([, ok]) => !ok).map(([v]) => pathKey(v.path)));
}

/**
 * The list of vaults and which one is open. Every change is saved at once (config.json is a full snapshot of
 * this list). `flushNow` saves what is typed in the editor; it runs before the open vault changes, so that
 * note lands in the vault it was written in. `canLeave` saves and waits first, and says no (after telling the person)
 * when a note or a task could not be saved: the open vault changes only when it says yes.
 */
export function useVaults(
  flushNow: () => void,
  canLeave: () => Promise<boolean>,
): Vaults {
  const [config, setConfig] = useState<VaultConfig>(EMPTY_CONFIG);
  const [ready, setReady] = useState(false);
  const [corrupt, setCorrupt] = useState(false);
  const [firstRun, setFirstRun] = useState(false);
  const [fellBack, setFellBack] = useState<Vaults["fellBack"]>(null);
  const [missing, setMissing] = useState<ReadonlySet<string>>(new Set());
  // Handlers can run twice before a render: they build on this, not on the state of their last render
  const configRef = useRef<VaultConfig>(EMPTY_CONFIG);
  const switching = useRef(false);
  const flush = useLatest(flushNow);
  const leave = useLatest(canLeave);

  const commit = useCallback((next: VaultConfig) => {
    configRef.current = next;
    setConfig(next);
    saveVaultConfig(next).catch((err) =>
      console.error("[vaults] could not save the vault list:", err),
    );
  }, []);

  const markMissing = useCallback((path: string, isMissing: boolean) => {
    setMissing((prev) => {
      const next = new Set(prev);
      if (isMissing) next.add(pathKey(path));
      else next.delete(pathKey(path));
      return next;
    });
  }, []);

  const recheck = useCallback(async () => {
    setMissing(await missingKeys(configRef.current.vaults));
  }, []);

  // Start: the saved vault, or the first one whose folder is there. Not saved: only a change by the person is.
  useEffect(() => {
    let cancelled = false;
    // One call to Rust gives the file and which folders are there: no round trip per vault after it
    loadVaultConfig().then(({ config: read, corrupt: bad, missing: gone }) => {
      if (cancelled) return;
      const { config: start, fellBack: fell } = startVault(read, gone);
      configRef.current = start;
      setConfig(start);
      if (fell)
        setFellBack({ wanted: fell.wanted.name, opened: fell.opened.name });
      setMissing(gone);
      setCorrupt(bad);
      setFirstRun(!bad && read.vaults.length === 0);
      perfMark("config-ready");
      setReady(true);
      // Say in config.json which Graphene wrote it, so an MCP server from an older install can tell it is behind (mcp/server.ts). Not
      // after a fallback: that would save the vault opened instead as the open one, which only a change by the person does.
      if (!bad && !fell && !IS_MOBILE)
        getVersion().then((version) => {
          const now = configRef.current;
          if (cancelled || !version || now.extra.appVersion === version) return;
          commit({ ...now, extra: { ...now.extra, appVersion: version } });
        }, console.error);
    });
    return () => {
      cancelled = true;
    };
  }, [commit]);

  // A drive that came back, or a folder deleted meanwhile, shows when the window gets focus
  useEffect(() => {
    window.addEventListener("focus", recheck);
    return () => window.removeEventListener("focus", recheck);
  }, [recheck]);

  const switchTo = useCallback(
    async (path: string) => {
      const target = findVault(configRef.current.vaults, path);
      if (!target || switching.current) return "missing";
      if (pathKey(target.path) === pathKey(configRef.current.active ?? ""))
        return "opened";
      switching.current = true;
      try {
        const there = await vaultFolderExists(target.path);
        markMissing(target.path, !there);
        if (!there) return "missing";
        if (!(await leave.current())) return "unsaved";
        flush.current(); // what was typed while it waited
        commit(setActive(configRef.current, target.path));
        return "opened";
      } finally {
        switching.current = false;
      }
    },
    [commit, flush, leave, markMissing],
  );

  const add = useCallback(
    async (path: string, { open = true, syncOff = false }: AddOptions = {}) => {
      if (open && !(await leave.current())) return null;
      const result = addVault(configRef.current, path, undefined, syncOff);
      if ("kind" in result) return result;
      if (open) flush.current(); // what was typed while it waited
      markMissing(path, false);
      commit(
        open ? setActive(result.config, result.entry.path) : result.config,
      );
      return null;
    },
    [commit, flush, leave, markMissing],
  );

  const remove = useCallback(
    async (path: string): Promise<boolean> => {
      const wasOpen = pathKey(configRef.current.active ?? "") === pathKey(path);
      let heir: string | undefined;
      if (wasOpen) {
        // The first of the others whose folder is there; removeVault falls back to the first one
        for (const v of configRef.current.vaults) {
          if (pathKey(v.path) === pathKey(path)) continue;
          if (await vaultFolderExists(v.path)) {
            heir = v.path;
            break;
          }
        }
        if (!(await leave.current())) return false;
        flush.current(); // what was typed while it waited
      }
      const rest = removeVault(configRef.current, path);
      commit(heir ? setActive(rest, heir) : rest);
      return true;
    },
    [commit, flush, leave],
  );

  const create = useCallback(
    async (
      name: string,
      prepare?: (path: string) => void,
      { open = true, syncOff = false }: AddOptions = {},
    ): Promise<CreateResult> => {
      const clean = name.trim();
      if (clean === "") return "empty";
      if (nameTaken(configRef.current.vaults, clean)) return "taken";
      if (switching.current) return "failed"; // a second tap while the first is still making it
      switching.current = true;
      try {
        if (open && !(await leave.current())) return "unsaved";
        const path = await makePrivateVaultFolder(nanoid());
        const result = addVault(configRef.current, path, clean, syncOff);
        if ("kind" in result) return "failed"; // a folder of its own cannot overlap another vault
        prepare?.(path);
        if (open) flush.current(); // what was typed while it waited
        markMissing(path, false);
        commit(
          open ? setActive(result.config, result.entry.path) : result.config,
        );
        return "created";
      } catch (err) {
        console.error("[vaults] could not make the vault:", err);
        return "failed";
      } finally {
        switching.current = false;
      }
    },
    [commit, flush, leave, markMissing],
  );

  const startPrivate = useCallback(async () => {
    const made = await withPrivateVault(configRef.current);
    const first = made.vaults[0];
    if (first) commit(setActive(made, first.path));
  }, [commit]);

  const erase = useCallback(
    async (path: string): Promise<EraseResult> => {
      if (configRef.current.vaults.length <= 1) return "last";
      if (!(await remove(path))) return "unsaved";
      try {
        await deletePrivateVaultFolder(path);
        return "erased";
      } catch (err) {
        console.error("[vaults] could not delete the vault's files:", err);
        return "failed";
      }
    },
    [remove],
  );

  const rename = useCallback(
    (path: string, name: string) => {
      const next = renameVault(configRef.current, path, name);
      if (next) commit(next);
      return next !== null;
    },
    [commit],
  );

  const move = useCallback(
    (path: string, delta: -1 | 1) =>
      commit(moveVault(configRef.current, path, delta)),
    [commit],
  );

  const allowAssistants = useCallback(
    (path: string, assistantAccess: boolean) =>
      commit(setAssistantAccess(configRef.current, path, assistantAccess)),
    [commit],
  );

  const keepHere = useCallback(
    (path: string, syncOff: boolean) =>
      commit(setSyncOff(configRef.current, path, syncOff)),
    [commit],
  );

  const isMissing = useCallback(
    (path: string) => missing.has(pathKey(path)),
    [missing],
  );
  const active = findVault(config.vaults, config.active)?.path ?? null;

  // One object until something in it changes: it is a prop of the whole tree, and a new one on every render (the update
  // check alone changes App's state three times) would render it all again
  return useMemo(
    () => ({
      ready,
      corrupt,
      firstRun,
      fellBack,
      vaults: config.vaults,
      active,
      isMissing,
      recheck,
      switchTo,
      add,
      remove,
      create,
      startPrivate,
      erase,
      rename,
      move,
      setAssistantAccess: allowAssistants,
      setSyncOff: keepHere,
    }),
    [
      ready,
      corrupt,
      firstRun,
      fellBack,
      config.vaults,
      active,
      isMissing,
      recheck,
      switchTo,
      add,
      remove,
      create,
      startPrivate,
      erase,
      rename,
      move,
      allowAssistants,
      keepHere,
    ],
  );
}
