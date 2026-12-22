// The way into a share for someone who was invited, in the Account panel (a phone has no right-click, so this is the way in there too):
// the open invitations (accept asks what to call the folder and where it goes; decline), and the shares of this account that this device
// has not set up yet (another device accepted it, or it is the person's own share on a new device). One that is in another vault of this
// device is only named: the account's shares are the same in every vault.
import { useCallback, useEffect, useState } from "react";
import { api } from "../../lib/sync/account";
import type { Invitation, ScopeInfo } from "../../lib/sync/neonApi";
import {
  acceptInvitation,
  listShares,
  notesIn,
  placesFor,
  remoteShares,
  type ShareContent,
  setUpShare,
  shareContent,
} from "../../lib/sync/shareService";
import { explain } from "../../lib/sync/syncMessages";
import { subscribeShares } from "../../lib/sync/syncStatus";
import { plural } from "../../lib/utils";
import type { VaultEntry } from "../../lib/vault/vaultList";
import Button from "../ui/Button";
import Select from "../ui/Select";

type Places = Awaited<ReturnType<typeof placesFor>>;

/** A share's name without what a folder cannot be called */
const asName = (share: string) => share.replace(/[\\/:*?"<>|]/g, " ").trim();

function Accept({
  vault,
  invite,
  places,
  onDone,
}: {
  vault: string;
  invite: Invitation;
  places: Places;
  onDone: () => void;
}) {
  const [name, setName] = useState(asName(invite.share));
  const [parent, setParent] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const go = async () => {
    setBusy(true);
    setError(null);
    try {
      await acceptInvitation(
        vault,
        invite,
        parent ? `${parent}/${name.trim()}` : name.trim(),
      );
      onDone();
    } catch (err) {
      setError(explain(err));
      setBusy(false);
    }
  };
  return (
    <form
      className="settings__row settings__row--wrap"
      onSubmit={(e) => {
        e.preventDefault();
        void go();
      }}
    >
      <input
        className="settings__input"
        aria-label="What to call it here"
        value={name}
        disabled={busy}
        onChange={(e) => setName(e.target.value)}
      />
      <Select
        label="Which folder it goes into"
        className="settings__select"
        value={parent}
        options={[
          { value: "", label: "Top level" },
          ...places.folders.map((f) => ({ value: f, label: f })),
        ]}
        onChange={setParent}
      />
      <Button
        type="submit"
        variant="primary"
        disabled={busy || name.trim() === ""}
      >
        {busy ? "Joining…" : "Accept"}
      </Button>
      {error && (
        <p className="settings__error" role="alert">
          {error}
        </p>
      )}
    </form>
  );
}

// Where a share goes on this device, asked for by what it is: a list needs only a name (none when the vault has the list already), a note
// a folder, and a folder is a new one unless the person picks one the vault has
function SetUp({
  vault,
  share,
  places,
  onDone,
}: {
  vault: string;
  share: ScopeInfo;
  places: Places;
  onDone: () => void;
}) {
  // A folder of the vault; "" is the top of the vault for a note, and a new folder for a folder
  const [folder, setFolder] = useState("");
  const [name, setName] = useState(asName(share.name));
  const [count, setCount] = useState(0);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [what, setWhat] = useState<ShareContent | null>(null);
  useEffect(() => {
    let stale = false;
    shareContent(share.id).then(
      (w) => !stale && setWhat(w),
      (err) => !stale && setError(explain(err)),
    );
    return () => {
      stale = true;
    };
  }, [share.id]);
  const list =
    what?.kind === "list" && places.lists.some((l) => l.id === what.list)
      ? what.list
      : null;
  const named =
    (what?.kind === "folder" && folder === "") ||
    (what?.kind === "list" && list === null);
  const choose = (value: string) => {
    setFolder(value);
    setCount(0);
    if (what?.kind === "folder" && value !== "")
      void notesIn(vault, value).then(setCount, () => {});
  };
  const go = async () => {
    if (!what) return;
    setBusy(true);
    setError(null);
    try {
      await setUpShare(
        vault,
        share,
        what.kind === "note"
          ? { note: what.note, into: folder || null }
          : named
            ? { name: name.trim() }
            : list !== null
              ? { list }
              : { folder },
      );
      onDone();
    } catch (err) {
      setError(explain(err));
      setBusy(false);
    }
  };
  return (
    <form
      className="settings__row settings__row--wrap"
      onSubmit={(e) => {
        e.preventDefault();
        void go();
      }}
    >
      {what && what.kind !== "list" && (
        <Select
          label="Where it goes on this device"
          className="settings__select"
          value={folder}
          options={[
            {
              value: "",
              label:
                what.kind === "note" ? "The top of the vault" : "New folder",
            },
            ...places.folders.map((f) => ({ value: f, label: f })),
          ]}
          onChange={choose}
        />
      )}
      {named && (
        <input
          className="settings__input"
          aria-label="What to call it here"
          value={name}
          disabled={busy}
          onChange={(e) => setName(e.target.value)}
        />
      )}
      <Button
        type="submit"
        variant="primary"
        disabled={busy || !what || (named && name.trim() === "")}
      >
        {what || error ? "Set up here" : "Looking…"}
      </Button>
      {count > 0 && (
        <p className="settings__muted">
          {plural(count, "note")} already in it will be added to the share.
        </p>
      )}
      {error && (
        <p className="settings__error" role="alert">
          {error}
        </p>
      )}
    </form>
  );
}

/** `vault` is the open vault: what is accepted or set up here goes into it. `vaults` are all the vaults of this device. */
function SharedWithYou({
  vault,
  vaults,
}: {
  vault: string | null;
  vaults: VaultEntry[];
}) {
  const [invites, setInvites] = useState<Invitation[]>([]);
  // The shares that are not in the open vault; `elsewhere` is the vault of this device that has it
  const [missing, setMissing] = useState<
    { share: ScopeInfo; elsewhere?: string }[]
  >([]);
  const [places, setPlaces] = useState<Places>({ folders: [], lists: [] });
  const [opened, setOpened] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      setInvites(await api().listInvites());
      if (vault) {
        const have = new Set((await listShares(vault)).map((s) => s.scope));
        const elsewhere = new Map<string, string>();
        for (const v of vaults)
          for (const s of await listShares(v.path).catch(() => []))
            elsewhere.set(s.scope, v.name);
        setMissing(
          (await remoteShares())
            .filter((s) => !have.has(s.id))
            .map((s) => ({ share: s, elsewhere: elsewhere.get(s.id) })),
        );
        setPlaces(await placesFor(vault));
      }
    } catch {
      // Offline, or the account is not on the paid plan: the sync's own status says what is wrong
    }
  }, [vault, vaults]);
  useEffect(() => {
    void load();
    return subscribeShares(() => void load());
  }, [load]);

  const decline = async (invite: Invitation) => {
    setError(null);
    try {
      await api().declineInvite(invite.id);
      await load();
    } catch (err) {
      setError(explain(err));
    }
  };

  if (invites.length === 0 && missing.length === 0) return null;
  return (
    <div className="shared-with-you">
      <p className="settings__text">Shared</p>
      {invites.map((i) => (
        <div className="shared-with-you__item" key={i.id}>
          <span className="shared-with-you__what">
            {i.from} invited you to “{i.share}”.
          </span>
          {!vault && (
            <p className="settings__muted">Open a vault to accept it.</p>
          )}
          {vault && opened === i.id ? (
            <Accept
              vault={vault}
              invite={i}
              places={places}
              onDone={() => {
                setOpened(null);
                void load();
              }}
            />
          ) : (
            <div className="settings__row">
              <Button
                variant="primary"
                disabled={!vault}
                onClick={() => setOpened(i.id)}
              >
                Accept
              </Button>
              <Button onClick={() => void decline(i)}>Decline</Button>
            </div>
          )}
        </div>
      ))}
      {vault &&
        missing.map(({ share: s, elsewhere }) => (
          <div className="shared-with-you__item" key={s.id}>
            <span className="shared-with-you__what">
              {elsewhere !== undefined
                ? `“${s.name}” is in your vault “${elsewhere}”.`
                : s.role === "owner"
                  ? `You share “${s.name}”, and it is not on this device yet.`
                  : `“${s.name}” is shared with you and is not on this device yet.`}
            </span>
            {elsewhere !== undefined ? null : opened === s.id ? (
              <SetUp
                vault={vault}
                share={s}
                places={places}
                onDone={() => {
                  setOpened(null);
                  void load();
                }}
              />
            ) : (
              <div className="settings__row">
                <Button onClick={() => setOpened(s.id)}>Set up here</Button>
              </div>
            )}
          </div>
        ))}
      {error && (
        <p className="settings__error" role="alert">
          {error}
        </p>
      )}
    </div>
  );
}

export default SharedWithYou;
