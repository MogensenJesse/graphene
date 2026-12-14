// The body of the Share dialog: the invitation field of a folder, list or note that is not shared yet, and for a shared one the tabs of
// People, Deleted and Activity with the way out for a member.
import { useState, useSyncExternalStore } from "react";
import {
  keepAsCopy,
  leaveShare,
  type ShareInfo,
} from "../../../lib/sync/shareService";
import { getShareStatus, subscribeStatus } from "../../../lib/sync/syncStatus";
import type { ShareTarget } from "../../sharing/ShareContext";
import Button from "../../ui/Button";
import ConfirmBar from "../../ui/ConfirmBar";
import Segmented from "../../ui/Segmented";
import Activity from "./Activity";
import Deleted from "./Deleted";
import People from "./People";
import { NOUN, useJob } from "./shareParts";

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

export default ManageShare;
