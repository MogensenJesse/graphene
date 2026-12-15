import { IS_MAC } from "./platform";
import { isTextField } from "./textMenu";

/**
 * The key that deletes: Delete, and on a Mac Command+Backspace too (Finder's "Move to Trash", and the only Delete a laptop's keyboard
 * has without Fn). A plain Backspace is not one: it is pressed out of habit and must never trash a note.
 */
export const isDeleteKey = (
  key: string,
  metaKey: boolean,
  mac: boolean,
): boolean => key === "Delete" || (mac && metaKey && key === "Backspace");

/** A Delete press the page may act on: not a held key, not typed in a text field, and no dialog or open menu owns the keyboard. */
export const isPlainDelete = (e: KeyboardEvent): boolean =>
  isDeleteKey(e.key, e.metaKey, IS_MAC) &&
  !e.repeat &&
  !isTextField(e.target) &&
  !document.querySelector('[aria-modal="true"], [role="menu"]');
