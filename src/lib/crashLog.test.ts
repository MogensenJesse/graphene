import { invoke } from "@tauri-apps/api/core";
import { expect, test, vi } from "vitest";
import { describeError, logCrash } from "./crashLog";

vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn() }));

test("a thrown value becomes text, with the stack first when it has one", () => {
  expect(describeError(new Error("boom"))).toMatch(/^Error: boom\n\s+at /);
  expect(describeError("plain")).toBe("plain");
  expect(describeError({ code: 7 })).toBe('{"code":7}');
  const loop: Record<string, unknown> = {};
  loop.self = loop;
  expect(describeError(loop)).toBe("[object Object]");
  expect(describeError(undefined)).toBe("undefined");
});

test("an entry is written once, with its kind, and a run stops at 20 entries", () => {
  vi.mocked(invoke).mockResolvedValue(undefined);
  logCrash("uncaught error", "same", " (a.js:1:2)");
  logCrash("uncaught error", "same", " (a.js:1:2)");
  expect(invoke).toHaveBeenCalledTimes(1);
  expect(invoke).toHaveBeenCalledWith("log_crash", {
    kind: "uncaught error",
    text: "same (a.js:1:2)",
  });

  for (let i = 0; i < 30; i++) logCrash("unhandled rejection", `e${i}`);
  expect(invoke).toHaveBeenCalledTimes(20);
});
