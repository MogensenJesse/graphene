import { afterEach, expect, test, vi } from "vitest";
import { clearHighlight, paintHighlight } from "./highlights";

afterEach(() => vi.unstubAllGlobals());

test("nothing is painted, and nothing throws, where the system has no highlight API", () => {
  vi.stubGlobal("CSS", {});
  expect(() => paintHighlight("find", {} as Range)).not.toThrow();
  expect(() => clearHighlight("find")).not.toThrow();
});

test("a highlight is set and taken away where the system has the API", () => {
  const registry = new Map<string, unknown>();
  vi.stubGlobal("CSS", { highlights: registry });
  vi.stubGlobal(
    "Highlight",
    class {
      ranges: Range[];
      constructor(...ranges: Range[]) {
        this.ranges = ranges;
      }
    },
  );
  const range = {} as Range;
  paintHighlight("find", range);
  expect(registry.get("find")).toMatchObject({ ranges: [range] });
  clearHighlight("find");
  expect(registry.has("find")).toBe(false);
});
