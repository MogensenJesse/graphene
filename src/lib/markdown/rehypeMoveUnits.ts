// Marks the pieces of a rendered note that the reading view can drag (lib/markdown/moveUnit): a block (anything at the top of the
// note or of a section: a paragraph, a code block, a table, a quote, a list), a section (a heading and what is under it) and an item
// of a list (not a checklist item: those have their own drag). A piece carries data-sort-kind ("block", "section", "listItem"),
// data-sort-id (its kind's letter and where it starts: "b12"), data-sort-parent (what it is among: a section lands only among the
// sections of its own parent, an item first among the items of its own list), data-sort-end (where it ends) and the blank lines to
// its next sibling and its previous one (data-sort-gap-after, -before). It runs after rehypeSections, which makes the sections.
import type { Element, ElementContent, Root } from "hast";

interface Span {
  start: number;
  end: number;
  startLine: number;
  endLine: number;
}

const HEADING = /^h[1-6]$/;
const isSection = (el: Element) =>
  el.tagName === "section" &&
  ((el.properties.className as string[] | undefined) ?? []).includes(
    "md-section",
  );

const elements = (nodes: ElementContent[]): Element[] =>
  nodes.filter((n): n is Element => n.type === "element");

/** Where an element is in the text: its own position, or for a section the heading's start and the end of what is under it */
function spanOf(el: Element): Span | null {
  if (isSection(el)) {
    const [head, body] = elements(el.children);
    const first = head && spanOf(head);
    const inside = elements(body?.children ?? []);
    const last = inside[inside.length - 1];
    const end = (last && spanOf(last)) ?? first;
    return first && end
      ? {
          start: first.start,
          end: end.end,
          startLine: first.startLine,
          endLine: end.endLine,
        }
      : null;
  }
  const p = el.position;
  if (p?.start.offset === undefined || p.end.offset === undefined) return null;
  return {
    start: p.start.offset,
    end: p.end.offset,
    startLine: p.start.line,
    endLine: p.end.line,
  };
}

/** Marks `els` (siblings, in the text's order) with the kind `kind` names for each (null: not a piece), among `parent` */
function mark(
  els: Element[],
  kind: (el: Element) => string | null,
  idOf: (kind: string) => string,
  parent: string,
): void {
  const spans = els.map(spanOf);
  els.forEach((el, i) => {
    const span = spans[i];
    const k = kind(el);
    if (!span || !k) return;
    const prev = spans[i - 1];
    const next = spans[i + 1];
    const props: Record<string, string> = {
      dataSortKind: k,
      dataSortId: `${idOf(k)}${span.start}`,
      dataSortParent: parent,
      dataSortEnd: String(span.end),
    };
    if (next)
      props.dataSortGapAfter = String(
        Math.max(0, next.startLine - span.endLine - 1),
      );
    if (prev)
      props.dataSortGapBefore = String(
        Math.max(0, span.startLine - prev.endLine - 1),
      );
    el.properties = { ...el.properties, ...props };
  });
}

/** The items of the list `list` (and of the lists in them), but not its checklist items */
function markItems(list: Element): void {
  const own = spanOf(list);
  if (!own) return;
  const items = elements(list.children).filter((el) => el.tagName === "li");
  mark(
    items,
    (li) =>
      ((li.properties.className as string[] | undefined) ?? []).includes(
        "task-list-item",
      )
        ? null
        : "listItem",
    () => "i",
    `l${own.start}`,
  );
  for (const li of items)
    for (const inner of elements(li.children))
      if (inner.tagName === "ul" || inner.tagName === "ol") markItems(inner);
}

function markContext(nodes: ElementContent[], parent: string): void {
  const els = elements(nodes);
  mark(
    els,
    (el) => (isSection(el) || HEADING.test(el.tagName) ? "section" : "block"),
    (k) => (k === "section" ? "s" : "b"),
    parent,
  );
  for (const el of els) {
    if (isSection(el)) {
      // The heading inside a section is not a piece of its own: the section is
      const [, body] = elements(el.children);
      markContext(
        body?.children ?? [],
        String(el.properties.dataFold ?? parent),
      );
    } else if (el.tagName === "ul" || el.tagName === "ol") markItems(el);
  }
}

export default function rehypeMoveUnits() {
  return (tree: Root) => markContext(tree.children as ElementContent[], "");
}

/** The data-* attributes the plugins put on a node (`dataSortKind` → "data-sort-kind"), for a component that draws its own element */
export function dataProps(
  node: { properties?: Record<string, unknown> } | undefined,
): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [k, v] of Object.entries(node?.properties ?? {}))
    if (/^data[A-Z]/.test(k) && v !== undefined && v !== null)
      out[k.replace(/[A-Z]/g, (m) => `-${m.toLowerCase()}`)] = String(v);
  return out;
}
