import { expect, test } from "vitest";
import { shortcutLabel, shortcutParts } from "./shortcutLabel";

test("a shortcut is shown as written on a computer", () => {
  expect(shortcutLabel("Ctrl+K", false)).toBe("Ctrl+K");
  expect(shortcutLabel("Ctrl+Shift+N", false)).toBe("Ctrl+Shift+N");
  expect(shortcutLabel("Del", false)).toBe("Del");
  expect(shortcutLabel("F2", false)).toBe("F2");
  expect(shortcutParts("Ctrl+,", false)).toEqual(["Ctrl", ","]);
});

test("a shortcut is shown the Mac way on a Mac", () => {
  expect(shortcutLabel("Ctrl+K", true)).toBe("⌘K");
  expect(shortcutLabel("Ctrl+,", true)).toBe("⌘,");
  // Apple's order: Option, Shift, Command, then the key
  expect(shortcutLabel("Ctrl+Shift+N", true)).toBe("⇧⌘N");
  expect(shortcutLabel("Shift+Alt+Ctrl+Z", true)).toBe("⌥⇧⌘Z");
  // Delete is Command + Backspace there
  expect(shortcutLabel("Del", true)).toBe("⌘⌫");
  expect(shortcutParts("Del", true)).toEqual(["⌘", "⌫"]);
  // a function key has no symbol
  expect(shortcutLabel("F2", true)).toBe("F2");
});
