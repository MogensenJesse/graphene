// "Share…" of a folder or a task list: who it is shared with (the owner adds and removes people; adding the first person is what
// shares it, removing the last ends the share), what was deleted in it and can be had back, what happened in it lately, and the way
// out for a member (leave, or keep it as a copy of one's own here). Everything the server says goes through `explain`, which has a
// sentence for each refusal.
import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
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
  endShareIfEmpty,
  keepAsCopy,
  leaveShare,
  purgeDeleted,
  restoreDeleted,
  type ShareInfo,
  shareActivity,
  shareTrash,
  shareWith,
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

const NOUN = { folder: "folder", list: "task list", note: "note" } as const;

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

type Tab = "people" | "trash" | "activity";

/**
 * One dialog for a folder or list, shared or not. Not shared: only the invitation field, and inviting the first person is what shares
 * it. Shared: People, Deleted and Activity, and the way out for a member (leave, or keep a copy here). The owner has no "stop": removing
 * the last person ends the share (see People).
 */
function ManageShare({
  vaultPath,
  target,
  share,
  shares,
  onGone,
}: {
  vaultPath: string;
  target: ShareTarget;
  share: ShareInfo | null;
  /** Every share of this vault: the invitation field offers the people invited to the ones this account owns. */
  shares: readonly ShareInfo[];
  /** The share is not this device's any more (left, kept as a copy): the dialog has nothing more to show. */
  onGone: () => void;
}) {
  const [tab, setTab] = useState<Tab>("people");
  const status = useSyncExternalStore(subscribeStatus, () =>
    getShareStatus(share?.scope ?? ""),
  );
  const owner = !share || share.role === "owner";
  const noun = NOUN[target.kind];
  const things = { folder: "its notes", list: "its tasks", note: "the note" }[
    target.kind
  ];
  const whole = target.kind === "note";
  const [confirm, setConfirm] = useState<"leave" | "keep" | null>(null);
  const { busy, error, run } = useJob();
  // What a share that is on its way out can still do here: leave and keep need a share
  const foot = share && (!owner || status.state === "error" || confirm);

  return (
    <>
      <div className="modal__body share-dialog__body">
        {share ? (
          <p className="settings__muted">
            {owner
              ? `You share this ${noun}. It counts toward your storage.`
              : `${share.from ? `${share.from} shares` : "Shared with you"}: this ${noun} is kept up to date with the others.`}{" "}
            Everyone in it can change and delete {things}.
            {share.kind === "folder" &&
              " Taking a note out of the folder deletes it for the others too."}
          </p>
        ) : (
          <>
            <p className="settings__text">
              Share this {noun} by adding someone to it. You and everyone you
              add keep {whole ? "it" : "what is in it"} up to date together, on
              all your devices. Each of you needs an account on a paid plan.
            </p>
            <p className="settings__text">
              {whole ? "The note" : "What is in it"} syncs to the share instead
              of to your own copy, and counts toward <em>your</em> storage.
              Everyone in it can change and delete {things}.
              {target.kind === "folder" &&
                " Taking a note out of the shared folder deletes it for the others too."}
            </p>
          </>
        )}
        {status.state === "error" && status.message && (
          <p className="settings__error" role="alert">
            {status.message}
          </p>
        )}
        {share && (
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
        )}
        {(tab === "people" || !share) && (
          <People
            vaultPath={vaultPath}
            target={target}
            share={share}
            shares={shares}
          />
        )}
        {share && tab === "trash" && (
          <Deleted vaultPath={vaultPath} share={share} owner={owner} />
        )}
        {share && tab === "activity" && <Activity share={share} />}
      </div>
      {foot && (
        <div className="share-dialog__foot">
          {share && confirm === "leave" && (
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
          {share && confirm === "keep" && (
            <ConfirmBar
              question={`Stop syncing “${share.name}” on this device? The ${noun} stays here as your own copy. The share goes on without it.`}
              confirmLabel="Keep my copy"
              confirmDisabled={busy}
              onConfirm={() =>
                void run(async () => {
                  await keepAsCopy(vaultPath, share.scope);
                  onGone();
                })
              }
              onCancel={() => setConfirm(null)}
            />
          )}
          {confirm === null && (
            <div className="settings__row settings__row--wrap">
              {!owner && (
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
      )}
    </>
  );
}

function People({
  vaultPath,
  target,
  share,
  shares,
}: {
  vaultPath: string;
  target: ShareTarget;
  /** Null while the folder or list is not shared: adding the first person shares it. */
  share: ShareInfo | null;
  shares: readonly ShareInfo[];
}) {
  const owner = !share || share.role === "owner";
  const scope = share?.scope ?? null;
  const noun = NOUN[target.kind];
  const [members, setMembers] = useState<Members | null>(null);
  const [email, setEmail] = useState("");
  const [told, setTold] = useState<string | null>(null);
  const [removing, setRemoving] = useState<string | null>(null);
  const { busy, error, run, setError } = useJob();
  // A share that was there when the dialog opened, not one this dialog made: only that one is looked at for being empty
  const opened = useRef(scope !== null);
  const newest = useRef(0);

  const load = useCallback(
    async (of: string) => {
      const n = ++newest.current;
      try {
        const got = await api().listMembers(of);
        if (n === newest.current) setMembers(got);
      } catch (err) {
        setError(explain(err));
      }
    },
    [setError],
  );
  useEffect(() => {
    if (scope) void load(scope);
    else setMembers(null);
  }, [scope, load]);

  // The person who owns a share with nobody in it (the last one left or said no) opens it to a plain invitation field again
  useEffect(() => {
    if (!opened.current || !members || !scope || !owner) return;
    opened.current = false;
    if (
      !members.members.some((m) => m.role !== "owner") &&
      !members.invites.length
    )
      void endShareIfEmpty(vaultPath, scope).catch(() => {});
  }, [members, scope, owner, vaultPath]);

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
      ownScopes.split(",").map((s) => api().listMembers(s)),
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
    const inShare = members
      ? [
          ...members.members.map((m) => m.email ?? ""),
          ...members.invites.map((i) => i.email),
        ]
      : [];
    return pastRecipients(others, rememberedRecipients(), inShare);
  }, [others, members]);

  // Everyone but the owner, the people the share is for: removing the last one ends it
  const people =
    (members?.members.filter((m) => m.role !== "owner").length ?? 0) +
    (members?.invites.length ?? 0);
  const lastOne = people === 1;
  const endsIt = share
    ? `Nobody else is left, so this also stops sharing “${share.name}”. You keep the ${noun}; they keep a copy of what is in it.`
    : "";

  const invite = () =>
    run(async () => {
      const address = email.trim();
      const sent = await shareWith(vaultPath, target, address);
      rememberRecipient(address);
      setEmail("");
      setTold(
        sent.mailed
          ? `An invitation was mailed to ${address}.`
          : `The invitation for ${address} is made, but the mail could not be sent. Tell them to sign in to Graphene with that address: it is waiting under Account.`,
      );
      await load(sent.scope);
    });

  /** Takes a person (or an invitation) away; when that was the last one the share ends with it. */
  const take = (job: () => Promise<void>) =>
    run(async () => {
      await job();
      if (scope && !(await endShareIfEmpty(vaultPath, scope)))
        await load(scope);
    });

  return (
    <div className="share-dialog__section">
      {scope && members === null && !error && (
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
                question={
                  lastOne
                    ? endsIt
                    : `Remove ${m.email ?? m.name}? They keep a copy of what is in the share on their own devices, and get no more changes.`
                }
                confirmLabel={lastOne ? "Remove and stop sharing" : "Remove"}
                confirmDisabled={busy}
                onConfirm={() => {
                  setRemoving(null);
                  void take(async () => {
                    if (scope) await api().removeMember(scope, m.user_id);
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
                lastOne
                  ? setRemoving(i.id)
                  : void take(async () => {
                      await api().cancelInvite(i.id);
                    })
              }
            >
              Cancel
            </Button>
            {removing === i.id && (
              <ConfirmBar
                question={endsIt}
                confirmLabel="Cancel and stop sharing"
                confirmDisabled={busy}
                onConfirm={() => {
                  setRemoving(null);
                  void take(async () => {
                    await api().cancelInvite(i.id);
                  });
                }}
                onCancel={() => setRemoving(null)}
              />
            )}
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
            placeholder={`Email address to ${share ? "invite" : "share with"}`}
            aria-label={`Email address to ${share ? "invite" : "share with"}`}
            value={email}
            disabled={busy}
            onChange={(e) => setEmail(e.target.value)}
          />
          <Button
            type="submit"
            variant="primary"
            disabled={busy || email.trim() === ""}
          >
            {share ? "Invite" : "Share"}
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
      <ManageShare
        vaultPath={vaultPath}
        target={target}
        share={share ?? null}
        shares={shares}
        onGone={onClose}
      />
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
