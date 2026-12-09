// The README lists the tools by hand; this fails when the list and the server differ.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "vitest";
import { listTools } from "./check";

test("the README's tool table names exactly the tools the server has", async () => {
  const readme = readFileSync("README.md", "utf8");
  const table = readme.slice(readme.indexOf("| Tool | What it does |"));
  const documented = [...table.matchAll(/^\| `([a-z_]+)` \|/gm)].map(
    (m) => m[1],
  );
  const served = (await listTools()).map((t) => t.name);
  assert.deepEqual(documented.sort(), served.sort());
});
