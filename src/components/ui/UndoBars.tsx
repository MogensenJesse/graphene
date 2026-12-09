import UndoToast from "./UndoToast";

interface UndoBarsProps {
  /** "Moved to trash": the note last deleted */
  trash: { id: string; title: string } | null;
  onUndoTrash: () => void;
  onCloseTrash: () => void;
  /** "Deleted a list or task" */
  undo: { key: number; what: string; title: string } | null;
  onUndo: () => void;
  onCloseUndo: () => void;
}

export default function UndoBars({
  trash,
  onUndoTrash,
  onCloseTrash,
  undo,
  onUndo,
  onCloseUndo,
}: UndoBarsProps) {
  return (
    <>
      {trash && (
        <UndoToast
          key={trash.id}
          message={
            <>
              Moved &ldquo;
              <span className="toast__title">{trash.title || "Untitled"}</span>
              &rdquo; to trash
            </>
          }
          onUndo={onUndoTrash}
          onClose={onCloseTrash}
        />
      )}
      {undo && (
        <UndoToast
          key={undo.key}
          message={
            <>
              Deleted {undo.what}&ldquo;
              <span className="toast__title">{undo.title}</span>
              &rdquo;
            </>
          }
          onUndo={onUndo}
          onClose={onCloseUndo}
        />
      )}
    </>
  );
}
