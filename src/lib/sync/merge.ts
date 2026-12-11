// Three-way merges: what both devices changed since the revision they last had in common (`base`), without any clock. Pure.
//   - A field changed on one side is taken; changed on both, the local one wins (the device being used), except `updatedAt`, the later.
//   - Records with ids (tasks, steps, lists, groups, folders) merge one by one; one removed on either side stays removed (delete wins).
//   - Note text merges by line, and by word inside the lines both sides changed; when both changed the same words the local text
//     is kept and the other side's becomes a copy.
import { diff3Merge } from "node-diff3";
import {
  type NotePayload,
  normalizePayload,
  noteJson,
  parseNotePayload,
} from "./payload";
import type { DocKind } from "./types";

type Rec = { id: string };

const same = (a: unknown, b: unknown): boolean =>
  a === b || JSON.stringify(a) === JSON.stringify(b);

const isRecList = (v: unknown): v is Rec[] =>
  Array.isArray(v) &&
  v.every((x) => typeof x === "object" && x !== null && "id" in x);

/** A record changed on both sides, field by field. A list of records (a task's steps) merges by id. */
export function mergeRecord<T extends object>(base: T | null, l: T, r: T): T {
  const out: Record<string, unknown> = {};
  const keys = new Set([...Object.keys(l), ...Object.keys(r)]);
  for (const k of keys) {
    const lv = (l as Record<string, unknown>)[k];
    const rv = (r as Record<string, unknown>)[k];
    const bv = (base as Record<string, unknown> | null)?.[k];
    let v: unknown;
    if (same(lv, rv)) v = lv;
    else if (same(lv, bv)) v = rv;
    else if (same(rv, bv)) v = lv;
    else if (
      k === "updatedAt" &&
      typeof lv === "string" &&
      typeof rv === "string"
    )
      v = lv.localeCompare(rv) >= 0 ? lv : rv; // ISO times sort as text
    else if (isRecList(lv) && isRecList(rv))
      v = mergeById(isRecList(bv) ? bv : null, lv, rv);
    else v = lv;
    if (v !== undefined) out[k] = v;
  }
  return out as T;
}

/** Two lists of records with ids, merged against their base (null when it is not known: then nothing counts as removed). */
export function mergeById<T extends Rec>(
  base: T[] | null,
  local: T[],
  remote: T[],
): T[] {
  const b = new Map((base ?? []).map((x) => [x.id, x]));
  const r = new Map(remote.map((x) => [x.id, x]));
  const out: T[] = [];
  const inLocal = new Set<string>();
  for (const l of local) {
    inLocal.add(l.id);
    const theirs = r.get(l.id);
    const was = b.get(l.id) ?? null;
    if (theirs) out.push(mergeRecord(was, l, theirs));
    else if (!was) out.push(l); // added here
    // else it was removed there
  }
  for (const theirs of remote)
    if (!inLocal.has(theirs.id) && !b.has(theirs.id)) out.push(theirs); // added there; one in `b` was removed here
  return out;
}

/** Lines past this are not merged (a diff of two huge texts is slow): the clash becomes a copy. */
const MAX_MERGE_LINES = 20000;

/** Words past this in one clashing hunk are not merged either (a diff of two huge paragraphs is slow). */
const MAX_MERGE_WORDS = 5000;

/**
 * One hunk of lines that both sides changed, merged again by words (the words and the white space between them, so spacing
 * is merged too): two people editing different words of one paragraph both keep their edit. Null when they changed the same
 * words, or when the hunk is too big to diff.
 */
function mergeWords(a: string[], o: string[], b: string[]): string[] | null {
  const [wa, wo, wb] = [a, o, b].map((lines) =>
    lines.join("\n").split(/(\s+)/),
  );
  if (Math.max(wa.length, wo.length, wb.length) > MAX_MERGE_WORDS) return null;
  const parts = diff3Merge(wa, wo, wb, { excludeFalseConflicts: true });
  if (parts.some((p) => p.conflict)) return null;
  return parts
    .flatMap((p) => p.ok ?? [])
    .join("")
    .split("\n");
}

/** The text merged, or null when both sides changed the same words (or there is no base to compare with). */
export function mergeText(
  base: string | null,
  local: string,
  remote: string,
): string | null {
  if (local === remote) return local;
  if (base !== null) {
    if (local === base) return remote;
    if (remote === base) return local;
  }
  if (base === null) return null;
  const [a, o, b] = [local, base, remote].map((t) => t.split("\n"));
  if (Math.max(a.length, o.length, b.length) > MAX_MERGE_LINES) return null;
  const merged: string[][] = [];
  for (const p of diff3Merge(a, o, b, { excludeFalseConflicts: true })) {
    const lines =
      p.ok ??
      (p.conflict && mergeWords(p.conflict.a, p.conflict.o, p.conflict.b));
    if (!lines) return null;
    merged.push(lines);
  }
  return merged.flat().join("\n");
}

const COPY_SUFFIX = " (conflict copy)";

// A note's fields without its text
const fieldsOf = (p: NotePayload) => ({
  title: p.title,
  folderId: p.folderId,
  createdAt: p.createdAt,
  updatedAt: p.updatedAt,
  order: p.order,
  extra: p.extra,
  trashed: p.trashed,
});

export function mergeNote(
  base: NotePayload | null,
  local: NotePayload,
  remote: NotePayload,
): { merged: NotePayload; copy: NotePayload | null } {
  const fields = mergeRecord(
    base ? fieldsOf(base) : null,
    fieldsOf(local),
    fieldsOf(remote),
  );
  const text = mergeText(base?.body ?? null, local.body, remote.body);
  const merged: NotePayload = { ...fields, body: text ?? local.body };
  const copy: NotePayload | null =
    text === null
      ? {
          title: `${fields.title}${COPY_SUFFIX}`,
          folderId: fields.folderId,
          body: remote.body,
          createdAt: fields.updatedAt,
          updatedAt: fields.updatedAt,
          ...(fields.trashed ? { trashed: true } : {}),
        }
      : null;
  return { merged, copy };
}

const parseJson = (text: string | null): unknown => {
  try {
    return text === null ? null : JSON.parse(text);
  } catch {
    return null;
  }
};

/** What a clash of one doc becomes: the merged payload, and the notes (payloads) to add beside it. */
export function mergeDoc(
  kind: DocKind,
  base: string | null,
  local: string,
  remote: string,
): { payload: string; copies: string[] } {
  if (kind === "note") {
    const l = parseNotePayload(local);
    const r = parseNotePayload(remote);
    // One that is not a note payload cannot be merged: keep this device's text and offer nothing
    if (!l || !r) return { payload: local, copies: [] };
    const { merged, copy } = mergeNote(
      base === null ? null : parseNotePayload(base),
      l,
      r,
    );
    return {
      payload: noteJson(merged),
      copies: copy ? [noteJson(copy)] : [],
    };
  }
  // The JSON docs: a list of records under one key ("tasks", "lists" and "groups", "folders"), the rest of the file as a record
  const l = parseJson(local);
  const r = parseJson(remote);
  if (
    typeof l !== "object" ||
    l === null ||
    typeof r !== "object" ||
    r === null
  )
    return { payload: local, copies: [] };
  const b = parseJson(base);
  const merged = mergeRecord(
    typeof b === "object" ? (b as object | null) : null,
    l,
    r,
  );
  return {
    payload: normalizePayload(kind, JSON.stringify(merged)),
    copies: [],
  };
}
