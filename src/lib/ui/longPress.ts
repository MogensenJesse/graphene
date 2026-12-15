// WKWebView (iOS) never fires `contextmenu` on a long press, which Android's WebView does and every menu of the app hangs on. So on iOS a
// finger that rests on one spot for LONG_PRESS_MS gets the same event from here, at that spot. The rows that can be dragged (useDragToFolder,
// useTaskDrag) pick the finger up a little earlier and block this event while they hold it, then send their own when it is let go: no
// double menu. Text fields keep the system's own press (the selection, Cut and Paste).

export const LONG_PRESS_MS = 500;
const SLOP_PX = 10; // a finger drifts a little; more than this is a scroll or a swipe

interface Point {
  x: number;
  y: number;
}

/** Whether a finger that started at `from` has left the spot, so it is no long press. */
export const movedTooFar = (from: Point, to: Point, slop = SLOP_PX): boolean =>
  Math.hypot(to.x - from.x, to.y - from.y) > slop;

const OWN_PRESS = "input, textarea, select, [contenteditable]";

/** Starts the long-press events for the page; gives the function that stops them. */
export function watchLongPress(doc: Document = document): () => void {
  let timer: number | undefined;
  let start: Point & { target: Element } = { x: 0, y: 0, target: doc.body };
  // The menu opened: the lift of the finger must not also click what is under it
  let opened = false;

  const cancel = () => {
    window.clearTimeout(timer);
    timer = undefined;
  };
  const onStart = (e: TouchEvent) => {
    cancel();
    opened = false;
    const touch = e.touches[0];
    const target = e.target;
    if (e.touches.length !== 1 || !touch || !(target instanceof Element))
      return;
    if (target.closest(OWN_PRESS)) return;
    start = { x: touch.clientX, y: touch.clientY, target };
    timer = window.setTimeout(() => {
      timer = undefined;
      const press = new MouseEvent("contextmenu", {
        bubbles: true,
        cancelable: true,
        button: 2,
        clientX: start.x,
        clientY: start.y,
        view: window,
      });
      // A surface that opened a menu says so by taking the event
      start.target.dispatchEvent(press);
      opened = press.defaultPrevented;
    }, LONG_PRESS_MS);
  };
  const onMove = (e: TouchEvent) => {
    const touch = e.touches[0];
    if (
      timer !== undefined &&
      touch &&
      movedTooFar(start, { x: touch.clientX, y: touch.clientY })
    )
      cancel();
  };
  const onEnd = (e: TouchEvent) => {
    cancel();
    if (opened && e.cancelable) e.preventDefault(); // no click follows a cancelled touchend
    opened = false;
  };

  doc.addEventListener("touchstart", onStart, { passive: true });
  doc.addEventListener("touchmove", onMove, { passive: true });
  doc.addEventListener("touchend", onEnd, { passive: false });
  doc.addEventListener("touchcancel", onEnd, { passive: true });
  return () => {
    cancel();
    doc.removeEventListener("touchstart", onStart);
    doc.removeEventListener("touchmove", onMove);
    doc.removeEventListener("touchend", onEnd);
    doc.removeEventListener("touchcancel", onEnd);
  };
}
