import { useState } from "react";
import type { Vaults } from "../../hooks/useVaults";
import { IS_MOBILE } from "../../lib/platform";
import type { ScopeInfo } from "../../lib/sync/neonApi";
import { syncVaultNow } from "../../lib/sync/service";
import { clock } from "../../lib/sync/syncMark";
import type { VaultEntry } from "../../lib/vault/vaultList";
import DeleteVaultDialog from "../dialogs/DeleteVaultDialog";
import Button from "../ui/Button";
import ConfirmBar from "../ui/ConfirmBar";
import type { MenuEntry } from "../ui/ContextMenu";
import {
  ChevronDownIcon,
  ChevronUpIcon,
  TextCursorInputIcon,
  TrashIcon,
} from "../ui/Icon";
import InlineInput from "../ui/InlineInput";
import MoreButton from "../ui/MoreButton";
import Select from "../ui/Select";
import Switch from "../ui/Switch";
import { useVaultSync } from "./useVaultSync";

interface VaultCardProps {
  vault: VaultEntry;
  index: number;
  vaults: Vaults;
  /** The vaults of the account that this device does not have; null while signed out or not looked up yet */
  remotes: ScopeInfo[] | null;
  /** The vault whose zip is being made (one at a time: the phone's "Save as" screen is one screen) */
  exporting: string | null;
  onOpen: () => void;
  onRename: (name: string) => void;
  onExport: () => void;
  /** Takes it off the list; its folder and its copy on the account stay (a computer) */
  onRemove: () => void;
  /** Deletes it on this device, and with `everywhere` on the account too; rejects when nothing was deleted */
  onErase: (everywhere: boolean) => Promise<void>;
  /** Something is started here: what the panel said last is old news */
  onAction: () => void;
  onOpenAccount: () => void;
  /** A vault of the account was joined: the list of what this device lacks is to be looked up again */
  onJoined: () => void;
}

// One vault of Settings > Vaults, as a card like the other sections': its name and folder, the sync switch (and, for a vault that does not
// sync, joining a vault of the account), and on a computer whether AI assistants may use it. What is done now and then (rename, order, sync
// now, zip, delete) is in the menu. On a phone (Android, iOS) the vaults are folders the app keeps inside its own storage (no folder
// picker, no assistants, no order). Delete means everywhere: this device and the account. The dialog has the way to do less.
function VaultCard({
  vault,
  index,
  vaults,
  remotes,
  exporting,
  onOpen,
  onRename,
  onExport,
  onRemove,
  onErase,
  onAction,
  onOpenAccount,
  onJoined,
}: VaultCardProps) {
  const current = vault.path === vaults.active;
  const missing = vaults.isMissing(vault.path);
  const sync = useVaultSync({
    vault,
    missing,
    remotes,
    setSyncOff: (off) => vaults.setSyncOff(vault.path, off),
    onJoined,
  });
  const { session, status, scope, busy, problem } = sync;
  const [renaming, setRenaming] = useState(false);
  const [removing, setRemoving] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [joining, setJoining] = useState<ScopeInfo | null>(null);
  const [erasing, setErasing] = useState(false);

  // Android: the last vault has no Delete, so the app always has one
  const canRemove = !IS_MOBILE || vaults.vaults.length > 1;
  const syncedScope = typeof scope === "string" ? scope : null;

  const startRename = () => {
    onAction();
    setRenaming(true);
  };

  const entries: MenuEntry[] = [
    {
      label: "Rename",
      icon: <TextCursorInputIcon size={14} />,
      onSelect: startRename,
    },
    ...(IS_MOBILE
      ? []
      : [
          {
            label: "Move up",
            icon: <ChevronUpIcon size={14} />,
            disabled: index === 0,
            onSelect: () => vaults.move(vault.path, -1),
          },
          {
            label: "Move down",
            icon: <ChevronDownIcon size={14} />,
            disabled: index === vaults.vaults.length - 1,
            onSelect: () => vaults.move(vault.path, 1),
          },
        ]),
    "separator",
    ...(syncedScope && session
      ? [
          {
            label: "Sync now",
            disabled: status.state === "syncing",
            onSelect: () => void syncVaultNow(vault.path),
          },
        ]
      : []),
    {
      label: exporting === vault.path ? "Saving…" : "Save as zip",
      disabled: missing || exporting !== null,
      onSelect: () => {
        onAction();
        onExport();
      },
    },
    ...(syncedScope && session
      ? [
          {
            label: "Delete synced copy",
            danger: true,
            disabled: busy,
            onSelect: () => {
              onAction();
              sync.clearError();
              setDeleting(true);
            },
          },
        ]
      : []),
    ...(canRemove
      ? [
          "separator" as const,
          {
            // With its folder gone there is nothing here to delete
            label: missing ? "Remove" : "Delete vault…",
            icon: <TrashIcon size={14} />,
            danger: true,
            onSelect: () => {
              onAction();
              if (missing) setRemoving(true);
              else setErasing(true);
            },
          },
        ]
      : []),
  ];

  // Whether deleting it can reach a copy on the account
  const onAccount = syncedScope !== null && session !== null && !status.gone;

  // One line under "Sync" instead of a caption per state
  const line =
    syncedScope === null || !session
      ? null
      : status.state === "syncing"
        ? (status.message ?? "Syncing…")
        : status.state === "idle" && status.message
          ? status.message
          : !current
            ? "Syncs when open"
            : status.state === "idle" && status.at !== null
              ? `Synced ${clock(status.at)}`
              : null;

  return (
    <li>
      <div className="settings__group">
        <section className="settings__field">
          {renaming ? (
            <span
              className="settings__vault-rename settings__label"
              data-owns-escape
            >
              <InlineInput
                className="settings__input"
                initial={vault.name}
                ariaLabel={`New name for ${vault.name}`}
                onCommit={(name) => {
                  setRenaming(false);
                  if (name !== vault.name) onRename(name);
                }}
                onCancel={() => setRenaming(false)}
              />
            </span>
          ) : (
            <div className="settings__vault-head settings__label">
              <button
                type="button"
                className="settings__vault-name"
                onClick={startRename}
              >
                {vault.name}
              </button>
              {current && (!IS_MOBILE || vaults.vaults.length > 1) && (
                <span className="settings__tag">Open</span>
              )}
            </div>
          )}
          <div className="settings__control settings__vault-actions">
            {!current && (
              <Button size="sm" disabled={missing} onClick={onOpen}>
                Open
              </Button>
            )}
            <MoreButton
              label={`More actions for ${vault.name}`}
              entries={entries}
            />
          </div>
          {!IS_MOBILE && (
            <p className="settings__vault-path" title={vault.path}>
              {vault.path}
            </p>
          )}
          {missing && (
            <p className="settings__error">
              Folder not found. Connect the drive or remove this vault.
            </p>
          )}
        </section>

        {scope !== undefined && !missing && (
          <section className="settings__field">
            {scope !== null || session ? (
              // biome-ignore lint/a11y/noLabelWithoutControl: Switch renders an <input>
              <label className="settings__switch">
                <span className="settings__label">Sync</span>
                <Switch
                  checked={scope !== null}
                  disabled={busy}
                  onChange={(e) => void sync.toggle(e.target.checked)}
                />
              </label>
            ) : (
              <>
                <h3 className="settings__label">Sync</h3>
                <Button
                  variant="link"
                  className="settings__control"
                  onClick={onOpenAccount}
                >
                  Sign in
                </Button>
              </>
            )}
            {line && <p className="settings__muted">{line}</p>}
            {problem && (
              <p className="settings__error" role="alert">
                {problem}
              </p>
            )}
            {syncedScope && !session && (
              <p className="settings__muted">
                {problem ? null : "Signed out. "}
                <Button variant="link" onClick={onOpenAccount}>
                  Sign in
                </Button>
              </p>
            )}
            {syncedScope && session && status.gone && (
              <p>
                <Button
                  size="sm"
                  disabled={busy}
                  onClick={() => void sync.startAgain()}
                >
                  Sync again
                </Button>
              </p>
            )}
          </section>
        )}

        {scope === null && session && sync.joinable.length > 0 && (
          <section className="settings__field">
            <h3 className="settings__label">Join a vault on your account</h3>
            <Select
              label="Join a vault on your account"
              className="settings__select settings__control"
              value=""
              placeholder="Choose…"
              options={sync.joinable.map((remote) => ({
                value: remote.id,
                label: sync.sameName(remote)
                  ? `${remote.name} (same name)`
                  : remote.name,
              }))}
              onChange={(id) =>
                setJoining(sync.joinable.find((r) => r.id === id) ?? null)
              }
            />
            {joining && (
              <ConfirmBar
                question={`Merge "${vault.name}" with "${joining.name}" on your account? Nothing is deleted. Where both changed the same note, your text stays and the account's becomes a "(conflict copy)".`}
                confirmLabel="Merge"
                onConfirm={() => {
                  const remote = joining;
                  setJoining(null);
                  void sync.join(remote);
                }}
                onCancel={() => setJoining(null)}
              />
            )}
          </section>
        )}

        {!IS_MOBILE && (
          <section className="settings__field">
            {/* biome-ignore lint/a11y/noLabelWithoutControl: Switch renders an <input> */}
            <label className="settings__switch">
              <span className="settings__label">Share with AI assistants</span>
              <Switch
                checked={vault.assistantAccess}
                onChange={(e) =>
                  vaults.setAssistantAccess(vault.path, e.target.checked)
                }
              />
            </label>
          </section>
        )}

        {syncedScope && session && deleting && (
          <div className="settings__field">
            <ConfirmBar
              question={`Delete the synced copy of "${vault.name}", with its history and pictures? Your notes stay on your devices, but this vault stops syncing. This cannot be undone.`}
              confirmLabel="Delete copy"
              onConfirm={() => {
                setDeleting(false);
                void sync.eraseCopy(syncedScope);
              }}
              onCancel={() => setDeleting(false)}
            />
          </div>
        )}

        {removing && (
          <div className="settings__field">
            <ConfirmBar
              question={`Remove "${vault.name}" from the list? Its folder was not found, so nothing is deleted.`}
              confirmLabel="Remove"
              onConfirm={() => {
                setRemoving(false);
                onRemove();
              }}
              onCancel={() => setRemoving(false)}
            />
          </div>
        )}
      </div>
      {erasing && (
        <DeleteVaultDialog
          name={vault.name}
          where={
            onAccount
              ? "everywhere"
              : IS_MOBILE
                ? "from this phone"
                : "from this computer"
          }
          onDelete={() => onErase(onAccount)}
          onClose={() => setErasing(false)}
          instead={
            <>
              {!IS_MOBILE && (
                <Button
                  size="sm"
                  onClick={() => {
                    setErasing(false);
                    onRemove();
                  }}
                >
                  Only take it off the list
                </Button>
              )}
              {IS_MOBILE && onAccount && (
                <Button size="sm" onClick={() => void onErase(false)}>
                  Only delete it from this phone
                </Button>
              )}
              <Button
                size="sm"
                disabled={exporting !== null}
                onClick={onExport}
              >
                {exporting === vault.path ? "Saving…" : "Save as zip first"}
              </Button>
            </>
          }
        >
          <p className="settings__text">
            {IS_MOBILE
              ? "Every note, picture and task in it is deleted from this phone"
              : "Every note, picture and task in its folder is deleted from this computer"}
            {onAccount
              ? ", and the copy on your account with its history."
              : "."}{" "}
            This cannot be undone.
          </p>
          {!IS_MOBILE && (
            <p className="settings__muted add-vault__path">
              {vault.path}
              <br />
              Files that are not Graphene's stay there.
            </p>
          )}
          {onAccount && (
            <p className="settings__muted">
              Your other devices keep their notes, but stop syncing this vault.
              What you share with people stays shared.
            </p>
          )}
          {syncedScope && !session && (
            <p className="settings__muted">
              You are signed out, so the copy on your account stays.
            </p>
          )}
        </DeleteVaultDialog>
      )}
    </li>
  );
}

export default VaultCard;
