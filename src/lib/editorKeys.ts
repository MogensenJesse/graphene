// What a key does in the note editor, decided apart from the screen: from the key, the text field and whether the caret is in a code
// block. NoteEditor carries the result out (the edit, the picker, the format), so each rule is a line here that can be tested.
import {
  continueList,
  shiftListIndent,
  type TextEdit,
} from "./markdown/markdownFormat";

/** The parts of a key event the editor looks at (a DOM KeyboardEvent has them all; a React one has `isComposing` on its native event). */
export interface KeyInfo {
  key: string;
  ctrlKey: boolean;
  metaKey: boolean;
  shiftKey: boolean;
  altKey: boolean;
  isComposing: boolean;
}

/** The text field's value and selection. */
export interface FieldInfo {
  value: string;
  selectionStart: number;
  selectionEnd: number;
}

/** What a key typed in the text does beyond typing. */
export type BodyKeyAction =
  | { kind: "redo" }
  /** Pick the language of the code block the caret is in */
  | { kind: "picker" }
  | { kind: "format"; type: "bold" | "italic" }
  /** A change to the text in one step (Ctrl+Z undoes it): a new list item, or a list line moved in or out */
  | { kind: "edit"; edit: TextEdit };

/**
 * The special meaning of a key in the text, or null for an ordinary key (a Tab then inserts spaces: NoteEditor's insertTabOnTab).
 * `inBlock`: the caret is inside a fenced code block, where the toolbar is off and so are its shortcuts, and Enter is a plain Enter.
 */
export function bodyKeyAction(
  key: KeyInfo,
  field: FieldInfo,
  inBlock: boolean,
): BodyKeyAction | null {
  const mod = key.ctrlKey || key.metaKey;
  // Ctrl+Z and Ctrl+Y are native; Ctrl+Shift+Z is spelled out in case the webview does not map it
  if (mod && key.shiftKey && !key.altKey && key.key.toLowerCase() === "z")
    return { kind: "redo" };
  if (mod && !key.shiftKey && !key.altKey) {
    if (key.key === "l" && inBlock) return { kind: "picker" };
    if (key.key === "b" && !inBlock) return { kind: "format", type: "bold" };
    if (key.key === "i" && !inBlock) return { kind: "format", type: "italic" };
  }
  // Enter on a list line (bullet, number or task) starts the next item (not while composing text, with a modifier, or in a code block)
  if (
    key.key === "Enter" &&
    !(key.ctrlKey || key.metaKey || key.shiftKey || key.altKey) &&
    !key.isComposing &&
    !inBlock
  ) {
    const edit = continueList(
      field.value,
      field.selectionStart,
      field.selectionEnd,
    );
    if (edit) return { kind: "edit", edit };
  }
  // Tab / Shift+Tab on a list line moves the whole line in or out: a sub-item. With several lines selected every line moves
  // (in a code block by 2 spaces; there a caret or one line keeps the plain Tab)
  if (key.key === "Tab" && !(key.ctrlKey || key.metaKey || key.altKey)) {
    const edit = shiftListIndent(
      field.value,
      field.selectionStart,
      field.selectionEnd,
      key.shiftKey,
      inBlock,
    );
    if (edit) return { kind: "edit", edit };
  }
  return null;
}

/** What a key does anywhere in the editor (it is heard on the document): save, leave with Escape, or leave with Ctrl+Enter. */
export type PanelKeyAction = "save" | "escape" | "done";

/** `inEditor`: the focus is in the editor or nowhere (the sidebar's own inputs handle their own Escape). */
export function panelKeyAction(
  key: Pick<KeyInfo, "key" | "ctrlKey" | "metaKey" | "isComposing">,
  inEditor: boolean,
): PanelKeyAction | null {
  const mod = key.ctrlKey || key.metaKey;
  if (mod && key.key === "s") return "save";
  if (key.key === "Escape" && inEditor) return "escape";
  if (mod && key.key === "Enter" && !key.isComposing && inEditor) return "done";
  return null;
}
