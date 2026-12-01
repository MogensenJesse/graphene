// src/lib/keyboard.test.ts
import assert from "node:assert/strict";
import { test } from "vitest";
import { keyboardUp } from "./keyboard";

test("a window much shorter than it has been has the keyboard over it", () => {
  assert.equal(keyboardUp(464, 792), true); // a phone with the keyboard up
  assert.equal(keyboardUp(792, 792), false);
  assert.equal(keyboardUp(740, 792), false); // a suggestion strip or a bar is not a keyboard
});
