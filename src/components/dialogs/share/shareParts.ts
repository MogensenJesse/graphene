import { useCallback, useState } from "react";
import { explain } from "../../../lib/sync/syncMessages";

export const NOUN = {
  folder: "folder",
  list: "task list",
  note: "note",
} as const;

/** Runs a job with a busy flag and the sentence of its failure, for the buttons of the dialog. */
export function useJob() {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const run = useCallback(async (job: () => Promise<void>) => {
    setBusy(true);
    setError(null);
    try {
      await job();
    } catch (err) {
      setError(explain(err));
    } finally {
      setBusy(false);
    }
  }, []);
  return { busy, error, run, setError };
}
