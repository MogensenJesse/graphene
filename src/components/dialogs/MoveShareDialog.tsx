import type { ShareChange } from "../sharing/ShareContext";
import Button from "../ui/Button";
import Modal from "../ui/Modal";

interface MoveShareDialogProps {
  /** The note's title */
  title: string;
  change: ShareChange;
  onConfirm: () => void;
  onCancel: () => void;
}

// Asked before a note moves into or out of a shared folder: the people in a share see what is in its folder, so a move changes who can
// see the note. Out of a share the note is deleted there (the share's Deleted list holds it) and stays the mover's own.
function MoveShareDialog({
  title,
  change: { leaves, enters },
  onConfirm,
  onCancel,
}: MoveShareDialogProps) {
  const heading =
    leaves && enters
      ? `Move “${title}” from “${leaves.name}” to “${enters.name}”?`
      : leaves
        ? `Move “${title}” out of “${leaves.name}”?`
        : `Move “${title}” into “${enters?.name}”?`;
  return (
    <Modal label="Move a note" onClose={onCancel}>
      <header className="modal__header">
        <h2 className="modal__title">{heading}</h2>
      </header>
      <div className="modal__body move-share__body">
        {leaves && (
          <p className="settings__text">
            “{leaves.name}” is shared. Everyone else in it will lose this note:
            it goes to that share’s Deleted list (in Share…, under Deleted). You
            keep it.
          </p>
        )}
        {enters && (
          <p className="settings__text">
            “{enters.name}” is shared. Everyone in it will see this note and can
            change it.
          </p>
        )}
      </div>
      <footer className="modal__footer">
        <div className="modal__actions">
          <Button onClick={onCancel}>Cancel</Button>
          <Button variant="primary" data-autofocus onClick={onConfirm}>
            Move
          </Button>
        </div>
      </footer>
    </Modal>
  );
}

export default MoveShareDialog;
