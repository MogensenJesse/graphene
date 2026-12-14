// The Deleted tab: what was deleted in the share and can be had back (or erased for good).
import { useCallback, useEffect, useState } from "react";
import { ago } from "../../../lib/relativeTime";
import type { DeletedDoc } from "../../../lib/sync/neonApi";
import { syncVaultNow } from "../../../lib/sync/service";
import {
  purgeDeleted,
  restoreDeleted,
  type ShareInfo,
  shareTrash,
} from "../../../lib/sync/shareService";
import { explain } from "../../../lib/sync/syncMessages";
import Button from "../../ui/Button";
import ConfirmBar from "../../ui/ConfirmBar";
import { NOUN, useJob } from "./shareParts";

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

export default Deleted;
