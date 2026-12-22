import {
  type Dispatch,
  type SetStateAction,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { perfMark, perfMarkAfterPaint } from "../lib/perf";
import { reportNotice } from "../lib/reportError";
import { conflictCopies } from "../lib/sync/syncMessages";
import { loadVault } from "../lib/vault/itemFiles";
import { showWindow } from "../lib/windowShow";
import type { Folder, Item } from "../types";
import type { useItems } from "./useItems";
import { useSync } from "./useSync";
import type { useTasks } from "./useTasks";
import { useVaultGone } from "./useVaultGone";
import { useVaultRefresh } from "./useVaultRefresh";

type Items = ReturnType<typeof useItems>;
type GoneDeps = Parameters<typeof useVaultGone>[0];
type RefreshDeps = Parameters<typeof useVaultRefresh>[0];

/**
 * Lists the vault from the Rust scan on mount: every note without its text, so the sidebar paints at once; the texts follow in the
 * background (useBodies) and the trash is only counted (it is listed when its view opens). A folder that cannot be opened is shown
 * as such (VaultUnavailable), not as an empty vault: saving into it would create it again. `retryLoad` is its "Try again".
 */
export function useVaultLoad({
  vaultPath,
  items,
  scanned,
  adoptScan,
  setFolders,
}: {
  vaultPath: string;
  items: Item[];
  scanned: boolean;
  adoptScan: Items["adoptScan"];
  setFolders: Dispatch<SetStateAction<Folder[]>>;
}) {
  const [loadFailed, setLoadFailed] = useState(false);
  const [loadTry, setLoadTry] = useState(0);
  // biome-ignore lint/correctness/useExhaustiveDependencies: loadTry is the "try again" trigger
  useEffect(() => {
    loadVault(vaultPath)
      .then((scan) => {
        adoptScan(scan);
        setFolders(scan.folders);
        setLoadFailed(false);
        perfMark("items-set");
      })
      .catch((err) => {
        console.error(err);
        setLoadFailed(true);
      });
  }, [vaultPath, loadTry, adoptScan, setFolders]);
  useEffect(() => {
    if (items.length) perfMarkAfterPaint("first-populated-paint");
  }, [items]);
  // The window starts hidden (see windowShow.ts): this vault's first screen is committed, the list or VaultUnavailable
  useEffect(() => {
    if (scanned || loadFailed) showWindow();
  }, [scanned, loadFailed]);
  const retryLoad = useCallback(() => setLoadTry((n) => n + 1), []);
  return { loadFailed, setLoadFailed, retryLoad };
}

type VaultLiveInput = Pick<
  RefreshDeps,
  | "vaultPath"
  | "itemsRef"
  | "setItems"
  | "setFolders"
  | "editingIdRef"
  | "files"
  | "onReopenEditor"
  | "onConflict"
> &
  Pick<
    GoneDeps,
    | "loadFailed"
    | "setLoadFailed"
    | "isDirtyEdit"
    | "unsaved"
    | "tasksUnsaved"
    | "adoptScan"
  > & {
    items: Item[];
    folders: Folder[];
    scanned: boolean;
    /** Loads the vault again (`retryLoad` of useVaultLoad) */
    onRetryLoad: () => void;
    tasksApi: ReturnType<typeof useTasks>;
    rereadTrash: Items["rereadTrash"];
    settled: Items["settled"];
  };

/**
 * The vault as the world changes it: notes changed outside Graphene show up when the window gets focus (and a change to the open note
 * while it stays focused), a vault folder that goes missing is shown as such, and a vault that syncs is kept in step with the server.
 * Returns `vaultMissing` (the bar over a working app), `refreshVault` (its "Try again") and `syncSoon` (see useSync).
 */
export function useVaultLive({
  vaultPath,
  itemsRef,
  items,
  folders,
  setItems,
  setFolders,
  editingIdRef,
  isDirtyEdit,
  unsaved,
  tasksUnsaved,
  files,
  settled,
  scanned,
  loadFailed,
  setLoadFailed,
  adoptScan,
  onReopenEditor,
  onConflict,
  onRetryLoad,
  tasksApi,
  rereadTrash,
}: VaultLiveInput) {
  const { vaultMissing, handleVaultGone, handleVaultBack } = useVaultGone({
    loadFailed,
    setLoadFailed,
    isDirtyEdit,
    unsaved,
    tasksUnsaved,
    editingIdRef,
    adoptScan,
    setFolders,
  });

  // The vault folder was away and is back: the tasks were not read while it was
  const away = loadFailed || vaultMissing;
  const wasAway = useRef(away);
  const reloadTasks = tasksApi.reload;
  useEffect(() => {
    if (wasAway.current && !away) void reloadTasks();
    wasAway.current = away;
  }, [away, reloadTasks]);

  // Notes changed outside Graphene show up when the window gets focus, and a change to the open note while it stays focused
  const refreshVault = useVaultRefresh({
    vaultPath,
    itemsRef,
    setItems,
    setFolders,
    editingIdRef,
    isEditorDirty: isDirtyEdit,
    unsaved,
    onReopenEditor,
    onConflict,
    files,
    ready: scanned,
    unavailable: loadFailed,
    missing: vaultMissing,
    onVaultGone: handleVaultGone,
    onVaultBack: handleVaultBack,
    onRetryLoad,
  });

  // A vault that syncs is brought up to date at start, on coming back to the window and a few seconds after a change; what the
  // sync wrote into the vault is read in the same way as a change made outside Graphene. The trash is read after the notes, since
  // a note the sync moved into it is still in the list of live notes until the rescan has landed
  // biome-ignore lint/correctness/useExhaustiveDependencies: a new key whenever a note, folder or task changed
  const syncKey = useMemo(
    () => ({}),
    [items, folders, tasksApi.index, tasksApi.tasks],
  );
  const syncSoon = useSync({
    vaultPath,
    changeKey: syncKey,
    onApplied: (report) => {
      refreshVault().then(rereadTrash);
      tasksApi.reload();
      if (report.copies > 0) reportNotice(conflictCopies(report.copies));
    },
    settled: () => Promise.all([settled(), tasksApi.settled()]),
  });
  return { vaultMissing, refreshVault, syncSoon };
}
