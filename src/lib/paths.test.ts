import assert from "node:assert/strict";
import { test } from "vitest";
import {
  dirOf,
  extOf,
  fileName,
  joinPath,
  nameKey,
  nativePath,
  relativePath,
} from "./paths";

const BACK = "\\";

test("joinPath writes one spelling: forward slashes, no doubled or trailing slash", () => {
  assert.equal(
    joinPath(`C:${BACK}Users${BACK}me${BACK}vault`, "Work", "a.md"),
    "C:/Users/me/vault/Work/a.md",
  );
  assert.equal(joinPath("/v/", "/x//y/"), "/v/x/y");
});

test("relativePath, fileName and extOf", () => {
  assert.equal(
    relativePath("D:/v", `D:${BACK}v${BACK}Work${BACK}Plans`),
    "Work/Plans",
  );
  assert.equal(relativePath("D:/v", "E:/elsewhere"), "E:/elsewhere");
  assert.equal(fileName("D:/v/Work/a.md"), "a.md");
  assert.equal(dirOf("a/b/c"), "a/b");
  assert.equal(dirOf("a"), null);
  assert.equal(extOf("Photo.PNG"), "png");
  assert.equal(extOf("README"), "");
});

test("nativePath gives a Windows path its backslashes back and leaves other paths alone", () => {
  assert.equal(
    nativePath("D:/notes/Work/plan-n1.md"),
    `D:${BACK}notes${BACK}Work${BACK}plan-n1.md`,
  );
  assert.equal(nativePath("c:/v"), `c:${BACK}v`);
  assert.equal(nativePath("/home/me/notes/a.md"), "/home/me/notes/a.md");
  assert.equal(
    nativePath(joinPath(`D:${BACK}notes`, "Work")),
    `D:${BACK}notes${BACK}Work`,
  );
});

test("nameKey: one key for names the file system treats as one (case, and NFC against NFD)", () => {
  const nfc = "Café"; // as Windows or Graphene writes it
  const nfd = nfc.normalize("NFD"); // as Finder does
  assert.notEqual(nfc, nfd);
  assert.equal(nameKey(nfd), nameKey(nfc));
  assert.equal(nameKey(nfd), nameKey(nfc.toUpperCase()));
  // whole paths work the same, and a name that is truly another stays another
  assert.equal(
    nameKey(`/v/${nfd}/a.md`),
    nameKey(`/v/${nfc.toUpperCase()}/a.md`),
  );
  assert.notEqual(nameKey("Cafe"), nameKey(nfc));
  assert.notEqual(nameKey(`${nfc}s`), nameKey(nfc));
  // plain names are the lower case they always were
  assert.equal(nameKey("Mixed Case"), "mixed case");
});
