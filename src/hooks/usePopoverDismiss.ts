import { useEffect } from "react";

/**
 * Closes a popover (`selector` finds it from an event target) on a press outside it, a scroll outside it, or the window losing the
 * focus. A press on `trigger`, the button that opened it, is its own toggle and not a press outside. Escape is useEscape's.
 */
export function usePopoverDismiss(
  selector: string,
  trigger: Element | null | undefined,
  onClose: () => void,
): void {
  useEffect(() => {
    const inside = (target: EventTarget | null) =>
      target instanceof Element && target.closest(selector) !== null;
    const onPointerDown = (e: PointerEvent) => {
      if (!inside(e.target) && !trigger?.contains(e.target as Node)) onClose();
    };
    const onScroll = (e: Event) => {
      if (!inside(e.target)) onClose();
    };
    document.addEventListener("pointerdown", onPointerDown, true);
    document.addEventListener("scroll", onScroll, true);
    window.addEventListener("blur", onClose);
    return () => {
      document.removeEventListener("pointerdown", onPointerDown, true);
      document.removeEventListener("scroll", onScroll, true);
      window.removeEventListener("blur", onClose);
    };
  }, [selector, trigger, onClose]);
}
