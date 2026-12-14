// The People tab: who the share is with, the invitation field and the way to remove or leave.
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { api } from "../../../lib/sync/account";
import type { Members } from "../../../lib/sync/neonApi";
import {
  pastRecipients,
  rememberedRecipients,
  rememberRecipient,
} from "../../../lib/sync/recipients";
import {
  endShareIfEmpty,
  type ShareInfo,
  shareWith,
} from "../../../lib/sync/shareService";
import { explain } from "../../../lib/sync/syncMessages";
import type { ShareTarget } from "../../sharing/ShareContext";
import Button from "../../ui/Button";
import ConfirmBar from "../../ui/ConfirmBar";
import { NOUN, useJob } from "./shareParts";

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

export default People;
