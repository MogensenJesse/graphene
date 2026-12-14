// Wraps each heading of a note, and what is under it up to the next heading of the same or a higher level, in a <section>, so the
// reading view can fold it (components/note/MarkdownFolds). Only the top level of the note is looked at: a heading in a quote or a
// list is left alone, and so is a heading with nothing under it. The heading gets `data-fold-key` and the section `data-fold`, both
// "2:Done:0": the level, the words, and which heading of that name and level it is, counting from the top. The nodes keep their
// positions, so a task's offset is what it was.
import type { Element, ElementContent, Root } from "hast";

const RANK: Record<string, number> = {
  h1: 1,
  h2: 2,
  h3: 3,
  h4: 4,
  h5: 5,
  h6: 6,
};

const rankOf = (node: ElementContent): number =>
  node.type === "element" ? (RANK[node.tagName] ?? 0) : 0;

const textOf = (node: ElementContent): string =>
  node.type === "text"
    ? node.value
    : node.type === "element"
      ? node.children.map(textOf).join("")
      : "";

const blank = (node: ElementContent) =>
  node.type === "text" && node.value.trim() === "";

function wrap(
  nodes: ElementContent[],
  seen: Map<string, number>,
): ElementContent[] {
  const out: ElementContent[] = [];
  let i = 0;
  while (i < nodes.length) {
    const head = nodes[i];
    const rank = rankOf(head);
    if (rank === 0 || head.type !== "element") {
      out.push(head);
      i++;
      continue;
    }
    let j = i + 1;
    while (
      j < nodes.length &&
      !(rankOf(nodes[j]) > 0 && rankOf(nodes[j]) <= rank)
    )
      j++;
    const under = nodes.slice(i + 1, j);
    // Counted before the check below, so the number of a heading does not depend on whether the ones before it have anything under them
    const base = `${rank}:${textOf(head).replace(/\s+/g, " ").trim()}`;
    const n = seen.get(base) ?? 0;
    seen.set(base, n + 1);
    if (under.every(blank)) {
      out.push(head, ...under);
    } else {
      const key = `${base}:${n}`;
      head.properties = { ...head.properties, dataFoldKey: key };
      const body: Element = {
        type: "element",
        tagName: "div",
        properties: { className: ["md-section__body"] },
        children: wrap(under, seen),
      };
      out.push({
        type: "element",
        tagName: "section",
        properties: { className: ["md-section"], dataFold: key },
        children: [head, body],
      });
    }
    i = j;
  }
  return out;
}

export default function rehypeSections() {
  return (tree: Root) => {
    tree.children = wrap(
      tree.children as ElementContent[],
      new Map(),
    ) as Root["children"];
  };
}
