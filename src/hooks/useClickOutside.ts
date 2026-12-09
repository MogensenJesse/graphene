import { type RefObject, useEffect } from "react";

type Ref = RefObject<Element | null>;

/**
 * Calls `onOutside` when a mousedown event occurs outside the element(s) referenced by `refs` (one, or several that count as one
 * place: a chip and the list it opens). The listener is only attached when `active` is true.
 */
export function useClickOutside(
  refs: Ref | readonly Ref[],
  active: boolean,
  onOutside: () => void,
): void {
  useEffect(() => {
    if (!active) return;
    const handleMouseDown = (e: MouseEvent) => {
      const inside = (Array.isArray(refs) ? refs : [refs])
        .map((r) => r.current)
        .filter((el) => el !== null);
      if (
        inside.length > 0 &&
        !inside.some((el) => el.contains(e.target as Node))
      )
        onOutside();
    };
    document.addEventListener("mousedown", handleMouseDown);
    return () => document.removeEventListener("mousedown", handleMouseDown);
  }, [refs, active, onOutside]);
}
