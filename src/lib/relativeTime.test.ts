// src/lib/relativeTime.test.ts
import assert from "node:assert/strict";
import { test } from "vitest";
import { ago } from "./relativeTime";

const NOW = Date.parse("2026-12-08T12:00:00Z");
const before = (seconds: number) =>
  new Date(NOW - seconds * 1000).toISOString();

test("a time is said in the largest whole unit, and a date from two weeks on", () => {
  assert.equal(ago(before(5), NOW), "just now");
  assert.equal(ago(before(60), NOW), "1 minute ago");
  assert.equal(ago(before(3 * 60 + 20), NOW), "3 minutes ago");
  assert.equal(ago(before(2 * 3600), NOW), "2 hours ago");
  assert.equal(ago(before(30 * 3600), NOW), "yesterday");
  assert.equal(ago(before(5 * 86_400), NOW), "5 days ago");
  assert.match(ago(before(30 * 86_400), NOW), /2026/);
  assert.equal(ago("not a time", NOW), "");
  assert.equal(ago(before(-60), NOW), "just now"); // a clock that is a little ahead
});
