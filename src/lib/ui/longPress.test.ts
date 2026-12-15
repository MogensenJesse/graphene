import { expect, test } from "vitest";
import { LONG_PRESS_MS, movedTooFar } from "./longPress";

test("a finger that drifts a little is still a long press, one that travels is not", () => {
  expect(movedTooFar({ x: 100, y: 100 }, { x: 104, y: 103 })).toBe(false);
  expect(movedTooFar({ x: 100, y: 100 }, { x: 100, y: 111 })).toBe(true);
  expect(movedTooFar({ x: 100, y: 100 }, { x: 92, y: 108 })).toBe(true);
});

test("the press is longer than a tap and than the rows' own pick-up", () => {
  expect(LONG_PRESS_MS).toBeGreaterThan(400);
});
