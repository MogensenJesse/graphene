import { type ReactNode, useState } from "react";
import { explain } from "../../lib/sync/syncMessages";
import Button from "../ui/Button";
import Modal from "../ui/Modal";

interface DeleteVaultDialogProps {
  name: string;
  /** Where it is deleted: "everywhere", "from this phone", "from your account" */
  where: string;
  /** What goes and what stays, in sentences */
  children: ReactNode;
  /** Ways to do less than this */
  instead?: ReactNode;
  /** Deletes it, after which the caller takes the dialog away; a rejection means nothing was deleted, and the dialog says why. */
  onDelete: () => Promise<void>;
  onClose: () => void;
}

// Deleting a vault cannot be undone, so its name has to be typed first: a click or an Enter by accident does nothing.
function DeleteVaultDialog({
  name,
  where,
  children,
  instead,
  onDelete,
  onClose,
}: DeleteVaultDialogProps) {
  const [typed, setTyped] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const right = typed.trim().toLowerCase() === name.trim().toLowerCase();

  const go = async () => {
    if (!right || busy) return;
    setBusy(true);
    setError(null);
    try {
      await onDelete();
    } catch (err) {
      setError(`Nothing was deleted. ${explain(err)}`);
    } finally {
      setBusy(false); // still here also when an unsaved note held it back (the toast says so)
    }
  };

  return (
    <Modal label={`Delete ${name}`} onClose={onClose} className="add-vault">
      <header className="modal__header">
        <h2 className="modal__title">
          Delete “{name}” {where}?
        </h2>
      </header>
      <form
        onSubmit={(e) => {
          e.preventDefault();
          void go();
        }}
      >
        <div className="modal__body add-vault__body">
          <div className="add-vault__pane">{children}</div>
          <div className="add-vault__pane">
            <label className="settings__label" htmlFor="delete-vault-name">
              Type “{name}” to delete it
            </label>
            <input
              id="delete-vault-name"
              className="settings__input"
              data-autofocus
              autoComplete="off"
              spellCheck={false}
              value={typed}
              disabled={busy}
              onChange={(e) => setTyped(e.target.value)}
            />
          </div>
          {instead && <div className="settings__row">{instead}</div>}
        </div>
        <footer className="modal__footer">
          {error && (
            <p className="settings__error" role="alert">
              {error}
            </p>
          )}
          <div className="modal__actions">
            <Button onClick={onClose}>Cancel</Button>
            <Button type="submit" variant="danger" disabled={!right || busy}>
              {busy ? "Deleting…" : "Delete"}
            </Button>
          </div>
        </footer>
      </form>
    </Modal>
  );
}

export default DeleteVaultDialog;
