import {
  type PointerEvent as ReactPointerEvent,
  type RefObject,
  useEffect,
  useRef,
  useState,
} from "react";
import { useDragValue } from "../../hooks/useDragToFolder";
import { useLatest } from "../../hooks/useLatest";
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
  el.dataset.sortKind === "checkItem" || el.tagName === "HR";
const isList = (el: HTMLElement) => el.tagName === "UL" || el.tagName === "OL";
// How far left of the text the pointer still counts as beside a piece: the grip and a heading's fold arrow are in it
const MARGIN = 36;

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
  const unitNow = useLatest(shown?.unit ?? null);

  useEffect(() => {
    const root = container.current;
    if (!root) return;
    const cancelHide = () => {
      if (hide.current !== null) clearTimeout(hide.current);
      hide.current = null;
    };
    // Leaving the text: a moment to come back
    const hideSoon = () => {
      hide.current ??= window.setTimeout(() => {
        hide.current = null;
        setShown(null);
      }, 250);
    };
    // The margin beside the shown piece: its grip is at its first line, so the way there from further down leads past the rest of it
    const beside = (e: PointerEvent) => {
      const at = unitNow.current?.getBoundingClientRect();
      const left = root.getBoundingClientRect().left;
      return (
        at !== undefined &&
        e.clientX <= left &&
        e.clientX >= left - MARGIN &&
        e.clientY >= at.top - 4 &&
        e.clientY <= at.bottom + 4
      );
    };
    const move = (e: PointerEvent) => {
      if (e.pointerType === "touch") return;
      const over = e.target instanceof Element ? e.target : null;
      if (!over || !root.contains(over)) {
        if (beside(e)) cancelHide();
        else if (unitNow.current) hideSoon();
        return;
      }
      cancelHide();
      const unit = over.closest(PIECE) as HTMLElement | null;
      // The gaps between pieces keep the grip where it is, and so does the indent of a list, which is on the way from an item to its grip
      if (!unit || !root.contains(unit) || isList(unit)) return;
      if (ownGrip(unit)) return setShown(null);
      setShown((now) => {
        if (now?.unit === unit) return now;
        const top =
          unit.getBoundingClientRect().top - root.getBoundingClientRect().top;
        return { unit, top };
      });
    };
    const page = document.documentElement;
    page.addEventListener("pointermove", move);
    page.addEventListener("pointerleave", hideSoon);
    return () => {
      cancelHide();
      page.removeEventListener("pointermove", move);
      page.removeEventListener("pointerleave", hideSoon);
    };
  }, [container, unitNow]);

  if (!shown || dragging || !shown.unit.isConnected) return null;
  return (
    <span
      className="unit-grip"
      style={{ top: shown.top }}
      aria-hidden="true"
      onPointerDown={(e) => onGrab(e, shown.unit)}
    >
      <GripVerticalIcon size={14} />
    </span>
  );
}

export default UnitGrip;
