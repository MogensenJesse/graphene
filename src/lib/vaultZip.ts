// src/lib/vaultZip.ts
// A vault as a .zip (plan 05, A6): the folder as it is on disk, so unzipping it gives back a vault the app can open: the notes,
// `.tasks`, `.trash`, `attachments` and whatever else is in it. Left out: `.graphene` (this device's sync state and the vault's id,
// which a copy must not share) and the temp files of an atomic write. Pure over a tiny `ZipSource`; the app's version is in
// vaultExport.ts.
import { Zip, ZipDeflate, ZipPassThrough } from "fflate";
import { joinPath } from "./paths";

export interface ZipSource {
  /** What is in a folder: names only. A link is "other": the scan does not follow links, so neither does the zip. */
  list(
    dir: string,
  ): Promise<{ name: string; kind: "file" | "dir" | "other" }[]>;
  read(path: string): Promise<Uint8Array>;
}

// Text shrinks, a picture does not (and deflating one costs time for nothing)
const TEXT = /\.(md|json)$/i;

const skipped = (rel: string, name: string): boolean =>
  rel === ".graphene" || name.endsWith(".tmp");

const concat = (parts: Uint8Array[]): Uint8Array => {
  if (parts.length === 1) return parts[0];
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let at = 0;
  for (const p of parts) {
    out.set(p, at);
    at += p.length;
  }
  return out;
};

/**
 * Writes the zip of the folder `root` to `out`, one call per file (so memory holds one file at a time, not the vault). A file that
 * cannot be read stops the whole export: a zip that quietly lacks a note is worse than none. Returns how many files went in.
 */
export async function zipVault(
  root: string,
  src: ZipSource,
  out: (chunk: Uint8Array) => Promise<void>,
): Promise<number> {
  let pending: Uint8Array[] = [];
  let failure: Error | null = null;
  const zip = new Zip((err, chunk) => {
    if (err) failure = err;
    else pending.push(chunk);
  });
  const flush = async () => {
    if (failure) throw failure;
    if (pending.length === 0) return;
    const parts = pending;
    pending = [];
    await out(concat(parts));
  };

  let files = 0;
  const walk = async (rel: string) => {
    const entries = await src.list(rel ? joinPath(root, rel) : root);
    entries.sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
    for (const { name, kind } of entries) {
      const at = rel ? `${rel}/${name}` : name;
      if (kind === "other" || skipped(at, name)) continue;
      if (kind === "dir") {
        // A folder is a real directory in the app, empty ones too
        const entry = new ZipPassThrough(`${at}/`);
        zip.add(entry);
        entry.push(new Uint8Array(0), true);
        await walk(at);
      } else {
        const data = await src.read(joinPath(root, at));
        const entry = TEXT.test(name)
          ? new ZipDeflate(at, { level: 6 })
          : new ZipPassThrough(at);
        zip.add(entry);
        entry.push(data, true);
        files++;
        await flush();
      }
    }
  };
  await walk("");
  zip.end();
  await flush();
  return files;
}

/** The suggested name of a vault's zip: `Notes-2026-12-03.zip`, with what a file name cannot hold turned into a dash. */
export function zipFileName(vaultName: string, now: Date): string {
  const safe = vaultName.replace(/[\\/:*?"<>|]+/g, "-").trim();
  const pad = (n: number) => String(n).padStart(2, "0");
  const day = `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;
  return `${safe || "vault"}-${day}.zip`;
}
