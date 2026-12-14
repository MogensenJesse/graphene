// A note or task file the app changes while an assistant works on it is never written over, and a busy file is tried again.
import assert from "node:assert/strict";
import { mkdirSync, readFileSync, utimesSync, writeFileSync } from "node:fs";
import { test } from "vitest";
import { parseNoteFile, serializeItem } from "../src/lib/fileFormat";
import { joinPath } from "../src/lib/paths";
import { itemFilePath } from "../src/lib/vault/itemPaths";
import type { Item } from "../src/types";
import { nodeTaskFs } from "./taskFsNode";
import { withScratchDir } from "./testVault";
import {
  ChangedError,
  readNoteById,
  retryBusy,
  retryChanged,
  updateNoteAt,
  writeNote,
} from "./vault";

const note = (id: string, title: string, body = "text\n"): Item => ({
  id,
  title,
  folderId: null,
  body,
  createdAt: "2026-01-01T00:00:00.000Z",
  updatedAt: "2026-01-02T00:00:00.000Z",
});

/** Writes a note the way the app names it and gives its file a modified time of `year`, so it differs from any other write */
const put = (vault: string, item: Item, year?: number) => {
  const path = itemFilePath(vault, item);
  writeFileSync(path, serializeItem(item));
  if (year !== undefined)
    utimesSync(path, new Date(year, 0, 1), new Date(year, 0, 1));
  return path;
};

test("a note is found by the id in its file name, or by its frontmatter when the file was named by hand", async () => {
  await withScratchDir("find", async (vault) => {
    put(vault, note("a1", "Groceries"));
    // a file whose name ends like a1's, with another id: it must not be taken for it
    put(vault, note("q-a1", "foo"));
    writeFileSync(
      joinPath(vault, "by hand.md"),
      serializeItem(note("hand", "Hand")),
    );

    assert.equal((await readNoteById(vault, "a1"))?.item.title, "Groceries");
    assert.equal((await readNoteById(vault, "q-a1"))?.item.title, "foo");
    const byHand = await readNoteById(vault, "hand");
    assert.equal(byHand?.item.title, "Hand");
    assert.equal(typeof byHand?.stamp, "string");
    assert.equal(await readNoteById(vault, "nope"), null);
  });
});

test("a write over a note that changed since it was read is refused, and without the stamp it is not checked", async () => {
  await withScratchDir("stale", async (vault) => {
    const path = put(vault, note("a1", "Groceries"));
    const read = await readNoteById(vault, "a1");
    assert.ok(read);

    // the app saves it in between
    writeFileSync(
      path,
      serializeItem(note("a1", "Groceries", "typed in the app\n")),
    );
    utimesSync(path, new Date(2001, 0, 1), new Date(2001, 0, 1));

    await assert.rejects(
      writeNote(vault, path, { ...read.item, body: "mine\n" }, read.stamp),
      ChangedError,
    );
    assert.equal(
      parseNoteFile(readFileSync(path, "utf8")).body,
      "typed in the app\n",
    );

    await writeNote(vault, path, { ...read.item, body: "forced\n" });
    assert.equal(parseNoteFile(readFileSync(path, "utf8")).body, "forced\n");
  });
});

test("updateNoteAt reads the note again when it changed between its read and its write, once", async () => {
  await withScratchDir("update", async (vault) => {
    const path = put(vault, note("a1", "Groceries"), 2000);
    let calls = 0;
    await updateNoteAt(vault, path, ({ item }) => {
      calls++;
      if (calls === 1) {
        // the app saves while this runs
        writeFileSync(path, serializeItem({ ...item, body: "from the app\n" }));
        utimesSync(path, new Date(2001, 0, 1), new Date(2001, 0, 1));
      }
      return { ...item, order: 5 };
    });
    assert.equal(calls, 2);
    const saved = parseNoteFile(readFileSync(path, "utf8"));
    assert.equal(saved.body, "from the app\n"); // what the app saved is kept
    assert.equal(saved.order, 5);

    // a file that keeps changing is given up on after the second read
    let again = 0;
    await assert.rejects(
      updateNoteAt(vault, path, ({ item }) => {
        again++;
        utimesSync(
          path,
          new Date(2010 + again, 0, 1),
          new Date(2010 + again, 0, 1),
        );
        return { ...item, order: 6 };
      }),
      ChangedError,
    );
    assert.equal(again, 2);
    assert.equal(parseNoteFile(readFileSync(path, "utf8")).order, 5);
  });
});

test("a note that is gone when it is read again is a ChangedError, not a crash", async () => {
  await withScratchDir("gone", async (vault) => {
    await assert.rejects(
      updateNoteAt(vault, joinPath(vault, "missing-a1.md"), () => null),
      ChangedError,
    );
  });
});

test("retryChanged runs the work once more after a ChangedError and after nothing else", async () => {
  let calls = 0;
  assert.equal(
    await retryChanged(async () => {
      if (++calls === 1) throw new ChangedError("The note");
      return "done";
    }),
    "done",
  );
  assert.equal(calls, 2);

  calls = 0;
  await assert.rejects(
    retryChanged(async () => {
      calls++;
      throw new ChangedError("The note");
    }),
    ChangedError,
  );
  assert.equal(calls, 2);

  calls = 0;
  await assert.rejects(
    retryChanged(async () => {
      calls++;
      throw new Error("other");
    }),
    /other/,
  );
  assert.equal(calls, 1);
});

test("a busy file is tried again up to three times, any other error at once", async () => {
  const failing = (code: string, times: number) => {
    let calls = 0;
    const op = async () => {
      calls++;
      if (calls <= times) throw Object.assign(new Error(code), { code });
      return "ok";
    };
    return { op, calls: () => calls };
  };

  for (const code of ["EBUSY", "EPERM", "EACCES"]) {
    const twice = failing(code, 2);
    assert.equal(await retryBusy(twice.op, 0), "ok");
    assert.equal(twice.calls(), 3);
  }

  const always = failing("EBUSY", 99);
  await assert.rejects(retryBusy(always.op, 0), /EBUSY/);
  assert.equal(always.calls(), 4);

  const missing = failing("ENOENT", 99);
  await assert.rejects(retryBusy(missing.op, 0), /ENOENT/);
  assert.equal(missing.calls(), 1);
});

test("a task file that changed since it was read is not written over", async () => {
  await withScratchDir("tasks", async (vault) => {
    const dir = joinPath(vault, ".tasks");
    const file = joinPath(dir, "index.json");

    // read as missing, then another program makes it
    assert.equal(await nodeTaskFs.read(file), null);
    mkdirSync(dir);
    writeFileSync(file, '{"version":1}');
    await assert.rejects(nodeTaskFs.write(file, "mine"), ChangedError);
    assert.equal(readFileSync(file, "utf8"), '{"version":1}');

    // read and written with nothing in between
    await nodeTaskFs.read(file);
    await nodeTaskFs.write(file, "mine");
    assert.equal(readFileSync(file, "utf8"), "mine");

    // read, then changed from outside
    await nodeTaskFs.read(file);
    writeFileSync(file, "theirs");
    utimesSync(file, new Date(2001, 0, 1), new Date(2001, 0, 1));
    await assert.rejects(nodeTaskFs.write(file, "mine"), ChangedError);
    assert.equal(readFileSync(file, "utf8"), "theirs");

    // the refusal clears what was remembered, so the run that follows reads first and then writes
    await nodeTaskFs.write(
      joinPath(dir, "other.json"),
      "no read before: not checked",
    );
  });
});
