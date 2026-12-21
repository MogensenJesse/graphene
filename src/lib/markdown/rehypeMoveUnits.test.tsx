import { renderToStaticMarkup } from "react-dom/server";
import ReactMarkdown from "react-markdown";
import remarkGfm from "remark-gfm";
import { expect, test } from "vitest";
import { moveUnit, type Unit, type UnitKind } from "./moveUnit";
import rehypeMoveUnits from "./rehypeMoveUnits";
import rehypeSections from "./rehypeSections";

const html = (markdown: string) =>
  renderToStaticMarkup(
    <ReactMarkdown
      remarkPlugins={[remarkGfm]}
      rehypePlugins={[rehypeSections, rehypeMoveUnits]}
    >
      {markdown}
    </ReactMarkdown>,
  );

// The marked pieces of a text, in the order they are drawn: [kind, id, parent, end, gap after, gap before]
const pieces = (markdown: string) =>
  [...html(markdown).matchAll(/<[a-z0-9]+ [^>]*data-sort-kind="[^>]*>/g)].map(
    (m) => {
      const attr = (name: string) =>
        new RegExp(`data-sort-${name}="([^"]*)"`).exec(m[0])?.[1];
      return [
        attr("kind"),
        attr("id"),
        attr("parent"),
        attr("end"),
        attr("gap-after"),
        attr("gap-before"),
      ];
    },
  );

test("the blocks of a note, with the blank lines between them", () => {
  expect(pieces("one\n\ntwo\nthree\n\n---")).toEqual([
    ["block", "b0", "", "3", "1", undefined],
    ["block", "b5", "", "14", "1", "1"],
    ["block", "b16", "", "19", undefined, "1"],
  ]);
});

test("a section is a piece with its heading and what is under it; blocks inside it are pieces too", () => {
  const text = "# A\n\nintro\n\n## B\n\nbody\n\n# C\n\nlast";
  expect(pieces(text)).toEqual([
    ["section", "s0", "", "22", "1", undefined],
    ["block", "b5", "1:A:0", "10", "1", undefined],
    ["section", "s12", "1:A:0", "22", undefined, "1"],
    ["block", "b18", "2:B:0", "22", undefined, undefined],
    ["section", "s24", "", "33", undefined, "1"],
    ["block", "b29", "1:C:0", "33", undefined, undefined],
  ]);
});

test("a heading with nothing under it is a section of its own", () => {
  expect(pieces("# A\n# B\n\ntext")).toEqual([
    ["section", "s0", "", "3", "0", undefined],
    ["section", "s4", "", "13", undefined, "0"],
    ["block", "b9", "1:B:0", "13", undefined, undefined],
  ]);
});

test("the items of a list are pieces, with the list they are in; checklist items are not", () => {
  expect(pieces("- a\n  - a1\n  - a2\n- b\n\n1. x\n2. y")).toEqual([
    ["block", "b0", "", "21", "1", undefined],
    ["listItem", "i0", "l0", "17", "0", undefined],
    ["listItem", "i6", "l6", "10", "0", undefined],
    ["listItem", "i13", "l6", "17", undefined, "0"],
    ["listItem", "i18", "l0", "21", undefined, "0"],
    ["block", "b23", "", "32", undefined, "1"],
    ["listItem", "i23", "l23", "27", "0", undefined],
    ["listItem", "i28", "l23", "32", undefined, "0"],
  ]);
  expect(pieces("- [ ] a\n- [ ] b").map((p) => p[0])).toEqual(["block"]);
});

test("a list in a quote is left alone", () => {
  expect(pieces("> - a\n> - b").map((p) => p[0])).toEqual(["block"]);
});

test("what a piece says about itself is what moveUnit needs", () => {
  const text = "# A\n\none\n\ntwo\n\n# B\n\nx\n";
  const unit = (id: string, kind: UnitKind): Unit => {
    const p = pieces(text).find((q) => q[1] === id);
    if (!p) throw new Error(id);
    return {
      kind,
      start: Number(id.slice(1)),
      end: Number(p[3]),
      gapAfter: p[4] === undefined ? undefined : Number(p[4]),
      gapBefore: p[5] === undefined ? undefined : Number(p[5]),
    };
  };
  // the two sections trade places, the blocks of the first stay with it
  expect(
    moveUnit(text, unit("s15", "section"), unit("s0", "section"), false),
  ).toBe("# B\n\nx\n\n# A\n\none\n\ntwo\n");
  // a paragraph moves to the end of its section
  expect(moveUnit(text, unit("b5", "block"), unit("b10", "block"), true)).toBe(
    "# A\n\ntwo\n\none\n\n# B\n\nx\n",
  );
});
