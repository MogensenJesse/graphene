// Entry of the Graphene MCP server: `node graphene-mcp.mjs [--vault <folder>]`, spoken over stdio.
// Three flags print one answer and exit instead (check.ts), to see from a terminal that it works: --version, --tools, --check.
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import pkg from "../package.json";
import { checkSetup, listTools } from "./check";
import { createServer } from "./server";
import { checkVault, vaultSource } from "./vault";

async function main() {
  const args = process.argv.slice(2);
  if (args.includes("--version")) {
    console.log(pkg.version);
    return;
  }
  if (args.includes("--tools")) {
    console.log(JSON.stringify(await listTools(), null, 2));
    return;
  }
  if (args.includes("--check")) {
    const report = await checkSetup(args, process.env);
    console.log(JSON.stringify(report, null, 2));
    process.exitCode = report.ok ? 0 : 1;
    return;
  }

  const source = vaultSource(args, process.env);
  // Fail now, with a clear message, rather than on the first tool call: no vault at all, or none of them readable. Only the folders
  // are looked at (not the notes), so an assistant that waits for the first answer gets it at once, however many notes there are.
  // One unreadable vault among several (a drive that is not connected) only gets a note on stderr.
  const { vaults } = await source();
  const unreadable: string[] = [];
  for (const vault of vaults) {
    try {
      await checkVault(vault.path);
    } catch (err) {
      unreadable.push(err instanceof Error ? err.message : String(err));
    }
  }
  if (vaults.length > 0 && unreadable.length === vaults.length)
    throw new Error(unreadable[0]);
  for (const message of unreadable) console.error(`graphene-mcp: ${message}`);

  await createServer(source).connect(new StdioServerTransport());
  // stdout carries the protocol, so anything for a human goes to stderr
  console.error(
    `graphene-mcp: serving ${vaults.map((v) => v.name).join(", ") || "no vault yet (none is open to assistants)"}`,
  );
}

main().catch((err) => {
  console.error(`graphene-mcp: ${err instanceof Error ? err.message : err}`);
  process.exit(1);
});
