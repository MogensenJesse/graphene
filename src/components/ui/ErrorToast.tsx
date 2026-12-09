import { useEffect, useState } from "react";
import { useToastLife } from "../../hooks/useToastLife";
import { type AppError, onError } from "../../lib/reportError";
import Button from "./Button";

// Long enough to read a sentence and reach for Retry
const SHOW_MS = 10000;
// A notice is read, not acted on
const NOTICE_MS = 6000;

/** What went wrong with a write, with Retry when the failed write can be run again. App mounts one; the newest error replaces the one showing. */
function ErrorToast() {
  const [error, setError] = useState<AppError | null>(null);
  // Each error gets its own time on screen
  const { leaving, leave, stay } = useToastLife(
    error ? (error.notice ? NOTICE_MS : SHOW_MS) : null,
    () => setError(null),
    false,
    error,
  );

  useEffect(
    () =>
      onError((next) => {
        stay();
        setError(next);
      }),
    [stay],
  );

  if (!error) return null;
  const { retry } = error;

  return (
    <div
      key={error.id}
      className={`toast toast--${error.notice ? "notice" : "error"}${leaving ? " toast--leaving" : ""}`}
      role={error.notice ? "status" : "alert"}
    >
      <span className="toast__text">{error.message}</span>
      {retry && (
        <Button
          variant="primary"
          size="sm"
          onClick={() => {
            leave();
            Promise.resolve().then(retry).catch(console.error);
          }}
        >
          Retry
        </Button>
      )}
      <Button size="sm" onClick={leave}>
        Dismiss
      </Button>
    </div>
  );
}

export default ErrorToast;
