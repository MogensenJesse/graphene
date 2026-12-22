import type { MoveAsk } from "../../hooks/useShareUi";
import Button from "../ui/Button";
import Modal from "../ui/Modal";

interface MoveShareDialogProps extends Omit<MoveAsk, "go"> {
  onConfirm: () => void;
  onCancel: () => void;
}

// What the others lose when it leaves a share, and what they get when it comes into one. A note that leaves is deleted there (the share's
// Deleted list holds it); a task is a line of its list's file, so there is no Deleted entry for it
const LOSES = {
  note: "this note: it goes to that share’s Deleted list (in Sharing…, under Deleted). You keep it.",
  folder:
    "this folder: its notes go to that share’s Deleted list (in Sharing…, under Deleted). You keep it.",
  task: "this task. You keep it.",
};
const SEES = {
  note: "this note and can change it.",
  folder: "this folder with all its notes, and can change them.",
  task: "this task and can change it.",
};

// Asked before a note, a folder or a task moves into or out of a share: the people in a share see what is in its folder or list, so a
// move changes who can see it. What leaves a share stays the mover's own.
function MoveShareDialog({
  what,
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
    <Modal label={`Move a ${what}`} onClose={onCancel}>
      <header className="modal__header">
        <h2 className="modal__title">{heading}</h2>
      </header>
      <div className="modal__body move-share__body">
        {leaves && (
          <p className="settings__text">
            “{leaves.name}” is shared. Everyone else in it will lose{" "}
            {LOSES[what]}
          </p>
        )}
        {enters && (
          <p className="settings__text">
            “{enters.name}” is shared. Everyone in it will see {SEES[what]}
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
