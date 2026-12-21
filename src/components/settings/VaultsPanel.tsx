import { useEffect, useState } from "react";
import { useUnpairedRemotes } from "../../hooks/useUnpairedRemotes";
import type { Vaults } from "../../hooks/useVaults";
import { IS_MOBILE } from "../../lib/platform";
import { exportVault } from "../../lib/vault/vaultExport";
import type { VaultEntry } from "../../lib/vault/vaultList";
import AddVaultDialog from "../dialogs/AddVaultDialog";
import Button from "../ui/Button";
import VaultCard from "./VaultCard";
import { type AddResult, downloadAll, downloadVault } from "./vaultAdd";

interface VaultsPanelProps {
  vaults: Vaults;
  /** Something to tell the person on arrival (the header's "Add vault" was refused) */
  initialMessage: string | null;
  /** Closes Settings: a vault that was just opened is what the person wants to see */
  onClose: () => void;
  /** Shows the Account section (a vault cannot sync before the device is signed in) */
  onOpenAccount: () => void;
}

// The vaults, one card each (VaultCard): open, rename, order, export, remove, choose which ones AI assistants may use and which ones sync.
// This is the list: the vaults of this device, then the vaults of the account that this device lacks (the account is where the vaults
// live, so they are listed too, with Download), what a card reports back, and the Add a vault dialog.
function VaultsPanel({
  vaults,
  initialMessage,
  onClose,
  onOpenAccount,
}: VaultsPanelProps) {
  const { recheck } = vaults;
  // The vaults of the account that this device does not have, to download and for joining one
  const { remotes, refresh } = useUnpairedRemotes(vaults.vaults);
  // What is being downloaded: a vault of the account (its id) or "all"; one download at a time (each picks a folder or opens a vault)
  const [downloading, setDownloading] = useState<string | null>(null);
  const [adding, setAdding] = useState(false);
  const [message, setMessage] = useState<string | null>(initialMessage);
  const [notice, setNotice] = useState<string | null>(null);
  // The vault whose zip is being made (one at a time: the phone's "Save as" screen is one screen)
  const [exporting, setExporting] = useState<string | null>(null);

  // A folder may have been deleted, or a drive connected, since the list was last looked at
  useEffect(() => {
    recheck();
  }, [recheck]);

  const open = async (vault: VaultEntry) => {
    setMessage(null);
    if ((await vaults.switchTo(vault.path)) === "opened") onClose();
  };

  // Android: the last vault has no Delete, so the app always has one
  const erase = async (vault: VaultEntry) => {
    if ((await vaults.erase(vault.path)) === "failed")
      setMessage(
        `"${vault.name}" is gone from the list, but its files could not be deleted.`,
      );
  };

  const bring = async (what: string, job: () => Promise<AddResult>) => {
    setMessage(null);
    setNotice(null);
    setDownloading(what);
    const result = await job();
    setDownloading(null);
    // The vault that came (the first one, for all) is open now: Settings closes to show it
    if (result.added) onClose();
    else setMessage(result.message);
  };

  const exportZip = async (vault: VaultEntry) => {
    setMessage(null);
    setNotice(null);
    setExporting(vault.path);
    try {
      if ((await exportVault(vault)) === "saved")
        setNotice(`Saved a zip of "${vault.name}".`);
    } catch (err) {
      console.error("[VaultsPanel]", err);
      setMessage(`"${vault.name}" could not be saved as a zip.`);
    } finally {
      setExporting(null);
    }
  };

  const rename = (vault: VaultEntry, name: string) => {
    if (!vaults.rename(vault.path, name))
      setMessage(`Another vault is already called "${name}".`);
  };

  return (
    <>
      <ul className="settings__cards">
        {vaults.vaults.map((vault, index) => (
          <VaultCard
            key={vault.path}
            vault={vault}
            index={index}
            vaults={vaults}
            remotes={remotes}
            exporting={exporting}
            onOpen={() => open(vault)}
            onRename={(name) => rename(vault, name)}
            onExport={() => exportZip(vault)}
            onRemove={() => {
              setNotice(null);
              if (IS_MOBILE) erase(vault);
              else vaults.remove(vault.path);
            }}
            onAction={() => setMessage(null)}
            onOpenAccount={onOpenAccount}
            onJoined={refresh}
          />
        ))}
        {remotes?.map((remote) => (
          <li key={remote.id}>
            <div className="settings__group settings__group--remote">
              <section className="settings__field">
                <h3 className="settings__label">{remote.name}</h3>
                <Button
                  size="sm"
                  className="settings__control"
                  disabled={downloading !== null}
                  onClick={() =>
                    void bring(remote.id, () => downloadVault(vaults, remote))
                  }
                >
                  {downloading === remote.id ? "Downloading…" : "Download"}
                </Button>
                <p className="settings__muted">
                  On your account, not on this device
                </p>
              </section>
            </div>
          </li>
        ))}
      </ul>

      {message && (
        <p className="settings__error" role="alert">
          {message}
        </p>
      )}
      {notice && (
        <p className="settings__text" role="status">
          {notice}
        </p>
      )}

      <div className="settings__row">
        <Button
          variant="primary"
          onClick={() => {
            setMessage(null);
            setAdding(true);
          }}
        >
          Add vault…
        </Button>
        {remotes && remotes.length > 1 && (
          <Button
            disabled={downloading !== null}
            onClick={() =>
              void bring("all", () => downloadAll(vaults, remotes))
            }
          >
            {downloading === "all" ? "Downloading…" : "Download all"}
          </Button>
        )}
      </div>
      {adding && (
        <AddVaultDialog
          vaults={vaults}
          onClose={() => setAdding(false)}
          // The vault that was added is open now: Settings closes to show it (a synced one is filling up)
          onAdded={onClose}
          onOpenAccount={onOpenAccount}
        />
      )}
    </>
  );
}

export default VaultsPanel;
