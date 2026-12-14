import type { ColorKey } from "../../lib/tasks/taskStore";

/** The small dot that colours a to-do list or a note; no colour is a quiet grey (`.color-dot`, _TaskLists.scss). */
export default function ColorDot({ color }: { color?: ColorKey | null }) {
  return (
    <span
      className="color-dot"
      data-color={color ?? undefined}
      aria-hidden="true"
    />
  );
}
