// src/lib/sync/syncLog.test.ts
// The list of recent syncs behind "Copy diagnostics": newest first, at most 20, and the same failure again is one line with a count.
import assert from "node:assert/strict";
import { beforeEach, test } from "vitest";
import { clearSyncLog, logSync, recentSyncs, SYNC_LOG_LIMIT } from "./syncLog";

beforeEach(clearSyncLog);

test("the newest sync is first and only the last 20 are kept", () => {
  for (let i = 0; i < SYNC_LOG_LIMIT + 5; i++) logSync("s", `pulled ${i}`, i);
  const log = recentSyncs();
  assert.equal(log.length, SYNC_LOG_LIMIT);
  assert.equal(log[0].outcome, `pulled ${SYNC_LOG_LIMIT + 4}`);
  assert.equal(log[log.length - 1].outcome, "pulled 5");
});

test("the same failure again is one line with a count and the latest time", () => {
  logSync("s", "pulled 1", 1);
  logSync("s", "error: offline", 2);
  logSync("s", "error: offline", 3);
  logSync("s", "error: offline", 4);
  const log = recentSyncs();
  assert.equal(log.length, 2);
  assert.deepEqual(
    [log[0].outcome, log[0].repeats, log[0].at],
    ["error: offline", 3, 4],
  );
});

test("a failure of another vault, or a good sync between, is a new line", () => {
  logSync("a", "error: offline", 1);
  logSync("b", "error: offline", 2);
  logSync("b", "pulled 1", 3);
  logSync("b", "error: offline", 4);
  assert.equal(recentSyncs().length, 4);
});
