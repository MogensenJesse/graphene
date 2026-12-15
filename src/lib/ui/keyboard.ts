// Whether the soft keyboard is up, as `data-keyboard` on <html>. The Android shell shrinks the window by the keyboard's height
// (MainActivity pads the content by the IME inset), and Back hides the keyboard but leaves the field focused: `:focus` cannot say
// whether the keyboard is up, the height of the window can.

const MIN_KEYBOARD_PX = 100; // a keyboard is taller; a taller window than this is not one

/** Whether a window `height` tall has the keyboard over its bottom, given the tallest it has been in this orientation. */
export const keyboardUp = (height: number, tallest: number): boolean =>
  height < tallest - MIN_KEYBOARD_PX;

/**
 * iOS: the keyboard goes over the window and shrinks nothing but the visual viewport. `--visual-height` is that viewport's height (the
 * app is as tall as it, see _app), and `data-keyboard` is set the same way as on Android. The page the system scrolled to bring the
 * field into view is put back, since the app scrolls inside its own panels. Gives the function that stops it.
 */
export function watchVisualViewport(
  root = document.documentElement,
): () => void {
  const view = window.visualViewport;
  if (!view) return () => {};
  const update = () => {
    root.style.setProperty("--visual-height", `${view.height}px`);
    root.toggleAttribute(
      "data-keyboard",
      keyboardUp(view.height, window.innerHeight),
    );
    if (view.offsetTop > 0) window.scrollTo(0, 0);
  };
  update();
  view.addEventListener("resize", update);
  view.addEventListener("scroll", update);
  return () => {
    view.removeEventListener("resize", update);
    view.removeEventListener("scroll", update);
  };
}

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
