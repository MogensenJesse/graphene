// src/lib/sync/history.ts
// Version history (plan 05, C3): reading one old version of a note from the server, and bringing back what a restore needs. A restore is
// an ordinary local edit (the app writes the old title and text into the note and the next sync sends it as a new version), so nothing
// is ever rewritten on the server.
import { cleanNotePayload, imagesOf, parseNotePayload } from "./payload";
import type { Remote } from "./types";
import type { VaultIo } from "./vaultStore";

export interface NoteVersion {
  title: string;
  body: string;
  /** The picture files its text uses. */
  images: string[];
}

/** One version of a note, or null when the server no longer has it or it is not a note. The title is made safe like one from a sync. */
export async function loadVersion(
  remote: Pick<Remote, "getRev">,
  id: string,
  rev: number,
): Promise<NoteVersion | null> {
  const payload = await remote.getRev(id, rev);
  const parsed = payload === null ? null : parseNotePayload(payload);
  if (payload === null || parsed === null) return null;
  return {
    title: cleanNotePayload(parsed).title,
    body: parsed.body,
    images: imagesOf("note", payload),
  };
}

/** Brings the pictures of a version that this device lacks (the local sweep may have removed them; the server never does). */
export async function fetchPictures(
  remote: Pick<Remote, "getBlob">,
  io: Pick<VaultIo, "hasImage" | "writeImage">,
  names: string[],
): Promise<void> {
  for (const name of names) {
    if (await io.hasImage(name)) continue;
    const data = await remote.getBlob(name);
    if (data !== null) await io.writeImage(name, data);
  }
}
