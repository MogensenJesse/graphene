import { expect, test } from "vitest";
import { moveUnit, neighbourUnit, type Unit, type UnitKind } from "./moveUnit";

// The piece of `text` that is `needle`, with its blank lines to its neighbours as the renderer reports them
const piece = (
  text: string,
  needle: string,
  kind: UnitKind,
  gapBefore?: number,
  gapAfter?: number,
): Unit => {
  const start = text.indexOf(needle);
  return { kind, start, end: start + needle.length, gapBefore, gapAfter };
};

test("a block moves with its blank line, among the blocks around it", () => {
  const t = "A\n\nB\n\nC\n";
  const a = piece(t, "A", "block", undefined, 1);
  const b = piece(t, "B", "block", 1, 1);
  const c = piece(t, "C", "block", 1, undefined);
  expect(moveUnit(t, a, b, true)).toBe("B\n\nA\n\nC\n");
  expect(moveUnit(t, c, a, false)).toBe("C\n\nA\n\nB\n");
  expect(moveUnit(t, b, c, true)).toBe("A\n\nC\n\nB\n");
  expect(moveUnit(t, a, c, true)).toBe("B\n\nC\n\nA\n");
  // where it already is: onto itself, right before the next one, right after the one before
  expect(moveUnit(t, b, b, true)).toBeNull();
  expect(moveUnit(t, a, b, false)).toBeNull();
  expect(moveUnit(t, b, a, true)).toBeNull();
});

test("the last line may have no ending, and Windows line breaks stay", () => {
  const t = "A\n\nB";
  expect(
    moveUnit(
      t,
      piece(t, "B", "block", 1),
      piece(t, "A", "block", undefined, 1),
      false,
    ),
  ).toBe("B\n\nA");
  const w = "A\r\n\r\nB\r\n";
  expect(
    moveUnit(
      w,
      piece(w, "A", "block", undefined, 1),
      piece(w, "B", "block", 1),
      true,
    ),
  ).toBe("B\r\n\r\nA\r\n");
});

test("a section moves with what is under it", () => {
  const t = "## A\n- a\n\n## B\n- b\n\n## C\n- c\n";
  const a = piece(t, "## A\n- a", "section", undefined, 1);
  const b = piece(t, "## B\n- b", "section", 1, 1);
  const c = piece(t, "## C\n- c", "section", 1);
  expect(moveUnit(t, c, a, false)).toBe(
    "## C\n- c\n\n## A\n- a\n\n## B\n- b\n",
  );
  expect(moveUnit(t, a, c, true)).toBe("## B\n- b\n\n## C\n- c\n\n## A\n- a\n");
  expect(moveUnit(t, b, a, false)).toBe(
    "## B\n- b\n\n## A\n- a\n\n## C\n- c\n",
  );
  // sections with no blank line between them keep it so
  const tight = "## A\nx\n## B\ny";
  expect(
    moveUnit(
      tight,
      piece(tight, "## B\ny", "section", 0),
      piece(tight, "## A\nx", "section", undefined, 0),
      false,
    ),
  ).toBe("## B\ny\n## A\nx");
});

test("an item moves among the items of its list, tight or loose", () => {
  const t = "- a\n- b\n- c\n";
  const a = piece(t, "- a", "listItem", undefined, 0);
  const b = piece(t, "- b", "listItem", 0, 0);
  const c = piece(t, "- c", "listItem", 0);
  expect(moveUnit(t, a, c, true)).toBe("- b\n- c\n- a\n");
  expect(moveUnit(t, c, a, false)).toBe("- c\n- a\n- b\n");
  expect(moveUnit(t, a, b, false)).toBeNull();
  const loose = "- a\n\n- b\n\n- c";
  expect(
    moveUnit(
      loose,
      piece(loose, "- c", "listItem", 1),
      piece(loose, "- a", "listItem", undefined, 1),
      false,
    ),
  ).toBe("- c\n\n- a\n\n- b");
});

test("the text around a list stays, and the list stays one list", () => {
  const t = "intro\n\n- a\n- b\n\nafter";
  const a = piece(t, "- a", "listItem", undefined, 0);
  const b = piece(t, "- b", "listItem", 0);
  expect(moveUnit(t, b, a, false)).toBe("intro\n\n- b\n- a\n\nafter");
  expect(moveUnit(t, a, b, true)).toBe("intro\n\n- b\n- a\n\nafter");
});

test("an item takes its sub-items along and the indent of the one it lands next to", () => {
  const t = "- a\n  - a1\n  - a2\n- b";
  const a = piece(t, "- a\n  - a1\n  - a2", "listItem", undefined, 0);
  const a1 = piece(t, "- a1", "listItem", undefined, 0);
  const a2 = piece(t, "- a2", "listItem", 0);
  const b = piece(t, "- b", "listItem", 0);
  expect(moveUnit(t, a, b, true)).toBe("- b\n- a\n  - a1\n  - a2");
  expect(moveUnit(t, a2, a1, false)).toBe("- a\n  - a2\n  - a1\n- b");
  // a sub-item out into the list above, and the item in below it
  expect(moveUnit(t, a1, b, true)).toBe("- a\n  - a2\n- b\n- a1");
  expect(moveUnit(t, b, a2, true)).toBe("- a\n  - a1\n  - a2\n  - b");
  // never into itself
  expect(moveUnit(t, a, a2, false)).toBeNull();
});

test("a piece of another kind, or one that is not in the text, is not moved", () => {
  const t = "A\n\nB";
  const a = piece(t, "A", "block", undefined, 1);
  const b = piece(t, "B", "block", 1);
  expect(moveUnit(t, a, { ...b, kind: "section" }, true)).toBeNull();
  expect(moveUnit(t, { ...a, end: 99 }, b, true)).toBeNull();
  expect(moveUnit(t, { ...a, start: -1 }, b, true)).toBeNull();
});

test("neighbourUnit names the piece a step up or down trades places with", () => {
  const units = [{ start: 0 }, { start: 5 }, { start: 9 }];
  expect(neighbourUnit(units, 5, -1)).toEqual({ start: 0 });
  expect(neighbourUnit(units, 5, 1)).toEqual({ start: 9 });
  expect(neighbourUnit(units, 0, -1)).toBeNull();
  expect(neighbourUnit(units, 9, 1)).toBeNull();
  expect(neighbourUnit(units, 7, 1)).toBeNull();
});
