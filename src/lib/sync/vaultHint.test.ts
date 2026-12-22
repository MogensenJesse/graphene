import assert from "node:assert/strict";
import { test } from "vitest";
import { vaultHint } from "./vaultHint";

test("a vault of the account is told by its newest change, or as empty", () => {
  const at = new Date().toISOString();
  assert.equal(vaultHint([]), "Empty");
  assert.equal(
    vaultHint([{ title: "Groceries", at }]),
    "Last change today: “Groceries”",
  );
  assert.equal(
    vaultHint([{ title: null, at }]),
    "Last change today: “Untitled”",
  );
});
