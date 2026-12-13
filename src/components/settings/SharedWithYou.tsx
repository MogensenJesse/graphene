// The way into a share for someone who was invited, in the Account panel (a phone has no right-click, so this is the way in there too):
// the open invitations (accept asks what to call the folder and where it goes; decline), and the shares of this account that this device
// has not set up yet (another device accepted it, or it is the person's own share on a new device).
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
import Button from "../ui/Button";

type Places = Awaited<ReturnType<typeof placesFor>>;

const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? "" : "s"}`;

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
  const [name, setName] = useState(
    invite.share.replace(/[\\/:*?"<>|]/g, " ").trim(),
  );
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
      <select
        className="settings__input"
        aria-label="Which folder it goes into"
        value={parent}
        disabled={busy}
        onChange={(e) => setParent(e.target.value)}
      >
        <option value="">Top level</option>
        {places.folders.map((f) => (
          <option key={f} value={f}>
            {f}
          </option>
        ))}
      </select>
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
  const [pick, setPick] = useState("");
  const [count, setCount] = useState(0);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // A share of a note goes into a folder (or the top of the vault) as that one note, not as a folder of its own
  const [what, setWhat] = useState<ShareContent | null>(null);
  useEffect(() => {
    let stale = false;
    shareContent(share.id).then(
      (w) => !stale && setWhat(w),
      () => {},
    );
    return () => {
      stale = true;
    };
  }, [share.id]);
  const note = what?.kind === "note" ? what : null;
  const choose = (value: string) => {
    setPick(value);
    setCount(0);
    if (!note && value.startsWith("folder:"))
      void notesIn(vault, value.slice(7)).then(setCount, () => {});
  };
  const go = async () => {
    setBusy(true);
    setError(null);
    try {
      await setUpShare(
        vault,
        share,
        note
          ? {
              note: note.note,
              into: pick === "top:" ? null : pick.slice(7),
            }
          : pick.startsWith("folder:")
            ? { folder: pick.slice(7) }
            : { list: pick.slice(5) },
      );
      onDone();
    } catch (err) {
      setError(explain(err));
      setBusy(false);
    }
  };
  return (
    <div className="settings__row settings__row--wrap">
      <select
        className="settings__input"
        aria-label="Where it goes on this device"
        value={pick}
        disabled={busy}
        onChange={(e) => choose(e.target.value)}
      >
        <option value="">
          {note ? "Choose where the note goes…" : "Choose a folder or list…"}
        </option>
        {note && <option value="top:">The top of the vault</option>}
        {places.folders.map((f) => (
          <option key={f} value={`folder:${f}`}>
            Folder: {f}
          </option>
        ))}
        {!note &&
          places.lists.map((l) => (
            <option key={l.id} value={`list:${l.id}`}>
              Task list: {l.name}
            </option>
          ))}
      </select>
      <Button
        variant="primary"
        disabled={busy || pick === ""}
        onClick={() => void go()}
      >
        Set up here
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
    </div>
  );
}

/** `vault` is the open vault: what is accepted or set up here goes into it. */
function SharedWithYou({ vault }: { vault: string | null }) {
  const [invites, setInvites] = useState<Invitation[]>([]);
  const [missing, setMissing] = useState<ScopeInfo[]>([]);
  const [places, setPlaces] = useState<Places>({ folders: [], lists: [] });
  const [opened, setOpened] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      setInvites(await api().listInvites());
      if (vault) {
        const have = new Set((await listShares(vault)).map((s) => s.scope));
        setMissing((await remoteShares()).filter((s) => !have.has(s.id)));
        setPlaces(await placesFor(vault));
      }
    } catch {
      // Offline, or the account is not on the paid plan: the sync's own status says what is wrong
    }
  }, [vault]);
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
        missing.map((s) => (
          <div className="shared-with-you__item" key={s.id}>
            <span className="shared-with-you__what">
              {s.role === "owner"
                ? `You share “${s.name}”, and it is not on this device yet.`
                : `“${s.name}” is shared with you and is not on this device yet.`}
            </span>
            {opened === s.id ? (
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
