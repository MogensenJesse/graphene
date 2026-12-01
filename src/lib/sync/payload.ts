// src/lib/sync/payload.ts
// What a synced doc's `payload` text is, and its normal form. A note is JSON with the fields of an Item (plus whether it is in the
// trash); the task docs are the very text of `.tasks/<list>.json` and `.tasks/index.json`; the folder list is JSON. The normal form
// is what a device gets by reading a payload and writing it out again, which is what makes "did this change?" a text comparison.
import type { Item } from "../../types";
import { ownImagesIn } from "../attachments";
import { parseNoteFile, serializeItem } from "../fileFormat";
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

/** A folder as a doc holds it: its id is its path, and its rank when it has one. Names and parents follow from the path. */
export interface FolderEntry {
  id: string;
  order?: number;
}

/** The folder list, sorted by id so that two devices with the same folders write the same text. */
export const foldersJson = (folders: FolderEntry[]): string =>
  JSON.stringify({
    v: 1,
    folders: [...folders]
      .sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0))
      .map((f) => ({
        id: f.id,
        ...(f.order !== undefined ? { order: f.order } : {}),
      })),
  });

export function parseFolders(text: string): FolderEntry[] {
  const v: unknown = JSON.parse(text);
  const list =
    typeof v === "object" && v !== null
      ? (v as { folders?: unknown }).folders
      : undefined;
  if (!Array.isArray(list)) return [];
  return list.flatMap((f): FolderEntry[] => {
    if (typeof f !== "object" || f === null || !isStr((f as FolderEntry).id))
      return [];
    const order = (f as FolderEntry).order;
    return [
      {
        id: (f as FolderEntry).id,
        ...(typeof order === "number" && Number.isFinite(order)
          ? { order }
          : {}),
      },
    ];
  });
}

const TIME = /^[0-9A-Za-z:.+ -]{0,40}$/;

/**
 * A note payload that is safe to turn into a file: the title is one line (a line break would add a frontmatter key of the sender's
 * choosing) and the times are times. The text is the sender's own and stays as it is.
 */
export function cleanNotePayload(p: NotePayload): NotePayload {
  return {
    ...p,
    title: p.title.replace(/\s*[\r\n]+\s*/g, " "),
    createdAt: TIME.test(p.createdAt) ? p.createdAt : "",
    updatedAt: TIME.test(p.updatedAt) ? p.updatedAt : "",
  };
}

/** What a payload reads back as after it was written to a note file and read again (the file format trims and unquotes some fields). */
function noteRoundTrip(p: NotePayload): string {
  const { item, trashed } = payloadToItem("x", cleanNotePayload(p));
  return itemToPayload(parseNoteFile(serializeItem(item)), trashed);
}

/** `payload` in its normal form: what a device writes and reads back. Text that does not parse is left as it is. */
export function normalizePayload(kind: DocKind, payload: string): string {
  try {
    switch (kind) {
      case "note": {
        const p = parseNotePayload(payload);
        return p ? noteRoundTrip(p) : payload;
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
