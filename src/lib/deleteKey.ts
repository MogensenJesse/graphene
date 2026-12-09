import { isTextField } from "./textMenu";

/** A Delete press the page may act on: not a held key, not typed in a text field, and no dialog or open menu owns the keyboard. */
export const isPlainDelete = (e: KeyboardEvent): boolean =>
  e.key === "Delete" &&
  !e.repeat &&
  !isTextField(e.target) &&
  !document.querySelector('[aria-modal="true"], [role="menu"]');
