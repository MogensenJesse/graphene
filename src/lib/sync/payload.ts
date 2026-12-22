// What a synced doc's `payload` text is, and its normal form. A note is JSON with the fields of an Item (plus whether it is in the
// trash); the task docs are the very text of `.tasks/<list>.json` and `.tasks/index.json`; the folder list is JSON. The normal form
// is what a device gets by reading a payload and writing it out again, which is what makes "did this change?" a text comparison.
// A note's `folderId` and the entries of the folder list use folder ids (folderIds.ts); a `folderId` that is a path, and a list entry with
// no `name`, are the format of before ids and are still read.
import type { Item } from "../../types";
import { isExtraLine, parseNoteFile, serializeItem } from "../fileFormat";
import {
  parseIndex,
  parseTasks,
  serializeIndex,
  serializeTasks,
} from "../tasks/taskStore";
import { byCodeUnit, isStr } from "../utils";
import { ownImagesIn } from "../vault/attachments";
import type { DocKind } from "./types";

/** What a scope id may look like where it is a file name or comes from another device: the server's ids are UUIDs, and nothing else gets near the disk. */
export const SAFE_SCOPE = /^[A-Za-z0-9-]{1,64}$/;

export interface NotePayload {
  title: string;
  folderId: string | null;
  body: string;
  createdAt: string;
  updatedAt: string;
  order?: number;
  /** The note's other frontmatter lines (`Item.extra`), so another device keeps them too. */
  extra?: string[];
  /** In the vault's trash. The note's id is the doc's id, so it is not in here. */
  trashed?: boolean;
}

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
    ...(p.extra?.length ? { extra: p.extra } : {}),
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
    const extra = Array.isArray(r.extra) ? r.extra.filter(isStr) : [];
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
      ...(extra.length ? { extra } : {}),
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
    extra: item.extra,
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
      ...(p.extra ? { extra: p.extra } : {}),
    },
    trashed: p.trashed === true,
  };
}

/**
 * A folder as a doc holds it, and the folders of a scan (there `id` is the path and there is no name). In a doc an entry with a
 * `name` has an id of its own (see folderIds.ts), the folder's name and its parent's id (null at the root); one without is no folder
 * (the entries of a scan have none: their `id` is the path). `order` is its rank when it has one.
 */
export interface FolderEntry {
  id: string;
  name?: string;
  parent?: string | null;
  order?: number;
  /** The scope of the share this folder is, written by the device that set it up, so the account's other devices can set it up by themselves. */
  share?: string;
}

/** The folder list, sorted by id so that two devices with the same folders write the same text. */
export const foldersJson = (folders: FolderEntry[]): string =>
  JSON.stringify({
    v: folders.some((f) => f.name !== undefined) ? 2 : 1,
    folders: [...folders]
      .sort((a, b) => byCodeUnit(a.id, b.id))
      .map((f) => ({
        id: f.id,
        ...(f.name !== undefined
          ? {
              name: f.name,
              parent: f.parent ?? null,
              ...(f.share !== undefined ? { share: f.share } : {}),
            }
          : {}),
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
    const { id, name, parent, order, share } = f as FolderEntry;
    return [
      {
        id,
        ...(isStr(name) ? { name, parent: isStr(parent) ? parent : null } : {}),
        ...(isStr(name) && isStr(share) && SAFE_SCOPE.test(share)
          ? { share }
          : {}),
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
 * choosing), the times are times, and the extra lines are lines `isExtraLine` accepts (one that names `id` or ends the frontmatter
 * would change the note). The text is the sender's own and stays as it is.
 */
export function cleanNotePayload(p: NotePayload): NotePayload {
  const { extra, ...rest } = p;
  const lines = extra?.filter(isExtraLine) ?? [];
  return {
    ...rest,
    title: p.title.replace(/\s*[\r\n]+\s*/g, " "),
    createdAt: TIME.test(p.createdAt) ? p.createdAt : "",
    updatedAt: TIME.test(p.updatedAt) ? p.updatedAt : "",
    ...(lines.length ? { extra: lines } : {}),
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
      case "meta": {
        const m = parseMeta(payload);
        return m ? metaJson(m) : payload;
      }
    }
  } catch {
    return payload;
  }
}

/** The id of the one doc that says what a share is when it is neither a folder nor a task list (kind "meta"). */
export const META_ID = "meta";

/**
 * What a share of one note says about itself: which note, and, for the owner's other devices, the folder they had it in (their folder id)
 * and the vault it is from (its scope).
 */
export interface ShareMeta {
  type: "note";
  note: string;
  folder?: string;
  vault?: string;
}

export const metaJson = (m: ShareMeta): string =>
  JSON.stringify({
    v: 1,
    type: m.type,
    note: m.note,
    ...(m.folder !== undefined ? { folder: m.folder } : {}),
    ...(m.vault !== undefined ? { vault: m.vault } : {}),
  });

/** A share's sign from its text, or null when it is not one (nothing from another device is trusted: the ids are checked). */
export function parseMeta(text: string): ShareMeta | null {
  try {
    const v = JSON.parse(text) as Record<string, unknown> | null;
    if (
      v?.type !== "note" ||
      !isStr(v.note) ||
      !/^[A-Za-z0-9_-]{1,64}$/.test(v.note)
    )
      return null;
    return {
      type: "note",
      note: v.note,
      ...(isStr(v.folder) && /^f~[A-Za-z0-9_-]{8,}$/.test(v.folder)
        ? { folder: v.folder }
        : {}),
      ...(isStr(v.vault) && /^[A-Za-z0-9_-]{1,64}$/.test(v.vault)
        ? { vault: v.vault }
        : {}),
    };
  } catch {
    return null;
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
