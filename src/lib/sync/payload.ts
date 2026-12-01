// src/lib/sync/payload.ts
// What a synced doc's `payload` text is, and its normal form. A note is JSON with the fields of an Item (plus whether it is in the
// trash); the task docs are the very text of `.tasks/<list>.json` and `.tasks/index.json`; the folder list is JSON. The normal form
// is what a device gets by reading a payload and writing it out again, which is what makes "did this change?" a text comparison.
import type { Folder, Item } from "../../types";
import { ownImagesIn } from "../attachments";
import {
  parseIndex,
  parseTasks,
  serializeIndex,
  serializeTasks,
} from "../taskStore";
import type { DocKind } from "./types";

export interface NotePayload {
  title: string;
  folderId: string | null;
  body: string;
  createdAt: string;
  updatedAt: string;
  order?: number;
  /** In the vault's trash. The note's id is the doc's id, so it is not in here. */
  trashed?: boolean;
}

const isStr = (v: unknown): v is string => typeof v === "string";

/** The JSON of a note payload, keys in one fixed order and the long text last. */
export function noteJson(p: NotePayload): string {
  return JSON.stringify({
    v: 1,
    title: p.title,
    folderId: p.folderId,
    createdAt: p.createdAt,
    updatedAt: p.updatedAt,
    ...(p.order !== undefined ? { order: p.order } : {}),
    ...(p.trashed ? { trashed: true } : {}),
    body: p.body,
  });
}

/** The payload of a note, or null when the text is not one. */
export function parseNotePayload(text: string): NotePayload | null {
  try {
    const v: unknown = JSON.parse(text);
    if (typeof v !== "object" || v === null) return null;
    const r = v as Record<string, unknown>;
    if (!isStr(r.title) || !isStr(r.body)) return null;
    return {
      title: r.title,
      folderId: isStr(r.folderId) ? r.folderId : null,
      body: r.body,
      createdAt: isStr(r.createdAt) ? r.createdAt : "",
      updatedAt: isStr(r.updatedAt) ? r.updatedAt : "",
      ...(typeof r.order === "number" && Number.isFinite(r.order)
        ? { order: r.order }
        : {}),
      ...(r.trashed === true ? { trashed: true } : {}),
    };
  } catch {
    return null;
  }
}

export function itemToPayload(item: Item, trashed: boolean): string {
  return noteJson({
    title: item.title,
    folderId: item.folderId,
    body: item.body,
    createdAt: item.createdAt,
    updatedAt: item.updatedAt,
    order: item.order,
    trashed,
  });
}

/** The note a payload stands for, with the doc's id. */
export function payloadToItem(
  id: string,
  p: NotePayload,
): { item: Item; trashed: boolean } {
  return {
    item: {
      id,
      title: p.title,
      folderId: p.folderId,
      body: p.body,
      createdAt: p.createdAt,
      updatedAt: p.updatedAt,
      ...(p.order !== undefined ? { order: p.order } : {}),
    },
    trashed: p.trashed === true,
  };
}

export const foldersJson = (folders: Folder[]): string =>
  JSON.stringify({ v: 1, folders });

function parseFolders(text: string): Folder[] {
  const v: unknown = JSON.parse(text);
  const list =
    typeof v === "object" && v !== null
      ? (v as { folders?: unknown }).folders
      : undefined;
  return Array.isArray(list)
    ? list.filter(
        (f): f is Folder =>
          typeof f === "object" &&
          f !== null &&
          isStr((f as Folder).id) &&
          isStr((f as Folder).name),
      )
    : [];
}

/** `payload` in its normal form: what a device writes and reads back. Text that does not parse is left as it is. */
export function normalizePayload(kind: DocKind, payload: string): string {
  try {
    switch (kind) {
      case "note": {
        const p = parseNotePayload(payload);
        return p ? noteJson(p) : payload;
      }
      case "tasklist":
        return serializeTasks(parseTasks(JSON.parse(payload)));
      case "taskindex":
        return serializeIndex(parseIndex(JSON.parse(payload)));
      case "folders":
        return foldersJson(parseFolders(payload));
    }
  } catch {
    return payload;
  }
}

/** The image files a note's text uses (the other kinds have none). */
export function imagesOf(kind: DocKind, payload: string): string[] {
  if (kind !== "note") return [];
  const p = parseNotePayload(payload);
  return p ? ownImagesIn(p.body) : [];
}

/** The same note payload, in the trash. Null for a kind that has no trash. */
export function trashedPayload(kind: DocKind, payload: string): string | null {
  if (kind !== "note") return null;
  const p = parseNotePayload(payload);
  return p ? noteJson({ ...p, trashed: true }) : null;
}
