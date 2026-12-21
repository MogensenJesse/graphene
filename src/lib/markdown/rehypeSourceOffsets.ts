// Marks each block of a rendered note with where it stands in the note's text: data-at="start:end" (offsets in the text the renderer was
// given). The reading view's scroll position can then be told in text (lib/ui/readingPosition), and the editor opens at the same words.
// Code blocks and tables are drawn by components of their own (lib/markdown/markdown), which pass the attributes on (rehypeMoveUnits `dataProps`).
import type { Element, Root } from "hast";

const BLOCKS = new Set([
  "p",
  "li",
  "blockquote",
  "hr",
  "pre",
  "table",
  "h1",
  "h2",
  "h3",
  "h4",
  "h5",
  "h6",
]);

/** The value of data-at for a node with a position, for the plugin and for the components that mark their own element. */
export const sourceSpan = (
  position: Element["position"] | undefined,
): string | undefined =>
  position?.start.offset === undefined || position.end.offset === undefined
    ? undefined
    : `${position.start.offset}:${position.end.offset}`;

function mark(parent: Root | Element): void {
  for (const node of parent.children) {
    if (node.type !== "element") continue;
    const span = BLOCKS.has(node.tagName)
      ? sourceSpan(node.position)
      : undefined;
    if (span) node.properties = { ...node.properties, dataAt: span };
    mark(node);
  }
}

export default function rehypeSourceOffsets() {
  return mark;
}
