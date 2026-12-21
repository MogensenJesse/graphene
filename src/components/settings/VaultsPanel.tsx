import { useEffect, useState } from "react";
import { useUnpairedRemotes } from "../../hooks/useUnpairedRemotes";
import type { Vaults } from "../../hooks/useVaults";
import { IS_MOBILE, PRIVATE_VAULT_NOTICE } from "../../lib/platform";
import { exportVault } from "../../lib/vault/vaultExport";
import type { VaultEntry } from "../../lib/vault/vaultList";
import AddVaultDialog from "../dialogs/AddVaultDialog";
import Button from "../ui/Button";
import Checkbox from "../ui/Checkbox";
import ConfirmBar from "../ui/ConfirmBar";
import {
  ChevronDownIcon,
  ChevronUpIcon,
  TextCursorInputIcon,
} from "../ui/Icon";
import IconButton from "../ui/IconButton";
import InlineInput from "../ui/InlineInput";
import Tooltip from "../ui/Tooltip";
import { VaultSync } from "./VaultSync";
import { downloadAll } from "./vaultAdd";

interface VaultsPanelProps {
  vaults: Vaults;
  /** Something to tell the person on arrival (the header's "Add vault" was refused) */
  initialMessage: string | null;
  /** Closes Settings: a vault that was just opened is what the person wants to see */
  onClose: () => void;
  /** Shows the Account section (a vault cannot sync before the device is signed in) */
  onOpenAccount: () => void;
}

// Add (the Add a vault dialog), open, rename, order, export and remove vaults, choose which ones AI assistants may use and which ones sync.
// On a phone (Android, iOS) the vaults are folders the app keeps inside its own storage (no folder picker, no assistants, no order): a new one needs a
// name, and deleting one deletes its notes, so its Delete offers a zip of them first.
function VaultsPanel({
  vaults,
  initialMessage,
  onClose,
  onOpenAccount,
}: VaultsPanelProps) {
  const { recheck } = vaults;
  // The vaults of the account that this device does not have, for "Download all" and for joining one
  const { remotes, refresh } = useUnpairedRemotes(vaults.vaults);
  const [downloading, setDownloading] = useState(false);
  const [renaming, setRenaming] = useState<string | null>(null);
  const [removing, setRemoving] = useState<string | null>(null);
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

  const downloadEverything = async () => {
    setMessage(null);
    setNotice(null);
    setDownloading(true);
    const result = await downloadAll(vaults, remotes ?? []);
    setDownloading(false);
    // The first one that came is open now: Settings closes to show it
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
    setRenaming(null);
    if (name === vault.name) return;
    if (!vaults.rename(vault.path, name))
      setMessage(`Another vault is already called "${name}".`);
  };

  return (
    <>
      <p className="settings__text">
        {IS_MOBILE
          ? `A vault is a separate set of notes. Switch between them from the top of the list. ${PRIVATE_VAULT_NOTICE}`
          : "A vault is a folder of notes. Switch between them from the top of the sidebar. Vaults cannot overlap: a folder may not be inside another vault."}
      </p>

      {remotes && remotes.length > 0 && (
        <div className="settings__row">
          <p className="settings__text">
            {remotes.length === 1
              ? "1 vault on your account is not on this device."
              : `${remotes.length} vaults on your account are not on this device.`}
          </p>
          <Button
            size="sm"
            disabled={downloading}
            onClick={() => void downloadEverything()}
          >
            {downloading
              ? "Downloading…"
              : remotes.length === 1
                ? "Download"
                : "Download all"}
          </Button>
        </div>
      )}

      <ul className="settings__vaults">
        {vaults.vaults.map((vault, index) => {
          const current = vault.path === vaults.active;
          const missing = vaults.isMissing(vault.path);
          return (
            <li key={vault.path} className="settings__vault">
              <div className="settings__vault-head">
                {renaming === vault.path ? (
                  <span className="settings__vault-rename" data-owns-escape>
                    <InlineInput
                      className="settings__input"
                      initial={vault.name}
                      ariaLabel={`New name for ${vault.name}`}
                      onCommit={(name) => rename(vault, name)}
                      onCancel={() => setRenaming(null)}
                    />
                  </span>
                ) : (
                  <>
                    <button
                      type="button"
                      className="settings__vault-name"
                      onClick={() => {
                        setMessage(null);
                        setRenaming(vault.path);
                      }}
                    >
                      {vault.name}
                    </button>
                    <Tooltip label="Rename">
                      <IconButton
                        size="sm"
                        aria-label={`Rename ${vault.name}`}
                        onClick={() => {
                          setMessage(null);
                          setRenaming(vault.path);
                        }}
                      >
                        <TextCursorInputIcon size={13} />
                      </IconButton>
                    </Tooltip>
                  </>
                )}
                {current && (!IS_MOBILE || vaults.vaults.length > 1) && (
                  <span className="settings__tag">Open</span>
                )}
                {!IS_MOBILE && (
                  <span className="settings__vault-order">
                    <Tooltip label="Move up">
                      <IconButton
                        size="sm"
                        aria-label={`Move ${vault.name} up`}
                        disabled={index === 0}
                        onClick={() => vaults.move(vault.path, -1)}
                      >
                        <ChevronUpIcon size={14} />
                      </IconButton>
                    </Tooltip>
                    <Tooltip label="Move down">
                      <IconButton
                        size="sm"
                        aria-label={`Move ${vault.name} down`}
                        disabled={index === vaults.vaults.length - 1}
                        onClick={() => vaults.move(vault.path, 1)}
                      >
                        <ChevronDownIcon size={14} />
                      </IconButton>
                    </Tooltip>
                  </span>
                )}
              </div>

              {!IS_MOBILE && (
                <p className="settings__vault-path">{vault.path}</p>
              )}
              {missing && (
                <p className="settings__error">
                  Folder not found. Connect the drive or remove this vault.
                </p>
              )}

              <VaultSync
                vault={vault}
                missing={missing}
                open={current}
                onOpenAccount={onOpenAccount}
                remotes={remotes}
                setSyncOff={(off) => vaults.setSyncOff(vault.path, off)}
                onJoined={refresh}
              />

              {removing === vault.path ? (
                <ConfirmBar
                  question={
                    IS_MOBILE
                      ? `Delete "${vault.name}" and every note in it? This cannot be undone.`
                      : `Remove "${vault.name}" from Graphene? The folder and its notes stay on your computer.`
                  }
                  confirmLabel={IS_MOBILE ? "Delete" : "Remove"}
                  confirmDisabled={exporting === vault.path}
                  extra={
                    IS_MOBILE && (
                      <Button
                        size="sm"
                        disabled={exporting !== null || missing}
                        onClick={() => exportZip(vault)}
                      >
                        {exporting === vault.path
                          ? "Saving…"
                          : "Save as zip first"}
                      </Button>
                    )
                  }
                  onConfirm={() => {
                    setNotice(null);
                    setRemoving(null);
                    if (IS_MOBILE) erase(vault);
                    else vaults.remove(vault.path);
                  }}
                  onCancel={() => setRemoving(null)}
                />
              ) : (
                // On Android the last vault has no Delete (the app always has one), but it can be saved as a zip
                <div className="settings__vault-foot">
                  {!IS_MOBILE && (
                    // biome-ignore lint/a11y/noLabelWithoutControl: Checkbox renders an <input>
                    <label className="settings__check">
                      <Checkbox
                        checked={vault.assistantAccess}
                        onChange={(e) =>
                          vaults.setAssistantAccess(
                            vault.path,
                            e.target.checked,
                          )
                        }
                      />
                      Share with AI assistants
                    </label>
                  )}
                  <span className="settings__vault-actions">
                    {!current && (
                      <Button
                        size="sm"
                        disabled={missing}
                        onClick={() => open(vault)}
                      >
                        Open
                      </Button>
                    )}
                    <Button
                      size="sm"
                      disabled={missing || exporting !== null}
                      onClick={() => exportZip(vault)}
                    >
                      {exporting === vault.path ? "Saving…" : "Save as zip"}
                    </Button>
                    {(!IS_MOBILE || vaults.vaults.length > 1) && (
                      <Button
                        size="sm"
                        variant="danger"
                        onClick={() => {
                          setMessage(null);
                          setRemoving(vault.path);
                        }}
                      >
                        {IS_MOBILE ? "Delete" : "Remove"}
                      </Button>
                    )}
                  </span>
                </div>
              )}
              {removing !== vault.path &&
                !IS_MOBILE &&
                vault.assistantAccess && (
                  <p className="settings__muted">
                    AI assistants you have connected can read and change the
                    notes and tasks in this vault.
                  </p>
                )}
            </li>
          );
        })}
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
