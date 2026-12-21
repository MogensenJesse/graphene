import { useEffect, useState, useSyncExternalStore } from "react";
import type { Vaults } from "../../hooks/useVaults";
import { joinPath } from "../../lib/paths";
import { IS_MOBILE, PRIVATE_VAULT_NOTICE } from "../../lib/platform";
import { getSession, subscribeSession } from "../../lib/sync/account";
import type { ScopeInfo } from "../../lib/sync/neonApi";
import { pairedScope, remoteVaults } from "../../lib/sync/service";
import { explain } from "../../lib/sync/syncMessages";
import { pickVaultPath } from "../../lib/vault/vault";
import { newVaultNameProblem } from "../../lib/vault/vaultList";
import {
  type AddResult,
  createVault,
  downloadAll,
  downloadVault,
  openFolder,
} from "../settings/vaultAdd";
import Button from "../ui/Button";
import Checkbox from "../ui/Checkbox";
import Modal from "../ui/Modal";
import Segmented from "../ui/Segmented";

type Way = "create" | "open" | "account";

const WAYS: { value: Way; label: string }[] = [
  { value: "create", label: "New vault" },
  ...(IS_MOBILE ? [] : [{ value: "open" as const, label: "Open a folder" }]),
  { value: "account", label: "From your account" },
];

interface AddVaultDialogProps {
  vaults: Vaults;
  onClose: () => void;
  /** A vault was added and is the open one: the caller closes whatever it wants to (Settings closes itself). */
  onAdded: () => void;
  /** Shows the Account section: a vault cannot come from the account before the device is signed in. */
  onOpenAccount: () => void;
}

// The one place to get a vault: make a new one, open a folder that has notes, or bring one from the account (a synced vault that
// is on another device). Whether a vault syncs is its own switch in Settings > Vaults.
function AddVaultDialog({
  vaults,
  onClose,
  onAdded,
  onOpenAccount,
}: AddVaultDialogProps) {
  const session = useSyncExternalStore(subscribeSession, getSession);
  const [way, setWay] = useState<Way>("create");
  const [name, setName] = useState("");
  // A paid account syncs a vault by itself; unticked keeps this one on this device only
  const [sync, setSync] = useState(true);
  // Where the new folder goes (a computer; Android keeps its vaults in the app's own storage)
  const [location, setLocation] = useState<string | null>(null);
  // The vaults of the account this device does not have yet; null while they are being looked up
  const [remotes, setRemotes] = useState<ScopeInfo[] | null>(null);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<string | null>(null);

  useEffect(() => {
    if (way !== "account" || !session) return;
    let cancelled = false;
    (async () => {
      try {
        const here = new Set(
          await Promise.all(vaults.vaults.map((v) => pairedScope(v.path))),
        );
        const found = (await remoteVaults()).filter((s) => !here.has(s.id));
        if (!cancelled) setRemotes(found);
      } catch (err) {
        if (cancelled) return;
        setRemotes([]);
        setMessage(explain(err));
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [way, session, vaults.vaults]);

  const run = async (action: () => Promise<AddResult>) => {
    setBusy(true);
    setMessage(null);
    const result = await action();
    setBusy(false);
    if (result.added) onAdded();
    else setMessage(result.message);
  };

  const nameProblem = newVaultNameProblem(name, vaults.vaults, !IS_MOBILE);
  const canCreate = !nameProblem && (IS_MOBILE || location !== null);
  const create = () => {
    if (canCreate)
      void run(() => createVault(vaults, name, location, !sync && !!session));
  };

  const chooseLocation = async () => {
    try {
      const chosen = await pickVaultPath();
      if (chosen) setLocation(chosen);
    } catch (err) {
      console.error("[AddVaultDialog]", err);
      setMessage("That folder could not be chosen.");
    }
  };

  // Only for a device that is signed in: the account is what a vault would sync to
  const syncBox = session && (
    // biome-ignore lint/a11y/noLabelWithoutControl: Checkbox renders an <input>
    <label className="settings__check">
      <Checkbox checked={sync} onChange={(e) => setSync(e.target.checked)} />
      Sync this vault with your account (needs a paid account)
    </label>
  );

  const signIn = () => {
    onClose();
    onOpenAccount();
  };

  return (
    <Modal label="Add a vault" onClose={onClose} className="add-vault">
      <header className="modal__header">
        <h2 className="modal__title">Add a vault</h2>
      </header>
      <div className="modal__body add-vault__body">
        <Segmented
          label="Way to add a vault"
          value={way}
          options={WAYS}
          onChange={(next) => {
            setMessage(null);
            setWay(next);
          }}
        />

        {way === "create" && (
          <div className="add-vault__pane">
            <label className="settings__label" htmlFor="add-vault-name">
              Name
            </label>
            <input
              id="add-vault-name"
              className="settings__input"
              data-autofocus
              autoComplete="off"
              spellCheck={false}
              placeholder="My notes"
              value={name}
              onChange={(e) => setName(e.target.value)}
              onKeyDown={(e) => e.key === "Enter" && create()}
            />
            {name.trim() !== "" && nameProblem && (
              <p className="settings__error">{nameProblem}</p>
            )}
            {IS_MOBILE ? (
              <p className="settings__muted">{PRIVATE_VAULT_NOTICE}</p>
            ) : (
              <>
                <div className="add-vault__where">
                  <Button size="sm" onClick={() => void chooseLocation()}>
                    {location ? "Change location…" : "Choose location…"}
                  </Button>
                  <span className="settings__vault-path">
                    {location
                      ? joinPath(location, name.trim() || "…")
                      : "Where the new folder goes"}
                  </span>
                </div>
                <p className="settings__muted">
                  Graphene makes a new, empty folder with this name there.
                </p>
              </>
            )}
            {syncBox}
          </div>
        )}

        {way === "open" && (
          <p className="settings__text">
            Use a folder that already has notes in it, for example one you used
            with another app. Its notes stay where they are. A folder cannot be
            inside another vault.
          </p>
        )}
        {way === "open" && syncBox}

        {way === "account" &&
          (!session ? (
            <p className="settings__text">
              Sign in to bring a synced vault from your other devices to this
              one.
            </p>
          ) : remotes === null ? (
            <p className="settings__muted">Looking for your vaults…</p>
          ) : remotes.length === 0 ? (
            <p className="settings__text">
              There is no other synced vault on your account.
            </p>
          ) : (
            <>
              {remotes.length > 1 && (
                <div className="settings__row">
                  <Button
                    size="sm"
                    disabled={busy}
                    onClick={() => void run(() => downloadAll(vaults, remotes))}
                  >
                    Download all
                  </Button>
                </div>
              )}
              <ul className="settings__vaults">
                {remotes.map((remote) => (
                  <li key={remote.id} className="settings__vault">
                    <div className="settings__vault-head">
                      <span className="settings__vault-name">
                        {remote.name}
                      </span>
                      <Button
                        size="sm"
                        disabled={busy}
                        onClick={() =>
                          void run(() => downloadVault(vaults, remote))
                        }
                      >
                        {IS_MOBILE ? "Download" : "Download into a folder…"}
                      </Button>
                    </div>
                  </li>
                ))}
              </ul>
            </>
          ))}
      </div>
      <footer className="modal__footer">
        {message && (
          <p className="settings__error" role="alert">
            {message}
          </p>
        )}
        <div className="modal__actions">
          <Button onClick={onClose}>Cancel</Button>
          {way === "create" && (
            <Button
              variant="primary"
              disabled={busy || !canCreate}
              onClick={create}
            >
              Create vault
            </Button>
          )}
          {way === "open" && (
            <Button
              variant="primary"
              disabled={busy}
              onClick={() =>
                void run(() => openFolder(vaults, !sync && !!session))
              }
            >
              Choose folder…
            </Button>
          )}
          {way === "account" && !session && (
            <Button variant="primary" onClick={signIn}>
              Sign in
            </Button>
          )}
        </div>
      </footer>
    </Modal>
  );
}

export default AddVaultDialog;
