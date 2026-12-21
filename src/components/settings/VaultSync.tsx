// The sync side of the Vaults section: the switch on each vault (on by default for a paid account, see lib/sync/autoSync.ts) and, for a
// vault that does not sync yet, joining a vault of the account. (A vault that is on the account and not on this device is brought here from
// the Add a vault dialog or "Download all" at the top of the section.)
import { useEffect, useState, useSyncExternalStore } from "react";
import { getSession, subscribeSession } from "../../lib/sync/account";
import type { ScopeInfo } from "../../lib/sync/neonApi";
import {
  deleteSyncedCopy,
  joinVault,
  pairedScope,
  startSyncing,
  stopSyncing,
  syncVaultNow,
} from "../../lib/sync/service";
import { clock } from "../../lib/sync/syncMark";
import { explain } from "../../lib/sync/syncMessages";
import { getStatus, subscribeStatus } from "../../lib/sync/syncStatus";
import type { VaultEntry } from "../../lib/vault/vaultList";
import Button from "../ui/Button";
import Checkbox from "../ui/Checkbox";
import ConfirmBar from "../ui/ConfirmBar";

interface VaultSyncProps {
  vault: VaultEntry;
  missing: boolean;
  /** This is the vault that is open: only that one syncs (see useSync). */
  open: boolean;
  onOpenAccount: () => void;
  /** The vaults of the account that this device does not have; null while signed out or not looked up yet */
  remotes: ScopeInfo[] | null;
  /** The person keeps this vault on this device only (true), or lets the account sync it (false) */
  setSyncOff: (syncOff: boolean) => void;
  /** A vault of the account was joined: the list of what this device lacks is to be looked up again */
  onJoined: () => void;
}

const nameKey = (name: string) => name.trim().toLowerCase();

/** "Sync this vault": on makes a vault on the server from this one and uploads it; off stops here and leaves every copy as it is. */
export function VaultSync({
  vault,
  missing,
  open,
  onOpenAccount,
  remotes,
  setSyncOff,
  onJoined,
}: VaultSyncProps) {
  const session = useSyncExternalStore(subscribeSession, getSession);
  const status = useSyncExternalStore(subscribeStatus, () =>
    getStatus(vault.path),
  );
  // undefined until the state file has been looked at
  const [scope, setScope] = useState<string | null | undefined>(undefined);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [deleting, setDeleting] = useState(false);
  const [joining, setJoining] = useState<ScopeInfo | null>(null);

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

  const toggle = async (on: boolean) => {
    setBusy(true);
    setError(null);
    try {
      if (on) {
        await startSyncing(vault.path, vault.name);
        setSyncOff(false);
      } else {
        await stopSyncing(vault.path);
        setSyncOff(true);
      }
      setScope(await pairedScope(vault.path));
    } catch (err) {
      setError(explain(err));
    } finally {
      setBusy(false);
    }
  };

  const join = async (remote: ScopeInfo) => {
    setJoining(null);
    setBusy(true);
    setError(null);
    try {
      await joinVault(vault.path, remote.id);
      setSyncOff(false);
      setScope(await pairedScope(vault.path));
      onJoined();
    } catch (err) {
      setError(explain(err));
    } finally {
      setBusy(false);
    }
  };

  const eraseCopy = async (id: string) => {
    setDeleting(false);
    setBusy(true);
    setError(null);
    try {
      await deleteSyncedCopy(vault.path, id);
      setSyncOff(true); // it would start again by itself otherwise
      setScope(await pairedScope(vault.path));
    } catch (err) {
      setError(explain(err));
    } finally {
      setBusy(false);
    }
  };

  if (scope === undefined || missing) return null;
  const message = error ?? (status.state === "error" ? status.message : null);
  // The vault of the account that has this vault's name comes first: it is most likely the same vault
  const joinable = [...(remotes ?? [])].sort(
    (a, b) =>
      Number(nameKey(b.name) === nameKey(vault.name)) -
      Number(nameKey(a.name) === nameKey(vault.name)),
  );
  return (
    <div className="settings__vault-sync">
      <p className="settings__vault-sync-title">Sync</p>
      {/* biome-ignore lint/a11y/noLabelWithoutControl: Checkbox renders an <input> */}
      <label className="settings__check">
        <Checkbox
          checked={scope !== null}
          disabled={busy || (scope === null && !session)}
          onChange={(e) => void toggle(e.target.checked)}
        />
        Sync this vault
      </label>
      {scope !== null && (
        <p className="settings__muted">
          Syncs by itself. Untick the box to keep this vault on this device
          only.
        </p>
      )}
      {scope === null && vault.syncOff && (
        <p className="settings__muted">
          This vault stays on this device. Tick the box to keep it the same on
          your other devices. Needs a paid account.
        </p>
      )}
      {scope === null && !vault.syncOff && (
        <p className="settings__muted">
          Syncs by itself on a paid account. Tick the box to start it now.
        </p>
      )}
      {scope === null && !session && (
        <p className="settings__muted">
          <Button variant="link" onClick={onOpenAccount}>
            Sign in
          </Button>{" "}
          to sync this vault across your devices.
        </p>
      )}
      {scope === null && session && joinable.length > 0 && (
        <div className="settings__vault-join">
          <p className="settings__vault-sync-title">
            Join a vault on your account
          </p>
          <p className="settings__muted">
            Merges the notes here with that vault. Nothing is deleted.
          </p>
          {joinable.map((remote) => (
            <div key={remote.id} className="settings__vault-head">
              <span className="settings__vault-name">{remote.name}</span>
              {nameKey(remote.name) === nameKey(vault.name) && (
                <span className="settings__tag">Same name</span>
              )}
              <Button
                size="sm"
                disabled={busy || joining !== null}
                onClick={() => setJoining(remote)}
              >
                Join…
              </Button>
            </div>
          ))}
          {joining && (
            <ConfirmBar
              question={`Merge "${vault.name}" with "${joining.name}" on your account? A note that is in both is combined. When both changed the same words, the text here stays and the account's becomes a "(conflict copy)". Nothing is deleted.`}
              confirmLabel="Merge"
              onConfirm={() => void join(joining)}
              onCancel={() => setJoining(null)}
            />
          )}
        </div>
      )}
      {scope !== null && status.state === "syncing" && (
        <p className="settings__muted">{status.message ?? "Syncing…"}</p>
      )}
      {scope !== null && !open && (
        <p className="settings__muted">Syncs while it is the open vault.</p>
      )}
      {scope !== null && status.state === "idle" && status.at !== null && (
        <p className="settings__muted">Synced at {clock(status.at)}.</p>
      )}
      {scope !== null && status.state === "idle" && status.message && (
        <p className="settings__muted">{status.message}</p>
      )}
      {message && (
        <p className="settings__error" role="alert">
          {message}
        </p>
      )}
      {scope !== null && session && status.state !== "syncing" && !deleting && (
        <div className="settings__row">
          <Button size="sm" onClick={() => void syncVaultNow(vault.path)}>
            Sync now
          </Button>
          <Button
            size="sm"
            variant="danger"
            disabled={busy}
            onClick={() => {
              setError(null);
              setDeleting(true);
            }}
          >
            Delete synced copy
          </Button>
        </div>
      )}
      {scope !== null && session && deleting && (
        <ConfirmBar
          question={`Delete the copy of "${vault.name}" on the server, with its history and pictures? The notes stay here and on your other devices, but this vault stops syncing. This cannot be undone.`}
          confirmLabel="Delete copy"
          onConfirm={() => void eraseCopy(scope)}
          onCancel={() => setDeleting(false)}
        />
      )}
    </div>
  );
}
