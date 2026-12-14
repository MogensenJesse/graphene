// The sync side of the Vaults section: the switch on each vault. (A vault that is on the account and not on this device is brought
// here from the Add a vault dialog.)
import { useEffect, useState, useSyncExternalStore } from "react";
import { getSession, subscribeSession } from "../../lib/sync/account";
import {
  deleteSyncedCopy,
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
}

/** "Sync this vault": on makes a vault on the server from this one and uploads it; off stops here and leaves every copy as it is. */
export function VaultSync({
  vault,
  missing,
  open,
  onOpenAccount,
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
      if (on) await startSyncing(vault.path, vault.name);
      else await stopSyncing(vault.path);
      setScope(await pairedScope(vault.path));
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
      setScope(await pairedScope(vault.path));
    } catch (err) {
      setError(explain(err));
    } finally {
      setBusy(false);
    }
  };

  if (scope === undefined || missing) return null;
  const message = error ?? (status.state === "error" ? status.message : null);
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
      {scope === null && (
        <p className="settings__muted">
          Keeps this vault the same on your other devices. Needs a paid account.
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
