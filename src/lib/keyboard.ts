// src/lib/keyboard.ts
// Whether the soft keyboard is up, as `data-keyboard` on <html>. The Android shell shrinks the window by the keyboard's height
// (MainActivity pads the content by the IME inset), and Back hides the keyboard but leaves the field focused: `:focus` cannot say
// whether the keyboard is up, the height of the window can.

const MIN_KEYBOARD_PX = 100; // a keyboard is taller; a taller window than this is not one

/** Whether a window `height` tall has the keyboard over its bottom, given the tallest it has been in this orientation. */
export const keyboardUp = (height: number, tallest: number): boolean =>
  height < tallest - MIN_KEYBOARD_PX;

/** Keeps `data-keyboard` on `root` up to date as the window is resized. Gives the function that stops it. */
export function watchKeyboard(root = document.documentElement): () => void {
  let tallest = window.innerHeight;
  let width = window.innerWidth;
  const update = () => {
    if (window.innerWidth !== width) {
      // Turned over: the heights of the other orientation say nothing
      width = window.innerWidth;
      tallest = window.innerHeight;
    }
    tallest = Math.max(tallest, window.innerHeight);
    root.toggleAttribute(
      "data-keyboard",
      keyboardUp(window.innerHeight, tallest),
    );
  };
  window.addEventListener("resize", update);
  return () => window.removeEventListener("resize", update);
}
