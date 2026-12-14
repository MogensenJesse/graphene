import assert from "node:assert/strict";
import { test } from "vitest";
import {
  bodyKeyAction,
  type FieldInfo,
  type KeyInfo,
  panelKeyAction,
} from "./editorKeys";

const key = (k: string, mods: Partial<KeyInfo> = {}): KeyInfo => ({
  key: k,
  ctrlKey: false,
  metaKey: false,
  shiftKey: false,
  altKey: false,
  isComposing: false,
  ...mods,
});
const at = (value: string, from: number, to = from): FieldInfo => ({
  value,
  selectionStart: from,
  selectionEnd: to,
});
const plain = at("hello", 5);

test("Ctrl+Shift+Z is redo, with Ctrl or Command", () => {
  const redo = { kind: "redo" };
  assert.deepEqual(
    bodyKeyAction(key("Z", { ctrlKey: true, shiftKey: true }), plain, false),
    redo,
  );
  assert.deepEqual(
    bodyKeyAction(key("z", { metaKey: true, shiftKey: true }), plain, true),
    redo,
  );
  assert.equal(bodyKeyAction(key("z", { ctrlKey: true }), plain, false), null);
});

test("Ctrl+B and Ctrl+I format outside a code block and do nothing inside", () => {
  assert.deepEqual(bodyKeyAction(key("b", { ctrlKey: true }), plain, false), {
    kind: "format",
    type: "bold",
  });
  assert.deepEqual(bodyKeyAction(key("i", { metaKey: true }), plain, false), {
    kind: "format",
    type: "italic",
  });
  assert.equal(bodyKeyAction(key("b", { ctrlKey: true }), plain, true), null);
  assert.equal(bodyKeyAction(key("i", { ctrlKey: true }), plain, true), null);
});

test("Ctrl+L opens the language picker only inside a code block", () => {
  assert.deepEqual(bodyKeyAction(key("l", { ctrlKey: true }), plain, true), {
    kind: "picker",
  });
  assert.equal(bodyKeyAction(key("l", { ctrlKey: true }), plain, false), null);
  // with Alt or Shift it is another shortcut
  assert.equal(
    bodyKeyAction(key("l", { ctrlKey: true, altKey: true }), plain, true),
    null,
  );
});

test("Enter on a list line starts the next item", () => {
  const field = at("- one", 5);
  const action = bodyKeyAction(key("Enter"), field, false);
  assert.equal(action?.kind, "edit");
  if (action?.kind === "edit") assert.equal(action.edit.value, "- one\n- ");
});

test("Enter stays a plain Enter in a code block, with a modifier, while composing, or off a list", () => {
  const field = at("- one", 5);
  assert.equal(bodyKeyAction(key("Enter"), field, true), null);
  assert.equal(
    bodyKeyAction(key("Enter", { shiftKey: true }), field, false),
    null,
  );
  assert.equal(
    bodyKeyAction(key("Enter", { ctrlKey: true }), field, false),
    null,
  );
  assert.equal(
    bodyKeyAction(key("Enter", { isComposing: true }), field, false),
    null,
  );
  assert.equal(bodyKeyAction(key("Enter"), plain, false), null);
});

test("Tab and Shift+Tab move a list line in and out", () => {
  const field = at("- one", 5);
  const tab = bodyKeyAction(key("Tab"), field, false);
  assert.equal(tab?.kind, "edit");
  if (tab?.kind === "edit") assert.equal(tab.edit.value, "  - one");
  const nested = at("  - one", 7);
  const back = bodyKeyAction(key("Tab", { shiftKey: true }), nested, false);
  assert.equal(back?.kind, "edit");
  if (back?.kind === "edit") assert.equal(back.edit.value, "- one");
});

test("Tab off a list line is left to insert spaces, and Ctrl+Tab is not ours", () => {
  assert.equal(bodyKeyAction(key("Tab"), plain, false), null);
  assert.equal(
    bodyKeyAction(key("Tab", { ctrlKey: true }), at("- one", 5), false),
    null,
  );
});

test("Ctrl+S saves, Escape and Ctrl+Enter leave, the last two only from the editor", () => {
  const compose = { isComposing: true };
  assert.equal(panelKeyAction(key("s", { ctrlKey: true }), false), "save");
  assert.equal(panelKeyAction(key("s", { metaKey: true }), true), "save");
  assert.equal(panelKeyAction(key("Escape"), true), "escape");
  assert.equal(panelKeyAction(key("Escape"), false), null);
  assert.equal(panelKeyAction(key("Enter", { ctrlKey: true }), true), "done");
  assert.equal(panelKeyAction(key("Enter", { metaKey: true }), false), null);
  assert.equal(
    panelKeyAction(key("Enter", { ctrlKey: true, ...compose }), true),
    null,
  );
  assert.equal(panelKeyAction(key("Enter"), true), null);
  assert.equal(panelKeyAction(key("a"), true), null);
});
