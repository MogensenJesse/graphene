import { expect, test } from "vitest";
import type { CheckReport } from "../../mcp/check";
import { type ClientStatus, describeCheck, installBlock } from "./mcpInstall";

const node = { path: "C:/node/node.exe", version: "24.1.0", supported: true };
const status = (patch: Partial<ClientStatus>): ClientStatus => ({
  node,
  claude: true,
  codex: true,
  ...patch,
});

test("the Add button is blocked by the first thing the computer lacks, and by nothing while it is not known", () => {
  expect(installBlock(null, "codex")).toBeNull();
  expect(installBlock(status({}), "claude-code")).toBeNull();
  expect(installBlock(status({ node: null }), "codex")).toMatch(
    /Node\.js 20 or newer was not found/,
  );
  expect(
    installBlock(
      status({ node: { ...node, version: "18.2.0", supported: false } }),
      "codex",
    ),
  ).toMatch(/18\.2\.0 is older than 20/);
  expect(installBlock(status({ claude: false }), "claude-code")).toMatch(
    /Claude Code was not found/,
  );
  // each client only needs its own program
  expect(installBlock(status({ claude: false }), "codex")).toBeNull();
  expect(installBlock(status({ codex: false }), "codex")).toMatch(
    /Codex was not found/,
  );
});

const report = (patch: Partial<CheckReport>): CheckReport => ({
  ok: true,
  server: "2.0.0",
  node: "v24.1.0",
  platform: "win32",
  config: null,
  vaults: [{ name: "Notes", path: "C:/Notes", readable: true, notes: 11 }],
  ...patch,
});

test("a working server is described with its Node and one line per vault", () => {
  expect(describeCheck(report({}))).toEqual({
    ok: true,
    lines: ["Working: Node.js 24.1.0, server 2.0.0.", "Notes: 11 notes"],
  });
  expect(
    describeCheck(
      report({
        vaults: [{ name: "One", path: "C:/One", readable: true, notes: 1 }],
      }),
    ).lines[1],
  ).toBe("One: 1 note");
});

test("a server that cannot serve says why, and which vault it could not read", () => {
  expect(
    describeCheck(
      report({
        ok: false,
        error: "Cannot read the vault folder",
        vaults: [
          {
            name: "Notes",
            path: "D:/Notes",
            readable: false,
            notes: 0,
            error: "ENOENT",
          },
        ],
      }),
    ),
  ).toEqual({
    ok: false,
    lines: ["Cannot read the vault folder", "Notes: cannot be read (ENOENT)"],
  });
  expect(describeCheck(report({ ok: false, vaults: [] })).lines).toEqual([
    "No vault can be served.",
  ]);
});
