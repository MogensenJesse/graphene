// src/lib/sync/syncMark.test.ts
import assert from "node:assert/strict";
import { test } from "vitest";
import type { SyncStatus } from "./service";
import { syncMark } from "./syncMark";

const at = (h: number) => `${h}:00`;
const status = (s: Partial<SyncStatus>): SyncStatus => ({
  state: "idle",
  at: null,
  message: null,
  ...s,
});

test("a vault that does not sync, or has not been asked yet, has no mark", () => {
  assert.equal(syncMark(status({}), at), null);
});

test("an idle vault says when it last synced, and what a sync left out", () => {
  assert.deepEqual(syncMark(status({ at: 14 }), at), {
    state: "idle",
    label: "Synced at 14:00.",
  });
  assert.equal(
    syncMark(status({ at: 14, message: "One picture is over 6 MB." }), at)
      ?.label,
    "Synced at 14:00. One picture is over 6 MB.",
  );
});

test("a running sync says how far it is, else that it runs", () => {
  assert.deepEqual(syncMark(status({ state: "syncing" }), at), {
    state: "syncing",
    label: "Syncing…",
  });
  assert.equal(
    syncMark(status({ state: "syncing", message: "Sending 100 of 250…" }), at)
      ?.label,
    "Sending 100 of 250…",
  );
});

test("an error shows its sentence, with or without an earlier sync", () => {
  assert.deepEqual(
    syncMark(
      status({ state: "error", at: 9, message: "You are signed out." }),
      at,
    ),
    { state: "error", label: "You are signed out." },
  );
  assert.equal(
    syncMark(status({ state: "error" }), at)?.label,
    "Syncing stopped.",
  );
});
