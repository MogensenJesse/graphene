// src/lib/sync/activity.test.ts
import assert from "node:assert/strict";
import { test } from "vitest";
import { foldActivity } from "./activity";
import type { ActivityEntry } from "./neonApi";

const e = (
  id: string,
  by: string,
  event: ActivityEntry["event"],
  at: string,
): ActivityEntry => ({ id, kind: "note", event, title: id, by, at });

test("a run of one person doing one thing to one note is one line, the newest of it", () => {
  const folded = foldActivity([
    e("a", "ann", "edited", "3"),
    e("a", "ann", "edited", "2"),
    e("a", "ann", "edited", "1"),
    e("a", "ben", "edited", "0"),
    e("b", "ben", "edited", "-1"),
    e("a", "ben", "edited", "-2"),
    e("a", "ben", "deleted", "-3"),
  ]);
  assert.deepEqual(
    folded.map((x) => `${x.id}/${x.by}/${x.event}/${x.at}`),
    [
      "a/ann/edited/3",
      "a/ben/edited/0",
      "b/ben/edited/-1",
      "a/ben/edited/-2",
      "a/ben/deleted/-3",
    ],
  );
  assert.deepEqual(foldActivity([]), []);
});
