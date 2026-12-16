import {
  type ComponentProps,
  createContext,
  type PointerEvent,
  useContext,
} from "react";
import type { Components, ExtraProps } from "react-markdown";
import { MARKDOWN_COMPONENTS } from "../../lib/markdown/markdown";
import Checkbox from "../ui/Checkbox";
import { GripVerticalIcon } from "../ui/Icon";
import { FoldHeading, FoldSection } from "./MarkdownFolds";
import VaultImage from "./VaultImage";

/** What the checkboxes of a rendered note can do. */
export interface TaskActions {
  toggle: (offset: number) => void;
  /** Where the checklist that holds the item at `offset` starts: an item prefers a place among those of its own checklist. Null when it is no item. */
  runOf: (offset: number) => number | null;
  /** A pointer went down on the grip of the item at `offset` (`run`: where its checklist starts): starts that item's drag. */
  drag?: (
    e: PointerEvent,
    item: { offset: number; run: number; label: string },
  ) => void;
}

export const TaskActionsContext = createContext<TaskActions | null>(null);

// The task whose <li> we are inside: where it starts in the note's text (react-markdown's own position) and its
// words, which name the checkbox
const TaskOffsetContext = createContext<{
  offset: number;
  text: string;
} | null>(null);

interface HastNode {
  type: string;
  value?: string;
  tagName?: string;
  children?: HastNode[];
}

// The words of a list item, without the lists nested under it
const wordsOf = (node: HastNode): string =>
  node.type === "text"
    ? (node.value ?? "")
    : node.tagName === "ul" || node.tagName === "ol"
      ? ""
      : (node.children ?? []).map(wordsOf).join("");

function TaskItem({
  node,
  className,
  children,
  ...rest
}: ComponentProps<"li"> & ExtraProps) {
  const actions = useContext(TaskActionsContext);
  const offset = node?.position?.start.offset;
  if (!node || offset === undefined || !className?.includes("task-list-item")) {
    return (
      <li className={className} {...rest}>
        {children}
      </li>
    );
  }
  const text = wordsOf(node).replace(/\s+/g, " ").trim();
  // The item can be dragged next to the other items of the note, those of its own checklist first (the drop rows are found by these
  // data attributes: useDragToFolder)
  const run = actions?.drag ? actions.runOf(offset) : null;
  const sortable =
    run === null
      ? {}
      : {
          "data-sort-kind": "checkItem",
          "data-sort-id": offset,
          "data-sort-parent": run,
        };
  return (
    <li className={className} data-offset={offset} {...sortable} {...rest}>
      {run !== null && (
        <span
          className="task-grip"
          aria-hidden="true"
          onPointerDown={(e) =>
            actions?.drag?.(e, { offset, run, label: text || "Item" })
          }
        >
          <GripVerticalIcon size={14} />
        </span>
      )}
      <TaskOffsetContext.Provider value={{ offset, text }}>
        {children}
      </TaskOffsetContext.Provider>
    </li>
  );
}

function TaskInput({
  node: _node,
  type,
  checked,
  disabled: _disabled,
  ...rest
}: ComponentProps<"input"> & ExtraProps) {
  const actions = useContext(TaskActionsContext);
  const task = useContext(TaskOffsetContext);
  if (type !== "checkbox")
    return <input type={type} checked={checked} disabled {...rest} />;
  if (!actions || task === null) {
    return <Checkbox checked={checked} disabled {...rest} />;
  }
  return (
    <Checkbox
      checked={!!checked}
      aria-label={task.text || "Done"}
      onChange={() => actions.toggle(task.offset)}
    />
  );
}

/** The note view's markdown components: the shared ones, plus working checkboxes and vault images. */
export const NOTE_COMPONENTS: Components = {
  ...MARKDOWN_COMPONENTS,
  li: TaskItem,
  input: TaskInput,
  img: VaultImage,
  // The headings that have something under them fold (rehypeSections wraps them; see MarkdownFolds)
  section: FoldSection,
  h1: FoldHeading,
  h2: FoldHeading,
  h3: FoldHeading,
  h4: FoldHeading,
  h5: FoldHeading,
  h6: FoldHeading,
};
