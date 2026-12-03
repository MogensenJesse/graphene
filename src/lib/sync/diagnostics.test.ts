// src/lib/sync/diagnostics.test.ts
// The text behind "Copy diagnostics": what is in it, and what must never be (a note, a name, a path, the email address).
import assert from "node:assert/strict";
import { beforeEach, test, vi } from "vitest";

const h = vi.hoisted(() => ({
  session: null as { userId: string; email: string } | null,
  state: null as { scope: string; docs: Record<string, unknown> } | null,
  accountFails: false,
}));

vi.mock("@tauri-apps/api/app", () => ({ getVersion: async () => "1.2.3" }));
vi.mock("./account", () => ({
  getSession: () => h.session,
  accountInfo: async () => {
    if (h.accountFails) throw new Error("offline");
    return { tier: "paid", usedBytes: 10, quotaBytes: 100 };
  },
}));
vi.mock("./service", () => ({
  getStatus: () => ({
    state: "idle",
    at: Date.UTC(2026, 11, 3),
    message: null,
  }),
}));
vi.mock("./vaultIoTauri", () => ({ vaultIoTauri: () => ({}) }));
vi.mock("./vaultStore", () => ({ loadSyncState: async () => h.state }));

const { buildDiagnostics, diagnosticsText } = await import("./diagnostics");
const { clearSyncLog, logSync } = await import("./syncLog");

beforeEach(() => {
  h.session = { userId: "user-1", email: "me@example.com" };
  h.state = { scope: "scope-1", docs: { a: {}, b: {} } };
  h.accountFails = false;
  clearSyncLog();
});

test("the text has the app, the account, the vaults and the last syncs", () => {
  const text = diagnosticsText({
    app: "1.2.3",
    platform: "UA",
    now: Date.UTC(2026, 11, 3, 12),
    account: { userId: "u", tier: "paid", usedBytes: 5, quotaBytes: 10 },
    vaults: [{ scope: "s1", tracked: 7, state: "idle", lastOkAt: null }],
    recent: [
      {
        at: Date.UTC(2026, 11, 3, 11),
        scope: "s1",
        outcome: "error: x",
        repeats: 3,
      },
    ],
  });
  assert.match(text, /^Graphene diagnostics\nApp: 1\.2\.3\nPlatform: UA\n/);
  assert.match(text, /Account: u, paid plan, 5 of 10 bytes/);
  assert.match(text, /- s1: 7 items, idle, last good sync none yet/);
  assert.match(text, /2026-12-03T11:00:00\.000Z s1 error: x \(x3\)/);
});

test("it is built from this device, without the email address or any vault name", async () => {
  logSync("scope-1", "pulled 1, pushed 0, merged 0, copies 0");
  const text = await buildDiagnostics(["D:/Secret notes"]);
  assert.match(text, /Account: user-1, paid plan, 10 of 100 bytes/);
  assert.match(text, /- scope-1: 2 items, idle/);
  assert.match(text, /scope-1 pulled 1/);
  assert.doesNotMatch(text, /example\.com|Secret/);
});

test("a vault that does not sync is not listed, and signed out or offline still gives a text", async () => {
  h.state = null;
  assert.match(await buildDiagnostics(["/a"]), /Vaults syncing here: 0/);
  h.session = null;
  assert.match(await buildDiagnostics([]), /Account: signed out/);
  h.session = { userId: "user-1", email: "" };
  h.accountFails = true;
  assert.match(await buildDiagnostics([]), /Account: user-1, unknown plan/);
});
