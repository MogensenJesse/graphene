// The MCP server's side of src/lib/tasks/taskFiles: node's file system.
import { mkdir, readFile, rm } from "node:fs/promises";
import { basename, dirname } from "node:path";
import type { TaskFs } from "../src/lib/tasks/taskFiles";
import { writeAtomic } from "../src/lib/vault/atomicWrite";
import {
  ChangedError,
  fileStamp,
  nodeFs,
  type Stamp,
  vaultMissingError,
} from "./vault";

/**
 * Makes the `.tasks` folder, and only that: `mkdir` without `recursive` fails when the vault folder above it is not there, which is
 * then reported as such, instead of making the whole vault again as an empty folder with a task file in it.
 */
async function makeTasksDir(dir: string): Promise<void> {
  try {
    await mkdir(dir);
  } catch (e) {
    const code = (e as NodeJS.ErrnoException).code;
    if (code === "EEXIST") return;
    if (code === "ENOENT") throw vaultMissingError(dirname(dir));
    throw e;
  }
}

// What each task file looked like when it was last read (null: it was not there). A write over a file that looks different
// is refused, since the app or a sync wrote it in between (ChangedError); `call` in server.ts then runs the tool again.
// A write with no read before it, such as a backup copy, is not checked.
const readStamps = new Map<string, Stamp | null>();

export const nodeTaskFs: TaskFs = {
  async read(path) {
    readStamps.set(path, await fileStamp(path).catch(() => null)); // before the read: a change after it only makes a write refuse
    try {
      return await readFile(path, "utf8");
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code === "ENOENT") return null;
      throw e;
    }
  },
  async write(path, text) {
    await makeTasksDir(dirname(path));
    if (readStamps.has(path)) {
      const before = readStamps.get(path);
      readStamps.delete(path);
      if ((await fileStamp(path).catch(() => null)) !== before)
        throw new ChangedError(`The task file "${basename(path)}"`);
    }
    await writeAtomic(nodeFs, path, text);
  },
  async remove(path) {
    await rm(path, { force: true });
  },
};
