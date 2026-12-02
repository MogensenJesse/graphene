// src/lib/sync/pollDelay.test.ts
import assert from "node:assert/strict";
import { test } from "vitest";
import { IDLE_AFTER_MS, IDLE_POLL_MS, POLL_MS, pollDelay } from "./pollDelay";

test("a window is asked every ten minutes while the person is about, every thirty after an hour of nothing", () => {
  assert.equal(pollDelay(0), POLL_MS);
  assert.equal(pollDelay(IDLE_AFTER_MS - 1), POLL_MS);
  assert.equal(pollDelay(IDLE_AFTER_MS), IDLE_POLL_MS);
  assert.equal(pollDelay(8 * IDLE_AFTER_MS), IDLE_POLL_MS);
});
