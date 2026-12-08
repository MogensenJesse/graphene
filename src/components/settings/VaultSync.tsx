// The sync side of the Vaults section: the switch on each vault, and "Add synced vault" for a device that has none of it yet.
import { readDir } from "@tauri-apps/plugin-fs";
import { useEffect, useState, useSyncExternalStore } from "react";
import type { Vaults } from "../../hooks/useVaults";
import { IS_ANDROID } from "../../lib/platform";
import { getSession, subscribeSession } from "../../lib/sync/account";
import type { ScopeInfo } from "../../lib/sync/neonApi";
import {
  deleteSyncedCopy,
  expectDownload,
  pairedScope,
  remoteVaults,
  startSyncing,
  stopSyncing,
  syncVaultNow,
} from "../../lib/sync/service";
import { clock } from "../../lib/sync/syncMark";
import { explain } from "../../lib/sync/syncMessages";
import { getStatus, subscribeStatus } from "../../lib/sync/syncStatus";
import { pickVaultPath } from "../../lib/vault";
import { addVault, uniqueName, type VaultEntry } from "../../lib/vaultList";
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
      {/* biome-ignore lint/a11y/noLabelWithoutControl: Checkbox renders an <input> */}
      <label className="settings__check">
        <Checkbox
          checked={scope !== null}
          disabled={busy || (scope === null && !session)}
          onChange={(e) => void toggle(e.target.checked)}
        />
        Sync this vault
      </label>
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
          <Button variant="link" onClick={() => void syncVaultNow(vault.path)}>
            Sync now
          </Button>
          <Button
            variant="link"
            disabled={busy}
            onClick={() => {
              setError(null);
              setDeleting(true);
            }}
          >
            Delete synced copy…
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

interface AddSyncedProps {
  vaults: Vaults;
  onMessage: (text: string | null) => void;
  /** A vault was added: Settings closes to show it filling up. */
  onClose: () => void;
}

/**
 * Brings a vault from the server to this device as a NEW vault: an empty folder it downloads into (on Android a new vault of its own).
 * Never into notes that are already here, so a download cannot mix with them.
 */
export function AddSyncedVault({ vaults, onMessage, onClose }: AddSyncedProps) {
  const session = useSyncExternalStore(subscribeSession, getSession);
  const [choices, setChoices] = useState<ScopeInfo[] | null>(null);
  const [busy, setBusy] = useState(false);

  if (!session) return null;

  const look = async () => {
    onMessage(null);
    setBusy(true);
    try {
      const here = new Set(
        await Promise.all(vaults.vaults.map((v) => pairedScope(v.path))),
      );
      const found = (await remoteVaults()).filter((s) => !here.has(s.id));
      setChoices(found);
      if (found.length === 0)
        onMessage("There is no other synced vault on your account.");
    } catch (err) {
      onMessage(explain(err));
    } finally {
      setBusy(false);
    }
  };

  const download = async (remote: ScopeInfo) => {
    onMessage(null);
    setBusy(true);
    try {
      if (IS_ANDROID) {
        // Two vaults can have the same name on the server, and this device may have one of that name: the new vault gets a number
        const result = await vaults.create(
          uniqueName(remote.name, vaults.vaults),
          (path) => expectDownload(path, remote.id),
        );
        if (result === "created") onClose();
        else if (result === "taken")
          onMessage(`Another vault is already called "${remote.name}".`);
        else if (result !== "unsaved")
          onMessage("The vault could not be made.");
        return;
      }
      const chosen = await pickVaultPath();
      if (!chosen) return;
      if ((await readDir(chosen)).length > 0) {
        onMessage(
          "Choose an empty folder: a synced vault is downloaded into a new one, so it never mixes with notes already there.",
        );
        return;
      }
      const problem = addVault(
        { active: null, vaults: vaults.vaults, extra: {} },
        chosen,
      );
      if ("kind" in problem) {
        onMessage("That folder is already a vault, or overlaps one.");
        return;
      }
      expectDownload(chosen, remote.id);
      await vaults.add(chosen);
      onClose();
    } catch (err) {
      console.error("[VaultSync]", err);
      onMessage("That vault could not be added.");
    } finally {
      setBusy(false);
    }
  };

  return (
    <>
      <div className="settings__row">
        <Button disabled={busy} onClick={() => void look()}>
          Add synced vault…
        </Button>
      </div>
      {choices && choices.length > 0 && (
        <ul className="settings__vaults">
          {choices.map((s) => (
            <li key={s.id} className="settings__vault">
              <div className="settings__vault-head">
                <span className="settings__vault-name">{s.name}</span>
                <Button
                  variant="link"
                  disabled={busy}
                  onClick={() => void download(s)}
                >
                  {IS_ANDROID ? "Download" : "Download into a folder…"}
                </Button>
              </div>
            </li>
          ))}
        </ul>
      )}
    </>
  );
}
