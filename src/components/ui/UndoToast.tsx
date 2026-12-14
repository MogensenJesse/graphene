import { type ReactNode, useEffect, useState } from "react";
import { useLatest } from "../../hooks/useLatest";
import { useToastLife } from "../../hooks/useToastLife";
import { isTextField } from "../../lib/textMenu";
import { modalOpen } from "../../lib/ui/focusTrap";
import Button from "./Button";

const SHOW_MS = 6000;

// The toasts on screen, oldest first: a note and a task can both be waiting, and Ctrl+Z undoes only the newest
const live: object[] = [];

// A text field keeps Ctrl+Z for its own undo, unless it has nothing to undo: an empty field, or the draft a delete has just opened
// (NoteEditor marks it `data-pristine` until something is typed), so Ctrl+Z straight after Del still brings the note back
const keepsKey = (target: EventTarget | null) =>
  isTextField(target) &&
  target.value !== "" &&
  target.dataset.pristine !== "true";

interface UndoToastProps {
  message: ReactNode;
  onUndo: () => void;
  onClose: () => void;
}

/**
 * A message with an Undo button, at the bottom of the main panel ("Moved "x" to trash"). It fades out and goes by
 * itself after a few seconds, unless the pointer or the focus is on it. Ctrl+Z is Undo, where it is not already a
 * text field's own undo.
 */
function UndoToast({ message, onUndo, onClose }: UndoToastProps) {
  const undo = useLatest(onUndo);
  const [held, setHeld] = useState(false);
  const { leaving } = useToastLife(SHOW_MS, onClose, held);

  useEffect(() => {
    const me = {};
    live.push(me);
    const onKeyDown = (e: KeyboardEvent) => {
      if (!(e.ctrlKey || e.metaKey) || e.shiftKey || e.altKey) return;
      if (e.key.toLowerCase() !== "z" || live[live.length - 1] !== me) return;
      if (keepsKey(e.target) || modalOpen()) return;
      if (document.querySelector('[role="menu"]')) return;
      e.preventDefault();
      undo.current();
    };
    document.addEventListener("keydown", onKeyDown);
    return () => {
      document.removeEventListener("keydown", onKeyDown);
      live.splice(live.indexOf(me), 1);
    };
  }, [undo]);

  return (
    <div
      className={`toast${leaving ? " toast--leaving" : ""}`}
      role="status"
      onMouseEnter={() => setHeld(true)}
      onMouseLeave={() => setHeld(false)}
      onFocus={() => setHeld(true)}
      onBlur={() => setHeld(false)}
    >
      <span className="toast__text">{message}</span>
      <Button variant="primary" size="sm" onClick={onUndo}>
        Undo
      </Button>
    </div>
  );
}

export default UndoToast;
