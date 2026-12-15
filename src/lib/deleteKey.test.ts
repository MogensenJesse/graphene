import { expect, test } from "vitest";
import { isDeleteKey } from "./deleteKey";

test("Delete deletes everywhere", () => {
  expect(isDeleteKey("Delete", false, false)).toBe(true);
  expect(isDeleteKey("Delete", false, true)).toBe(true);
});

test("on a Mac Command+Backspace deletes too, a plain Backspace never does", () => {
  expect(isDeleteKey("Backspace", true, true)).toBe(true);
  expect(isDeleteKey("Backspace", false, true)).toBe(false);
  // Windows has no Command key: Win+Backspace is not Delete
  expect(isDeleteKey("Backspace", true, false)).toBe(false);
  expect(isDeleteKey("a", true, true)).toBe(false);
});
