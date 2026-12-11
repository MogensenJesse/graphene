// The page's side of the crash log (src-tauri/src/crash_log.rs): errors nothing handled go into a file the person can send with a report.
import { invoke } from "@tauri-apps/api/core";
import { ipcCommand } from "./perf";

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

// A loop of errors must not fill the disk: at most this many entries of one kind per run
const MAX_ENTRIES = 20;
const written = new Map<string, number>();
let previous = "";

/** Writes one entry to crash.log. Never throws; skips an entry that repeats the one before it. */
export function logCrash(kind: string, error: unknown, where = ""): void {
  const text = describeError(error) + where;
  const count = written.get(kind) ?? 0;
  if (count >= MAX_ENTRIES || text === previous) return;
  written.set(kind, count + 1);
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
  watchSlowCalls();
}

/** A call into Rust that took this long (or longer) is written to the log. */
const SLOW_CALL_MS = 1500;

/** The log text for a request that took `ms` when it is a Tauri call and a slow one, else null. */
export function slowCall(url: string, ms: number): string | null {
  const command = ipcCommand(url);
  return command && ms >= SLOW_CALL_MS
    ? `${command} took ${(ms / 1000).toFixed(1)} s`
    : null;
}

// Calls into Rust that were slow, by name. A window thread that stops answering holds up every call in flight, so the first
// one to start is the one to look at. Read from the resource timeline like the IPC counts in perf.ts (Tauri's `invoke`
// cannot be wrapped): the observer sees every call, whether or not the performance preference is on.
function watchSlowCalls(): void {
  try {
    new PerformanceObserver((list) => {
      for (const entry of list.getEntries()) {
        const text = slowCall(entry.name, entry.duration);
        if (text) logCrash("slow call", text);
      }
    }).observe({ type: "resource" });
  } catch {
    // A webview without resource timing: nothing to log
  }
}

/** The log file's path when it holds something, else null. */
export const crashLogPath = () => invoke<string | null>("crash_log_path");
