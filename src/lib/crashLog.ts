// The page's side of the crash log (src-tauri/src/crash_log.rs): errors nothing handled go into a file the person can send with a report.
import { invoke } from "@tauri-apps/api/core";

/** A thrown value as text for the log: the stack when there is one (it starts with the message). */
export function describeError(error: unknown): string {
  if (error instanceof Error)
    return error.stack ?? `${error.name}: ${error.message}`;
  if (typeof error === "string") return error;
  try {
    return JSON.stringify(error) ?? String(error);
  } catch {
    return String(error);
  }
}

// A loop of errors must not fill the disk: at most this many entries per run
const MAX_ENTRIES = 20;
let written = 0;
let previous = "";

/** Writes one entry to crash.log. Never throws; skips an entry that repeats the one before it. */
export function logCrash(kind: string, error: unknown, where = ""): void {
  const text = describeError(error) + where;
  if (written >= MAX_ENTRIES || text === previous) return;
  written++;
  previous = text;
  invoke("log_crash", { kind, text }).catch(() => {});
}

/** Errors nothing caught and promises nobody handled. Call once, at start. */
export function watchCrashes(): void {
  window.addEventListener("error", (event) => {
    // Chrome raises this when a layout settles over two frames: it is not a failure
    if (event.message.startsWith("ResizeObserver loop")) return;
    logCrash(
      "uncaught error",
      event.error ?? event.message,
      ` (${event.filename}:${event.lineno}:${event.colno})`,
    );
  });
  window.addEventListener("unhandledrejection", (event) =>
    logCrash("unhandled rejection", event.reason),
  );
}

/** The log file's path when it holds something, else null. */
export const crashLogPath = () => invoke<string | null>("crash_log_path");
