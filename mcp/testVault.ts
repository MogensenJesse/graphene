import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { joinPath } from "../src/lib/paths";

/** Runs `run` in a new empty folder under the system's temp folder (`name` says what it is for: a vault, an app-data folder) and removes it afterwards. */
export async function withScratchDir<T>(
  name: string,
  run: (dir: string) => Promise<T>,
): Promise<T> {
  const dir = joinPath(mkdtempSync(joinPath(tmpdir(), `graphene-${name}-`)));
  try {
    return await run(dir);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}
