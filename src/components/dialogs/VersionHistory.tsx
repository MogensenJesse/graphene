// "Version history…" of a note in a vault that syncs: the versions the server keeps, newest first; choosing one shows its
// text next to the note as it is now, and Restore writes that title and text into the note as a normal edit, which syncs as a new
// version. Nothing on the server is rewritten.
import { useCallback, useEffect, useMemo, useState } from "react";
import { useBack } from "../../hooks/useBack";
import { api } from "../../lib/sync/account";
import {
  fetchPictures,
  loadVersion,
  type NoteVersion,
} from "../../lib/sync/history";
import { syncVaultNow } from "../../lib/sync/service";
import { explain } from "../../lib/sync/syncMessages";
import type { RevInfo } from "../../lib/sync/types";
import { vaultIoTauri } from "../../lib/sync/vaultIoTauri";
import Button from "../ui/Button";
import Modal from "../ui/Modal";

interface VersionHistoryProps {
  vaultPath: string;
  /** The server's id of the vault. */
  scope: string;
  item: { id: string; title: string; body: string };
  /** Writes the chosen version into the note. Called after the pictures it uses are here. */
  onRestore: (version: NoteVersion) => void;
  onClose: () => void;
}

const when = (iso: string) =>
  new Date(iso).toLocaleString(undefined, {
    dateStyle: "medium",
    timeStyle: "short",
  });

const size = (bytes: number) =>
  bytes < 1024 ? `${bytes} B` : `${(bytes / 1024).toFixed(1)} KB`;

function VersionHistory({
  vaultPath,
  scope,
  item,
  onRestore,
  onClose,
}: VersionHistoryProps) {
  useBack(onClose);
  const remote = useMemo(() => api().remote(scope), [scope]);
  const [versions, setVersions] = useState<RevInfo[] | null>(null);
  const [selected, setSelected] = useState<number | null>(null);
  // null: not read yet, "gone": the server no longer has it
  const [texts, setTexts] = useState<Map<number, NoteVersion | "gone">>(
    new Map(),
  );
  const [error, setError] = useState<string | null>(null);
  const [restoring, setRestoring] = useState(false);

  useEffect(() => {
    let cancelled = false;
    remote.listRevs(item.id).then(
      (list) => {
        if (cancelled) return;
        setVersions(list);
        // The newest old version is the one a person usually wants to look at; with only the current one, that
        setSelected((list.find((v) => !v.current) ?? list[0])?.rev ?? null);
      },
      (err) => !cancelled && setError(explain(err)),
    );
    return () => {
      cancelled = true;
    };
  }, [remote, item.id]);

  useEffect(() => {
    if (selected === null || texts.has(selected)) return;
    let cancelled = false;
    loadVersion(remote, item.id, selected).then(
      (v) => {
        if (!cancelled)
          setTexts((prev) => new Map(prev).set(selected, v ?? "gone"));
      },
      (err) => !cancelled && setError(explain(err)),
    );
    return () => {
      cancelled = true;
    };
  }, [remote, item.id, selected, texts]);

  const chosen = versions?.find((v) => v.rev === selected);
  const text = selected === null ? undefined : texts.get(selected);
  const version = text && text !== "gone" ? text : null;
  const same = version?.title === item.title && version.body === item.body;

  const restore = useCallback(async () => {
    if (!version) return;
    setRestoring(true);
    setError(null);
    try {
      // What is here goes to the server first, so the text this replaces is a version too
      if ((await syncVaultNow(vaultPath)) === null) {
        setError(
          "The text you have now could not be synced first, so nothing was restored. Try again when the vault syncs.",
        );
        setRestoring(false);
        return;
      }
      await fetchPictures(remote, vaultIoTauri(vaultPath), version.images);
      onRestore(version);
    } catch (err) {
      setError(explain(err));
      setRestoring(false);
    }
  }, [vaultPath, remote, version, onRestore]);

  return (
    <Modal label="Version history" onClose={onClose} className="history-dialog">
      <header className="modal__header">
        <h2 className="modal__title">Version history</h2>
        <p className="history-dialog__sub">{item.title}</p>
      </header>

      <div className="history-dialog__main">
        <div className="history-dialog__list" data-scrollbar>
          {versions === null && !error && (
            <p className="history-dialog__note">Loading…</p>
          )}
          {versions?.map((v) => (
            <button
              key={v.rev}
              type="button"
              className="history-dialog__version"
              aria-pressed={v.rev === selected}
              onClick={() => setSelected(v.rev)}
            >
              <span className="history-dialog__when">{when(v.updatedAt)}</span>
              <span className="history-dialog__meta">
                {v.current ? "Current · " : ""}
                {v.updatedBy ? `${v.updatedBy} · ` : ""}
                {size(v.size)}
              </span>
            </button>
          ))}
          {versions?.length === 0 && (
            <p className="history-dialog__note">
              The server has no version of this note yet.
            </p>
          )}
        </div>

        <div className="history-dialog__panes" data-scrollbar>
          {chosen && (
            <section className="history-dialog__pane">
              <h3 className="history-dialog__label">
                {chosen.current
                  ? "Current version on the server"
                  : "This version"}
              </h3>
              {text === undefined && (
                <p className="history-dialog__note">Loading…</p>
              )}
              {text === "gone" && (
                <p className="history-dialog__note">
                  The server no longer has this version.
                </p>
              )}
              {version && (
                <>
                  <p className="history-dialog__title">{version.title}</p>
                  <pre className="history-dialog__text">{version.body}</pre>
                </>
              )}
            </section>
          )}
          <section className="history-dialog__pane">
            <h3 className="history-dialog__label">The note now</h3>
            <p className="history-dialog__title">{item.title}</p>
            <pre className="history-dialog__text">{item.body}</pre>
          </section>
        </div>
      </div>

      <footer className="modal__footer">
        <p className="history-dialog__note">
          A version is saved each time a sync sends a change, so changes made
          without a connection for a while count as one.
          {same && " The chosen version is the same as the note now."}
        </p>
        {error && (
          <p className="history-dialog__error" role="alert">
            {error}
          </p>
        )}
        <div className="modal__actions">
          <Button data-autofocus onClick={onClose}>
            Close
          </Button>
          <Button
            variant="primary"
            onClick={restore}
            disabled={!version || chosen?.current || same || restoring}
          >
            {restoring ? "Restoring…" : "Restore this version"}
          </Button>
        </div>
      </footer>
    </Modal>
  );
}

export default VersionHistory;
