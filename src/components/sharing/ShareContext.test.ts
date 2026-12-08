// src/components/sharing/ShareContext.test.ts
// Which folder rows get the mark and which folders may not be deleted: the pure part of the sharing marks.
import assert from "node:assert/strict";
import { test } from "vitest";
import type { ShareInfo } from "../../lib/sync/service";
import { holdsShare, shareAround, shareOf } from "./ShareContext";

const folder = (at: string, scope = at): ShareInfo => ({
  scope,
  kind: "folder",
  at,
  name: at,
  role: "owner",
});
const list: ShareInfo = {
  scope: "l",
  kind: "list",
  at: "groceries",
  name: "Groceries",
  role: "editor",
};

test("a share is found by what it is: the folder's path or the list's id, and a folder is not a list", () => {
  const shares = [folder("Work/Plans"), list];
  assert.equal(shareOf(shares, "folder", "Work/Plans")?.scope, "Work/Plans");
  assert.equal(shareOf(shares, "folder", "Work"), undefined);
  assert.equal(shareOf(shares, "list", "groceries")?.scope, "l");
  assert.equal(shareOf(shares, "folder", "groceries"), undefined);
});

test("a folder in a share belongs to it, one beside it does not, and a name that merely starts alike is another folder", () => {
  const shares = [folder("Plans")];
  assert.equal(shareAround(shares, "Plans")?.scope, "Plans");
  assert.equal(shareAround(shares, "Plans/2027/Q1")?.scope, "Plans");
  assert.equal(shareAround(shares, "Plans 2")?.scope, undefined);
  assert.equal(shareAround(shares, "Other"), undefined);
});

test("a folder may not be deleted when it is a share or holds one, but a folder inside a share may", () => {
  const shares = [folder("Work/Plans"), list];
  assert.equal(holdsShare(shares, "Work/Plans"), true);
  assert.equal(holdsShare(shares, "Work"), true);
  assert.equal(holdsShare(shares, "Work/Plans/Sub"), false);
  assert.equal(holdsShare(shares, "Work/Notes"), false);
  assert.equal(holdsShare(shares, "Wor"), false);
  assert.equal(holdsShare([list], "groceries"), false);
});
