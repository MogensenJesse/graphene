// "Share…" of a folder or a task list: what sharing means and how to start it; for a share, who is in it (the owner invites and
// removes), what was deleted in it and can be had back, what happened in it lately, and the way out (leave, stop, or keep it as a
// copy of one's own here). Everything the server says goes through `explain`, which has a sentence for each refusal.
import {
  useCallback,
  useEffect,
  useMemo,
  useState,
  useSyncExternalStore,
} from "react";
import { useBack } from "../../hooks/useBack";
import { ago } from "../../lib/relativeTime";
import { api } from "../../lib/sync/account";
import { foldActivity } from "../../lib/sync/activity";
import type {
  ActivityEntry,
  DeletedDoc,
  Members,
} from "../../lib/sync/neonApi";
import {
  pastRecipients,
  rememberedRecipients,
  rememberRecipient,
} from "../../lib/sync/recipients";
import { syncVaultNow } from "../../lib/sync/service";
import {
  detachShare,
  inviteByEmail,
  leaveShare,
  purgeDeleted,
  restoreDeleted,
  type ShareInfo,
  shareActivity,
  shareFolder,
  shareList,
  shareTrash,
  stopSharing,
} from "../../lib/sync/shareService";
import { explain } from "../../lib/sync/syncMessages";
import { getShareStatus, subscribeStatus } from "../../lib/sync/syncStatus";
import { type ShareTarget, shareOf } from "../sharing/ShareContext";
import Button from "../ui/Button";
import ConfirmBar from "../ui/ConfirmBar";
import Modal from "../ui/Modal";
import Segmented from "../ui/Segmented";

interface ShareDialogProps {
  vaultPath: string;
  target: ShareTarget;
  shares: readonly ShareInfo[];
  onClose: () => void;
}

const NOUN = { folder: "folder", list: "task list" } as const;

/** Runs a job with a busy flag and the sentence of its failure, for the buttons of the dialog. */
function useJob() {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const run = useCallback(async (job: () => Promise<void>) => {
    setBusy(true);
    setError(null);
    try {
      await job();
    } catch (err) {
      setError(explain(err));
    } finally {
      setBusy(false);
    }
  }, []);
  return { busy, error, run, setError };
}

function StartSharing({
  vaultPath,
  target,
}: {
  vaultPath: string;
  target: ShareTarget;
}) {
  const [name, setName] = useState(target.name);
  const { busy, error, run } = useJob();
  const noun = NOUN[target.kind];
  const start = () =>
    run(async () => {
      if (target.kind === "folder")
        await shareFolder(vaultPath, target.id, name.trim());
      else await shareList(vaultPath, target.id, name.trim());
    });
  return (
    <div className="modal__body share-dialog__body">
      <p className="settings__text">
        Share this {noun} with other people. You and everyone you invite keep
        what is in it up to date together, on all your devices. Each of you
        needs an account on a paid plan.
      </p>
      <p className="settings__text">
        What is in it syncs to the share instead of to your own copy, and counts
        toward <em>your</em> storage. Everyone in the share can change and
        delete {target.kind === "folder" ? "its notes" : "its tasks"}.
        {target.kind === "folder" &&
          " Taking a note out of the shared folder deletes it for the others too."}
      </p>
      <form
        className="settings__row settings__row--wrap"
        onSubmit={(e) => {
          e.preventDefault();
          void start();
        }}
      >
        <input
          className="settings__input"
          aria-label="Name of the share"
          value={name}
          maxLength={200}
          disabled={busy}
          onChange={(e) => setName(e.target.value)}
        />
        <Button
          type="submit"
          variant="primary"
          disabled={busy || name.trim() === ""}
        >
          {busy ? "Sharing…" : `Share this ${noun}`}
        </Button>
      </form>
      {error && (
        <p className="settings__error" role="alert">
          {error}
        </p>
      )}
    </div>
  );
}

type Tab = "people" | "trash" | "activity";

function ManageShare({
  vaultPath,
  share,
  shares,
  onGone,
}: {
  vaultPath: string;
  share: ShareInfo;
  /** Every share of this vault: the invitation field offers the people invited to the ones this account owns. */
  shares: readonly ShareInfo[];
  /** The share is not this device's any more (left, stopped, kept as a copy): the dialog has nothing more to show. */
  onGone: () => void;
}) {
  const [tab, setTab] = useState<Tab>("people");
  const status = useSyncExternalStore(subscribeStatus, () =>
    getShareStatus(share.scope),
  );
  const owner = share.role === "owner";
  const noun = NOUN[share.kind];
  const [confirm, setConfirm] = useState<"leave" | "stop" | "keep" | null>(
    null,
  );
  const { busy, error, run } = useJob();

  return (
    <>
      <div className="modal__body share-dialog__body">
        <p className="settings__muted">
          {owner
            ? `You share this ${noun}. It counts toward your storage.`
            : `${share.from ? `${share.from} shares` : "Shared with you"}: this ${noun} is kept up to date with the others.`}{" "}
          Everyone in it can change and delete{" "}
          {share.kind === "folder" ? "its notes" : "its tasks"}.
          {share.kind === "folder" &&
            " Taking a note out of the folder deletes it for the others too."}
        </p>
        {status.state === "error" && status.message && (
          <p className="settings__error" role="alert">
            {status.message}
          </p>
        )}
        <Segmented
          label="Share"
          value={tab}
          onChange={setTab}
          options={[
            { value: "people", label: "People" },
            { value: "trash", label: "Deleted" },
            { value: "activity", label: "Activity" },
          ]}
        />
        {tab === "people" && (
          <People share={share} shares={shares} owner={owner} />
        )}
        {tab === "trash" && (
          <Deleted vaultPath={vaultPath} share={share} owner={owner} />
        )}
        {tab === "activity" && <Activity share={share} />}
      </div>
      <div className="share-dialog__foot">
        {confirm === "stop" && (
          <ConfirmBar
            question={`Stop sharing “${share.name}”? Everyone keeps a copy of what is in it on their own devices, and nobody gets the others' changes any more.`}
            confirmLabel="Stop sharing"
            confirmDisabled={busy}
            onConfirm={() =>
              void run(async () => {
                await stopSharing(vaultPath, share.scope);
                onGone();
              })
            }
            onCancel={() => setConfirm(null)}
          />
        )}
        {confirm === "leave" && (
          <ConfirmBar
            question={`Leave “${share.name}”? The ${noun} stays here as your own copy; you get no more changes from the others and they get none from you.`}
            confirmLabel="Leave"
            confirmDisabled={busy}
            onConfirm={() =>
              void run(async () => {
                await leaveShare(vaultPath, share.scope);
                onGone();
              })
            }
            onCancel={() => setConfirm(null)}
          />
        )}
        {confirm === "keep" && (
          <ConfirmBar
            question={`Stop syncing “${share.name}” on this device? The ${noun} stays here as your own copy. The share goes on without it.`}
            confirmLabel="Keep my copy"
            confirmDisabled={busy}
            onConfirm={() =>
              void run(async () => {
                await detachShare(vaultPath, share.scope);
                onGone();
              })
            }
            onCancel={() => setConfirm(null)}
          />
        )}
        {confirm === null && (
          <div className="settings__row settings__row--wrap">
            {owner ? (
              <Button
                variant="danger"
                disabled={busy}
                onClick={() => setConfirm("stop")}
              >
                Stop sharing…
              </Button>
            ) : (
              <Button disabled={busy} onClick={() => setConfirm("leave")}>
                Leave…
              </Button>
            )}
            {status.state === "error" && (
              <Button
                variant="link"
                disabled={busy}
                onClick={() => setConfirm("keep")}
              >
                Keep as my own copy here…
              </Button>
            )}
          </div>
        )}
        {error && (
          <p className="settings__error" role="alert">
            {error}
          </p>
        )}
      </div>
    </>
  );
}

function People({
  share,
  shares,
  owner,
}: {
  share: ShareInfo;
  shares: readonly ShareInfo[];
  owner: boolean;
}) {
  const [members, setMembers] = useState<Members | null>(null);
  const [email, setEmail] = useState("");
  const [told, setTold] = useState<string | null>(null);
  const [removing, setRemoving] = useState<string | null>(null);
  const { busy, error, run, setError } = useJob();

  const load = useCallback(async () => {
    try {
      setMembers(await api().listMembers(share.scope));
    } catch (err) {
      setError(explain(err));
    }
  }, [share.scope, setError]);
  useEffect(() => {
    void load();
  }, [load]);

  // The people invited before: those of the shares this account owns (the server shows addresses only to an owner), fetched
  // once, and the ones remembered on this device (see lib/sync/recipients)
  const ownScopes = shares
    .filter((s) => s.role === "owner")
    .map((s) => s.scope)
    .join(",");
  const [others, setOthers] = useState<Members[]>([]);
  useEffect(() => {
    if (!owner || !ownScopes) return;
    let cancelled = false;
    void Promise.allSettled(
      ownScopes.split(",").map((scope) => api().listMembers(scope)),
    ).then((results) => {
      if (!cancelled)
        setOthers(
          results.flatMap((r) => (r.status === "fulfilled" ? [r.value] : [])),
        );
    });
    return () => {
      cancelled = true;
    };
  }, [owner, ownScopes]);
  const past = useMemo(() => {
    if (!members) return [];
    const inShare = [
      ...members.members.map((m) => m.email ?? ""),
      ...members.invites.map((i) => i.email),
    ];
    return pastRecipients(others, rememberedRecipients(), inShare);
  }, [others, members]);

  const invite = () =>
    run(async () => {
      const address = email.trim();
      const { mailed } = await inviteByEmail(share.scope, address);
      rememberRecipient(address);
      setEmail("");
      setTold(
        mailed
          ? `An invitation was mailed to ${address}.`
          : `The invitation for ${address} is made, but the mail could not be sent. Tell them to sign in to Graphene with that address: it is waiting under Account.`,
      );
      await load();
    });

  return (
    <div className="share-dialog__section">
      {members === null && !error && (
        <p className="settings__muted">Loading…</p>
      )}
      <ul className="share-dialog__list">
        {members?.members.map((m) => (
          <li key={m.user_id} className="share-dialog__row">
            <span className="share-dialog__name">
              {m.email ?? m.name}
              {m.you ? " (you)" : ""}
            </span>
            <span className="share-dialog__meta">
              {m.role === "owner" ? "Owner" : "Can edit"}
            </span>
            {owner && m.role !== "owner" && (
              <Button
                variant="link"
                size="sm"
                disabled={busy}
                onClick={() => setRemoving(m.user_id)}
              >
                Remove
              </Button>
            )}
            {removing === m.user_id && (
              <ConfirmBar
                question={`Remove ${m.email ?? m.name}? They keep a copy of what is in the share on their own devices, and get no more changes.`}
                confirmLabel="Remove"
                confirmDisabled={busy}
                onConfirm={() => {
                  setRemoving(null);
                  void run(async () => {
                    await api().removeMember(share.scope, m.user_id);
                    await load();
                  });
                }}
                onCancel={() => setRemoving(null)}
              />
            )}
          </li>
        ))}
        {members?.invites.map((i) => (
          <li key={i.id} className="share-dialog__row">
            <span className="share-dialog__name">{i.email}</span>
            <span className="share-dialog__meta">Invited</span>
            <Button
              variant="link"
              size="sm"
              disabled={busy}
              onClick={() =>
                void run(async () => {
                  await api().cancelInvite(i.id);
                  await load();
                })
              }
            >
              Cancel
            </Button>
          </li>
        ))}
      </ul>
      {owner && (
        <form
          className="settings__row settings__row--wrap"
          onSubmit={(e) => {
            e.preventDefault();
            void invite();
          }}
        >
          <input
            className="settings__input"
            type="email"
            autoComplete="off"
            placeholder="Email address to invite"
            aria-label="Email address to invite"
            value={email}
            disabled={busy}
            onChange={(e) => setEmail(e.target.value)}
          />
          <Button
            type="submit"
            variant="primary"
            disabled={busy || email.trim() === ""}
          >
            Invite
          </Button>
        </form>
      )}
      {owner && past.length > 0 && (
        <div className="share-dialog__past">
          <span className="settings__muted">Shared with before:</span>
          {past.map((address) => (
            <Button
              key={address}
              variant="link"
              size="sm"
              disabled={busy}
              onClick={() => setEmail(address)}
            >
              {address}
            </Button>
          ))}
        </div>
      )}
      {told && <p className="settings__muted">{told}</p>}
      {error && (
        <p className="settings__error" role="alert">
          {error}
        </p>
      )}
    </div>
  );
}

function Deleted({
  vaultPath,
  share,
  owner,
}: {
  vaultPath: string;
  share: ShareInfo;
  owner: boolean;
}) {
  const [docs, setDocs] = useState<DeletedDoc[] | null>(null);
  const [purging, setPurging] = useState<string | null>(null);
  const { busy, error, run, setError } = useJob();

  const load = useCallback(async () => {
    try {
      setDocs(await shareTrash(share.scope));
    } catch (err) {
      setError(explain(err));
    }
  }, [share.scope, setError]);
  useEffect(() => {
    void load();
  }, [load]);

  return (
    <div className="share-dialog__section">
      <p className="settings__muted">
        What someone deleted for good, or took out of the shared{" "}
        {NOUN[share.kind]}, for as long as the server keeps it. A note put in
        the Trash is in everyone's Trash, not here. Restore puts a note back as
        it was: one that was in the Trash is in the Trash again.
      </p>
      {docs === null && !error && <p className="settings__muted">Loading…</p>}
      {docs?.length === 0 && (
        <p className="settings__muted">Nothing was deleted.</p>
      )}
      <ul className="share-dialog__list">
        {docs?.map((d) => (
          <li key={d.id} className="share-dialog__row">
            <span className="share-dialog__name">
              {d.title || (d.kind === "tasklist" ? "Task list" : "Untitled")}
            </span>
            <span className="share-dialog__meta">
              {d.deleted_by} · {ago(d.deleted_at)}
            </span>
            <Button
              variant="link"
              size="sm"
              disabled={busy}
              onClick={() =>
                void run(async () => {
                  await restoreDeleted(share.scope, d);
                  await load();
                  void syncVaultNow(vaultPath);
                })
              }
            >
              Restore
            </Button>
            {owner && (
              <Button
                variant="link"
                size="sm"
                disabled={busy}
                onClick={() => setPurging(d.id)}
              >
                Delete for good
              </Button>
            )}
            {purging === d.id && (
              <ConfirmBar
                question="Delete it for good? Nobody can get it back."
                confirmLabel="Delete for good"
                confirmDisabled={busy}
                onConfirm={() => {
                  setPurging(null);
                  void run(async () => {
                    await purgeDeleted(share.scope, d.id);
                    await load();
                  });
                }}
                onCancel={() => setPurging(null)}
              />
            )}
          </li>
        ))}
      </ul>
      {error && (
        <p className="settings__error" role="alert">
          {error}
        </p>
      )}
    </div>
  );
}

const VERB = {
  created: "added",
  edited: "edited",
  deleted: "deleted",
} as const;

function Activity({ share }: { share: ShareInfo }) {
  const [entries, setEntries] = useState<ActivityEntry[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    let cancelled = false;
    shareActivity(share.scope).then(
      (list) => !cancelled && setEntries(foldActivity(list)),
      (err) => !cancelled && setError(explain(err)),
    );
    return () => {
      cancelled = true;
    };
  }, [share.scope]);
  return (
    <div className="share-dialog__section">
      {entries === null && !error && (
        <p className="settings__muted">Loading…</p>
      )}
      {entries?.length === 0 && (
        <p className="settings__muted">Nothing has happened yet.</p>
      )}
      <ul className="share-dialog__list">
        {entries?.map((e) => (
          <li key={`${e.id}@${e.at}`} className="share-dialog__row">
            <span className="share-dialog__name">
              {e.by} {VERB[e.event]}{" "}
              {e.title
                ? `“${e.title}”`
                : e.kind === "tasklist"
                  ? "the task list"
                  : "a note"}
            </span>
            <span className="share-dialog__meta">{ago(e.at)}</span>
          </li>
        ))}
      </ul>
      {error && (
        <p className="settings__error" role="alert">
          {error}
        </p>
      )}
    </div>
  );
}

function ShareDialog({ vaultPath, target, shares, onClose }: ShareDialogProps) {
  useBack(onClose);
  const share = shareOf(shares, target.kind, target.id);
  return (
    <Modal
      label={`Share ${target.name}`}
      onClose={onClose}
      className="share-dialog"
    >
      <header className="modal__header">
        <h2 className="modal__title">
          {share ? "Shared" : "Share"} “{target.name}”
        </h2>
      </header>
      {share ? (
        <ManageShare
          vaultPath={vaultPath}
          share={share}
          shares={shares}
          onGone={onClose}
        />
      ) : (
        <StartSharing vaultPath={vaultPath} target={target} />
      )}
      <footer className="modal__footer">
        <div className="modal__actions">
          <Button data-autofocus onClick={onClose}>
            Close
          </Button>
        </div>
      </footer>
    </Modal>
  );
}

export default ShareDialog;
