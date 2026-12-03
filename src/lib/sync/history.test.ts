// src/lib/sync/history.test.ts
// Reading an old version of a note from the server and fetching its pictures, over the fake server.
import assert from "node:assert/strict";
import { test } from "vitest";
import { FakeServer } from "./fakeServer";
import { fetchPictures, loadVersion } from "./history";
import { noteJson } from "./payload";

const note = (title: string, body: string) =>
  noteJson({ title, folderId: null, body, createdAt: "", updatedAt: "" });

async function server() {
  const s = new FakeServer();
  const remote = s.remote();
  const change = (base_rev: number, payload: string) => ({
    id: "n1",
    kind: "note" as const,
    base_rev,
    payload,
    deleted: false,
  });
  await remote.push([change(0, note("First", "one"))]);
  await remote.push([
    change(1, note("Second", "two ![](attachments/Pic0000001.png)")),
  ]);
  await remote.push([change(2, note("Third", "three"))]);
  return { s, remote };
}

test("the list has the current version first and the old ones after it", async () => {
  const { remote } = await server();
  const list = await remote.listRevs("n1");
  assert.deepEqual(
    list.map((v) => [v.rev, v.current]),
    [
      [3, true],
      [2, false],
      [1, false],
    ],
  );
  assert.deepEqual(await remote.listRevs("nope"), []);
});

test("a version comes back as its title and text, with the pictures it uses", async () => {
  const { remote } = await server();
  assert.deepEqual(await loadVersion(remote, "n1", 2), {
    title: "Second",
    body: "two ![](attachments/Pic0000001.png)",
    images: ["Pic0000001.png"],
  });
  assert.equal((await loadVersion(remote, "n1", 3))?.title, "Third");
});

test("a version the server no longer has, or that is not a note, is null", async () => {
  const { s, remote } = await server();
  assert.equal(await loadVersion(remote, "n1", 9), null);
  await remote.push([
    { id: "t1", kind: "tasklist", base_rev: 0, payload: "[1]", deleted: false },
  ]);
  assert.equal(await loadVersion(remote, "t1", 1), null);
  assert.ok(s.docs.has("t1"));
});

test("a title with a line break in it is made one line", async () => {
  const s = new FakeServer();
  const remote = s.remote();
  await remote.push([
    {
      id: "n2",
      kind: "note",
      base_rev: 0,
      payload: note("a\nb: c", "x"),
      deleted: false,
    },
  ]);
  assert.equal((await loadVersion(remote, "n2", 1))?.title, "a b: c");
});

test("only the pictures this device lacks are fetched", async () => {
  const s = new FakeServer();
  s.blobs.set("Have00001.png", "AAAA");
  s.blobs.set("Lack00001.png", "BBBB");
  const written = new Map<string, string>();
  const io = {
    hasImage: async (n: string) => n === "Have00001.png",
    writeImage: async (n: string, d: string) => void written.set(n, d),
  };
  await fetchPictures(s.remote(), io, [
    "Have00001.png",
    "Lack00001.png",
    "Gone00001.png",
  ]);
  assert.deepEqual([...written], [["Lack00001.png", "BBBB"]]);
});
