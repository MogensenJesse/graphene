// Which folder rows get the mark and which folders may not be deleted: the pure part of the sharing marks.
import assert from "node:assert/strict";
import { test } from "vitest";
import type { ShareInfo } from "../../lib/sync/shareService";
import {
  folderShareChange,
  holdsShare,
  shareChange,
  shareOf,
  shareOfPlace,
  taskShareChange,
} from "./ShareContext";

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

test("a folder may not be deleted when it is a share or holds one, but a folder inside a share may", () => {
  const shares = [folder("Work/Plans"), list];
  assert.equal(holdsShare(shares, "Work/Plans"), true);
  assert.equal(holdsShare(shares, "Work"), true);
  assert.equal(holdsShare(shares, "Work/Plans/Sub"), false);
  assert.equal(holdsShare(shares, "Work/Notes"), false);
  assert.equal(holdsShare(shares, "Wor"), false);
  assert.equal(holdsShare([list], "groceries"), false);
});

test("a note's moves are asked about only when they change who can see it", () => {
  const plans = folder("Work/Plans");
  const trips = folder("Trips");
  const shares = [plans, trips, list];
  assert.equal(shareOfPlace(shares, "Work/Plans")?.scope, "Work/Plans");
  assert.equal(shareOfPlace(shares, "Work/Plans/Sub")?.scope, "Work/Plans"); // inside a share
  assert.equal(shareOfPlace(shares, "Work"), undefined);
  assert.equal(shareOfPlace(shares, "Work/PlansB"), undefined); // only a whole folder name
  assert.equal(shareOfPlace(shares, null), undefined);
  assert.equal(shareOfPlace(shares, "groceries"), undefined); // a list is not a folder

  // out of a share, into one, between two, and none of them
  assert.deepEqual(shareChange(shares, "n", "Work/Plans", null), {
    leaves: plans,
    enters: null,
  });
  assert.deepEqual(shareChange(shares, "n", "Notes", "Trips/Sub"), {
    leaves: null,
    enters: trips,
  });
  assert.deepEqual(shareChange(shares, "n", "Trips", "Work/Plans"), {
    leaves: trips,
    enters: plans,
  });
  assert.equal(shareChange(shares, "n", "Notes", null), null);
  // inside the same share, however deep, nobody's view changes
  assert.equal(shareChange(shares, "n", "Work/Plans", "Work/Plans/Sub"), null);
  assert.equal(shareChange(shares, "n", "Work/Plans/Sub", "Work/Plans"), null);
  // a note that is a share of its own keeps it wherever it sits
  const note: ShareInfo = {
    scope: "ns",
    kind: "note",
    at: "n",
    name: "N",
    role: "owner",
  };
  assert.equal(shareChange([...shares, note], "n", "Work/Plans", null), null);
});

test("moving a folder is asked about like a note, a shared folder takes its share along, and shares never nest", () => {
  const plans = folder("Work/Plans");
  const trips = folder("Trips");
  const shares = [plans, trips, list];
  assert.deepEqual(folderShareChange(shares, "Notes", "Trips"), {
    leaves: null,
    enters: trips,
  });
  assert.deepEqual(folderShareChange(shares, "Trips/Rome", null), {
    leaves: trips,
    enters: null,
  });
  assert.deepEqual(folderShareChange(shares, "Trips/Rome", "Work/Plans/Sub"), {
    leaves: trips,
    enters: plans,
  });
  assert.equal(folderShareChange(shares, "Trips/Rome", "Trips/Italy"), null);
  assert.equal(folderShareChange(shares, "Notes", "Work"), null);
  // the share itself, and a folder that holds one
  assert.equal(folderShareChange(shares, "Trips", "Notes"), null);
  assert.equal(folderShareChange(shares, "Work", null), null);
  assert.equal(folderShareChange(shares, "Trips", "Work/Plans"), "nested");
  assert.equal(folderShareChange(shares, "Work", "Trips/Rome"), "nested");
});

test("a task's move is asked about when one of the two lists is shared", () => {
  assert.deepEqual(taskShareChange([list], "groceries", "own"), {
    leaves: list,
    enters: null,
  });
  assert.deepEqual(taskShareChange([list], "own", "groceries"), {
    leaves: null,
    enters: list,
  });
  assert.equal(taskShareChange([list], "own", "other"), null);
});
