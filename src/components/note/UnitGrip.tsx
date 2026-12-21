import {
  type PointerEvent as ReactPointerEvent,
  type RefObject,
  useEffect,
  useRef,
  useState,
} from "react";
import { useDragValue } from "../../hooks/useDragToFolder";
import type { DragStore } from "../../lib/ui/dragStore";
import { GripVerticalIcon } from "../ui/Icon";

interface UnitGripProps {
  /** The rendered note, which the grip is drawn in (it is positioned) */
  container: RefObject<HTMLElement | null>;
  drag: DragStore;
  /** The grip of `unit` was pressed: starts its drag */
  onGrab: (e: ReactPointerEvent, unit: HTMLElement) => void;
}

// What the pointer is over that can be dragged by this grip: the pieces of the text that carry data-sort-kind, except the checklist items
// (their own grip is in the item) and a list as a whole (its items are what is dragged; the gaps between them are not a handle)
const PIECE = "[data-sort-kind]";
const ownGrip = (el: HTMLElement) =>
  el.dataset.sortKind === "checkItem" ||
  el.tagName === "UL" ||
  el.tagName === "OL" ||
  el.tagName === "HR";

/**
 * The handle that drags a piece of a note's text (a block, a section, a list item): one grip in the left margin, at the piece the
 * mouse is over. It is not drawn on a touch screen, where the long-press menu has Move up and Move down.
 */
function UnitGrip({ container, drag, onGrab }: UnitGripProps) {
  const [shown, setShown] = useState<{ unit: HTMLElement; top: number } | null>(
    null,
  );
  const dragging = useDragValue(drag, (view) => view.source !== null);
  const hide = useRef<number | null>(null);

  useEffect(() => {
    const root = container.current;
    if (!root) return;
    const cancelHide = () => {
      if (hide.current !== null) clearTimeout(hide.current);
      hide.current = null;
    };
    const move = (e: PointerEvent) => {
      if (e.pointerType === "touch") return;
      cancelHide();
      const unit =
        e.target instanceof Element
          ? (e.target.closest(PIECE) as HTMLElement | null)
          : null;
      // The gaps between pieces keep the grip where it is
      if (!unit || !root.contains(unit)) return;
      if (ownGrip(unit)) return setShown(null);
      setShown((now) => {
        if (now?.unit === unit) return now;
        const top =
          unit.getBoundingClientRect().top - root.getBoundingClientRect().top;
        return { unit, top };
      });
    };
    // Leaving the text for the margin, where the grip is: a moment to get there
    const out = () => {
      cancelHide();
      hide.current = window.setTimeout(() => setShown(null), 250);
    };
    root.addEventListener("pointermove", move);
    root.addEventListener("pointerleave", out);
    return () => {
      cancelHide();
      root.removeEventListener("pointermove", move);
      root.removeEventListener("pointerleave", out);
    };
  }, [container]);

  if (!shown || dragging || !shown.unit.isConnected) return null;
  return (
    <span
      className="unit-grip"
      style={{ top: shown.top }}
      aria-hidden="true"
      onPointerEnter={() => {
        if (hide.current !== null) clearTimeout(hide.current);
        hide.current = null;
      }}
      onPointerDown={(e) => onGrab(e, shown.unit)}
    >
      <GripVerticalIcon size={14} />
    </span>
  );
}

export default UnitGrip;
