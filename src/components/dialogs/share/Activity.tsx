// The Activity tab: what happened in the share lately.
import { useEffect, useState } from "react";
import { ago } from "../../../lib/relativeTime";
import { foldActivity } from "../../../lib/sync/activity";
import type { ActivityEntry } from "../../../lib/sync/neonApi";
import { type ShareInfo, shareActivity } from "../../../lib/sync/shareService";
import { explain } from "../../../lib/sync/syncMessages";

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

export default Activity;
