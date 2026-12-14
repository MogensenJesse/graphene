// A rescan of the vault (see loadVault) is only trusted when no write of ours started, ended or ran during it, or it could see a file
// mid-rename and drop the note.

let writeSeq = 0;
let writesPending = 0;
// Writes also run one at a time, in the order they were asked for: replaceItemFile writes the new file before it
// removes the old one, so a folder rename or a move of the same note running beside it could fail or bring the old text back
let queue: Promise<unknown> = Promise.resolve();

/** Runs `op` after every write asked for before it. Never call it from inside another `tracked` op: that would wait for itself. */
export async function tracked<T>(op: () => Promise<T>): Promise<T> {
  writeSeq++;
  writesPending++;
  const run = queue.then(op);
  queue = run.catch(() => {});
  try {
    return await run;
  } finally {
    writesPending--;
    writeSeq++;
  }
}

/** A snapshot to compare before and after a scan: equal and `pending` 0 on both sides means no write touched it. */
export function writeState(): { seq: number; pending: number } {
  return { seq: writeSeq, pending: writesPending };
}
