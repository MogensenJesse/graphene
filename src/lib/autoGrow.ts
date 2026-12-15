// A textarea as tall as its text. `field-sizing: content` does that in the style sheet, but WebKit has it only from Safari 26.2 (macOS 26.2,
// iOS 26.2): before that a Mac or iPhone shows the rows it was given and a long title scrolls inside a one-line box. There the same is done
// by hand. ponytail: it follows typing and focus, not the pane being resized while the box is open; the next keystroke fits it again.
export const NEEDS_AUTOGROW =
  typeof CSS !== "undefined" &&
  typeof CSS.supports === "function" &&
  !CSS.supports("field-sizing", "content");

/** Sets the height of `el` to its text (border included, the box is border-box). */
export function fitText(el: HTMLTextAreaElement): void {
  el.style.height = "auto";
  el.style.height = `${el.scrollHeight + el.offsetHeight - el.clientHeight}px`;
}

/**
 * A ref for a textarea that has to grow with its text; where the style sheet does it, it does nothing. A module-level function on
 * purpose: a new function on each render would make React call it again, and the listeners would pile up.
 */
export function autoGrow(el: HTMLTextAreaElement | null): void {
  if (!el || !NEEDS_AUTOGROW) return;
  fitText(el);
  el.addEventListener("input", () => fitText(el));
  el.addEventListener("focus", () => fitText(el));
}
