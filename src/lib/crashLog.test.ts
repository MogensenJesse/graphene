import { invoke } from "@tauri-apps/api/core";
import { expect, test, vi } from "vitest";
import { describeError, logCrash, slowCall } from "./crashLog";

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

test("an entry is written once, with its kind, and a run stops at 20 entries of a kind", () => {
  vi.mocked(invoke).mockResolvedValue(undefined);
  logCrash("uncaught error", "same", " (a.js:1:2)");
  logCrash("uncaught error", "same", " (a.js:1:2)");
  expect(invoke).toHaveBeenCalledTimes(1);
  expect(invoke).toHaveBeenCalledWith("log_crash", {
    kind: "uncaught error",
    text: "same (a.js:1:2)",
  });

  for (let i = 0; i < 30; i++) logCrash("unhandled rejection", `e${i}`);
  expect(invoke).toHaveBeenCalledTimes(21); // the first one, then 20 of the other kind

  // a flood of one kind does not starve another
  logCrash("slow call", "plugin:fs|rename took 2.0 s");
  expect(invoke).toHaveBeenCalledTimes(22);
});

test("only a slow call into Rust is named, by its command", () => {
  const rename = "http://ipc.localhost/plugin%3Afs%7Crename";
  expect(slowCall(rename, 2340)).toBe("plugin:fs|rename took 2.3 s");
  expect(slowCall("ipc://localhost/scan_vault", 1500)).toBe(
    "scan_vault took 1.5 s",
  );
  expect(slowCall(rename, 1499)).toBeNull();
  expect(slowCall("https://example.com/a.png", 9000)).toBeNull();
});
