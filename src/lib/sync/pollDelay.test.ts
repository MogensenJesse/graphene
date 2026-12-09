import assert from "node:assert/strict";
import { test } from "vitest";
import {
  ACTIVE_FOR_MS,
  cameBack,
  FAST_POLL_MS,
  IDLE_AFTER_MS,
  IDLE_POLL_MS,
  POLL_MS,
  pollDelay,
} from "./pollDelay";

test("a person who is about gets a poll every minute", () => {
  assert.equal(pollDelay(0), FAST_POLL_MS);
  assert.equal(pollDelay(ACTIVE_FOR_MS - 1), FAST_POLL_MS);
});

test("five minutes without a key or a click slow it to ten minutes, an hour to thirty", () => {
  assert.equal(pollDelay(ACTIVE_FOR_MS), POLL_MS);
  assert.equal(pollDelay(IDLE_AFTER_MS - 1), POLL_MS);
  assert.equal(pollDelay(IDLE_AFTER_MS), IDLE_POLL_MS);
});

test("the pace never gets quicker than a minute (the free database sleeps between asks)", () => {
  assert.ok(FAST_POLL_MS >= 60_000);
  assert.ok(FAST_POLL_MS < POLL_MS && POLL_MS < IDLE_POLL_MS);
});

test("someone back after five minutes without doing anything gets a poll at once, a busy one does not", () => {
  assert.equal(cameBack(0), false);
  assert.equal(cameBack(ACTIVE_FOR_MS - 1), false);
  assert.equal(cameBack(ACTIVE_FOR_MS), true);
  assert.equal(cameBack(IDLE_AFTER_MS * 3), true);
});
