import { expect, test } from "vitest";
import {
  keepReadingPosition,
  offsetAtTop,
  provideReadingPosition,
  takeReadingPosition,
} from "./readingPosition";

// A reading view as plain objects: blocks with their text span and their box on screen (top 0 is the top of the view)
const block = (at: string, top: number, bottom: number) => ({
  dataset: { at },
  getBoundingClientRect: () => ({ top, bottom, height: bottom - top }),
});
const view = (scrollTop: number, blocks: ReturnType<typeof block>[]) =>
  ({
    scrollTop,
    getBoundingClientRect: () => ({ top: 0 }),
    querySelectorAll: () => blocks,
  }) as unknown as HTMLElement;

test("a view that is not scrolled starts at the top of the text", () => {
  expect(offsetAtTop(view(0, [block("10:20", 30, 50)]))).toBe(0);
});

test("the line at the top is told by the innermost block that holds it, by how far down it is", () => {
  const list = block("100:200", -100, 100); // a list that holds the line...
  const item = block("120:140", -20, 20); // ...and its item that does, halfway down
  expect(offsetAtTop(view(300, [list, item]))).toBe(130);
});

test("in a gap between blocks, the next block below is where the text is; below the last one there is nothing to tell", () => {
  const above = block("0:10", -50, -10);
  const below = block("20:30", 10, 40);
  expect(offsetAtTop(view(300, [above, below]))).toBe(20);
  expect(offsetAtTop(view(300, [above]))).toBeNull();
});

test("a folded block (no height) is passed over", () => {
  expect(
    offsetAtTop(view(300, [block("0:10", 0, 0), block("20:30", 10, 40)])),
  ).toBe(20);
});

test("Edit takes the position of the note on screen, once, and only for that note", () => {
  const stop = provideReadingPosition("a", () =>
    view(300, [block("100:200", -100, 100)]),
  );
  keepReadingPosition();
  expect(takeReadingPosition("b")).toBeNull();
  keepReadingPosition();
  expect(takeReadingPosition("a")).toBe(150);
  expect(takeReadingPosition("a")).toBeNull();
  stop();
  keepReadingPosition(); // no reading view on screen any more
  expect(takeReadingPosition("a")).toBeNull();
});
