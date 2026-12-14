import type { Item } from "../types";
import { COLOR_KEYS, type ColorKey } from "./tasks/taskStore";

// Items — YAML frontmatter + markdown body, always stored as .md

/** The keys Graphene reads and writes itself; every other frontmatter line is kept as it is, in `Item.extra`. */
const KNOWN_KEYS = new Set([
  "id",
  "title",
  "folderId",
  "createdAt",
  "updatedAt",
  "order",
]);

/**
 * Whether a frontmatter line is kept in `Item.extra`: one line, not blank, not a fence (`---` ends the frontmatter) and not a known
 * key (written again after the real one, it would win when the file is read). The Rust scan (`is_extra_line` in vault_scan.rs)
 * says the same, and the sync payload is cleaned with this, since its lines come from another device.
 */
export function isExtraLine(line: string): boolean {
  if (/[\r\n]/.test(line) || line.trim() === "" || line.startsWith("---"))
    return false;
  const colon = line.indexOf(":");
  return colon < 1 || !KNOWN_KEYS.has(line.slice(0, colon).trim());
}

// A note's colour is one frontmatter line, `color: red`. It is none of Graphene's own keys, so it travels in `Item.extra` like
// any other line: the scan, the sync payload and the MCP server keep it, and an older build writes it back as it is.
const COLOR_LINE = /^color\s*:\s*(.*?)\s*$/i;

/** The colour a note's `color:` line names, when it is one of the six; any other value is not shown (and not touched). */
export function noteColor(item: Pick<Item, "extra">): ColorKey | null {
  for (const line of item.extra ?? []) {
    const value = COLOR_LINE.exec(line)?.[1].toLowerCase();
    const key = COLOR_KEYS.find((k) => k === value);
    if (key) return key;
  }
  return null;
}

/**
 * `extra` with its `color:` lines replaced by the one for `color` (none for null): the other lines stay as they are, and a nested
 * line (`  color: x` under another key) is not a colour line. Undefined when nothing is left, as a parsed file has it.
 */
export function withColor(
  extra: string[] | undefined,
  color: ColorKey | null,
): string[] | undefined {
  const rest = (extra ?? []).filter((line) => !COLOR_LINE.test(line));
  const lines = color ? [...rest, `color: ${color}`] : rest;
  return lines.length ? lines : undefined;
}

/**
 * Minimal YAML frontmatter parser — handles scalar key:value pairs only.
 * Values are not type-coerced beyond stripping surrounding quotes. A line that is no known key (a list item under `tags:`
 * included) goes to `extra` untouched.
 */
function parseYamlFrontmatter(block: string): {
  meta: Record<string, string>;
  extra: string[];
} {
  const result: Record<string, string> = {};
  const extra: string[] = [];
  for (const line of block.split("\n")) {
    if (isExtraLine(line)) {
      extra.push(line);
      continue;
    }
    const colonIdx = line.indexOf(":");
    if (colonIdx < 1) continue;
    const key = line.slice(0, colonIdx).trim();
    let value = line.slice(colonIdx + 1).trim();
    if (
      (value.startsWith('"') && value.endsWith('"')) ||
      (value.startsWith("'") && value.endsWith("'"))
    ) {
      value = value.slice(1, -1);
    }
    if (key) result[key] = value;
  }
  return { meta: result, extra };
}

export function parseNoteFile(raw: string): Item {
  const withoutBom = raw.startsWith("﻿") ? raw.slice(1) : raw;
  // A CRLF file (an external Windows editor, git autocrlf) must parse like an LF one, or it has no id and vanishes
  const text = withoutBom.replace(/\r\n/g, "\n");
  const fenceEnd = text.indexOf("\n---", 4);
  if (text.startsWith("---\n") && fenceEnd !== -1) {
    const frontmatterBlock = text.slice(4, fenceEnd);
    const body = text.slice(fenceEnd + 4).replace(/^\n/, "");
    const { meta, extra } = parseYamlFrontmatter(frontmatterBlock);
    const order = meta.order ? Number(meta.order) : Number.NaN;
    return {
      id: meta.id ?? "",
      title: meta.title ?? "",
      folderId:
        meta.folderId && meta.folderId !== "null" ? meta.folderId : null,
      createdAt: meta.createdAt ?? new Date().toISOString(),
      updatedAt: meta.updatedAt ?? new Date().toISOString(),
      ...(Number.isFinite(order) ? { order } : {}),
      ...(extra.length ? { extra } : {}),
      body,
    };
  }
  // Fallback: no frontmatter — treat whole file as body
  return {
    id: "",
    title: "",
    folderId: null,
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
    body: text,
  };
}

export function serializeItem(item: Item): string {
  const folderLine =
    item.folderId !== null ? `folderId: ${item.folderId}` : "folderId: null";
  return [
    "---",
    `id: ${item.id}`,
    `title: ${item.title}`,
    folderLine,
    `createdAt: ${item.createdAt}`,
    `updatedAt: ${item.updatedAt}`,
    ...(item.order !== undefined ? [`order: ${item.order}`] : []),
    ...(item.extra ?? []),
    "---",
    item.body,
  ].join("\n");
}

// Code blocks

/** Extensions of code files that can be dropped in. */
export const CODE_EXTS = new Set(["js", "ts", "css", "scss", "html", "sh"]);

/** Wrap code in a fenced block whose fence is longer than any backtick run inside the code. */
export function fence(code: string, lang: string): string {
  const longest = Math.max(
    2,
    ...(code.match(/^`+/gm) ?? []).map((run) => run.length),
  );
  const ticks = "`".repeat(longest + 1);
  const text = code.replace(/\r\n/g, "\n").replace(/\n$/, "");
  return `${ticks}${lang}\n${text}\n${ticks}`;
}
