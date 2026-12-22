// Pasted and dropped images are copied into <vault>/attachments/ and linked from the note by a
// path relative to the note ("../attachments/x.png"), which other markdown editors resolve too.
// The pure parts live here; reading and writing files is in attachmentStore.ts.
import { extOf, joinPath } from "../paths";

/** The folder at the vault root that holds the images. The folder tree hides it and refuses the name. */
export const ATTACH_DIR = "attachments";

const MIME_BY_EXT: Record<string, string> = {
  png: "image/png",
  jpg: "image/jpeg",
  jpeg: "image/jpeg",
  gif: "image/gif",
  webp: "image/webp",
  svg: "image/svg+xml",
};

/** The extension a pasted image of this type is saved with, or null when it is not one we keep. */
export function extForMime(mime: string): string | null {
  return (
    Object.entries(MIME_BY_EXT).find(
      ([ext, m]) => m === mime && ext !== "jpeg",
    )?.[0] ?? null
  );
}

export const isImagePath = (path: string) => extOf(path) in MIME_BY_EXT;

/** A pasted or dropped picture longer than this on its longer side is scaled down when it is saved. */
export const MAX_IMAGE_SIDE = 2000;

/** Whether the bytes are a WebP or PNG that moves: a scaled-down copy would keep only its first frame. */
export function isAnimated(bytes: Uint8Array): boolean {
  const text = (at: number) => String.fromCharCode(...bytes.slice(at, at + 4));
  // WebP: the extended header's flags say it
  if (text(0) === "RIFF" && text(8) === "WEBP")
    return text(12) === "VP8X" && (bytes[20] & 0x02) !== 0;
  // PNG: an acTL chunk comes before the picture data. A chunk is its length, its name, its data and a checksum
  if (text(1) !== "PNG\r") return false;
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  for (let at = 8; at + 8 <= bytes.length; at += 12 + view.getUint32(at)) {
    if (text(at + 4) === "acTL") return true;
    if (text(at + 4) === "IDAT") return false;
  }
  return false;
}

/**
 * The type a scaled-down copy is encoded as, or null when the picture is left as it is: the stills
 * (PNG stays PNG, so transparency stays) are re-encoded in their own type; a GIF may be animated and
 * an SVG is vector, so neither is ever touched (nor is an animated WebP or PNG: `isAnimated`).
 */
export function reencodeMime(ext: string): string | null {
  const e = ext.toLowerCase();
  return e === "png" || e === "jpg" || e === "jpeg" || e === "webp"
    ? MIME_BY_EXT[e]
    : null;
}

/** The size of a `w` x `h` picture scaled down to fit `max` on its longer side, aspect kept; never larger. */
export function fitWithin(
  w: number,
  h: number,
  max: number,
): { width: number; height: number } {
  const scale = Math.min(1, max / Math.max(w, h));
  if (scale === 1) return { width: w, height: h };
  return {
    width: Math.max(1, Math.round(w * scale)),
    height: Math.max(1, Math.round(h * scale)),
  };
}

export const mimeOf = (name: string) =>
  MIME_BY_EXT[extOf(name)] ?? "application/octet-stream";

/** Whether a new or renamed folder may use this name: not "attachments" at the vault root. */
export const isReservedFolderName = (name: string, parentId: string | null) =>
  parentId === null && name.trim().toLowerCase() === ATTACH_DIR;

// What saveImage names a file: 10 characters from nanoid's alphabet, then the extension
const OWN_NAME = /^[\w-]{10}\.\w+$/;

/** Whether a file in attachments/ is a picture Graphene saved itself, by its name. */
export const isOwnImage = (name: string) =>
  OWN_NAME.test(name) && isImagePath(name);

/**
 * The files in attachments/ that are safe to delete: pictures Graphene saved itself whose name no
 * note mentions. Looking for the bare name (not just a ![](...) link) keeps reference-style links,
 * wiki embeds and links inside code blocks working. ponytail: a hand-made 10-character name such as
 * "screenshot.png" also counts as ours.
 */
export function unusedImages(files: string[], notesText: string): string[] {
  const text = notesText.toLowerCase();
  return files.filter((f) => isOwnImage(f) && !text.includes(f.toLowerCase()));
}

/**
 * The pictures Graphene saved itself that a note's text links in attachments/, by file name, once each. What one note leaves behind
 * when it is deleted for good: only these are looked at for a sweep (`unusedImages` decides whether another note still uses one).
 * ponytail: a picture named only by a bare wiki embed is not listed, and waits for the sweep that Empty trash runs.
 */
export function ownImagesIn(text: string): string[] {
  const names = new Set<string>();
  for (const m of text.matchAll(/attachments\/([^/?#)\s"'<>]+)/gi)) {
    let name = m[1];
    try {
      name = decodeURIComponent(name);
    } catch {
      // keep the name as written
    }
    if (isOwnImage(name)) names.add(name);
  }
  return [...names];
}

// How many folders deep a note sits: the number of "../" it takes to get back to the vault root
const depth = (folderId: string | null) =>
  folderId ? folderId.split("/").length : 0;

/** The link a note in `folderId` uses for the image `file`. */
export function attachmentLink(folderId: string | null, file: string): string {
  return `${"../".repeat(depth(folderId))}${ATTACH_DIR}/${file}`;
}

/**
 * The file an image link in a note points at, or null when it is not one of ours (a web address, or
 * a path that does not go through attachments/). Only the file name counts, so a link whose "../"
 * count is out of date (after a move or a restore) still shows its image.
 */
export function resolveAttachment(
  vaultPath: string,
  src: string,
): string | null {
  if (/^[a-z][a-z0-9+.-]*:/i.test(src)) return null;
  const m = /(?:^|\/)attachments\/([^/?#]+)$/.exec(src);
  if (!m) return null;
  let name = m[1];
  try {
    name = decodeURIComponent(name);
  } catch {
    // keep the name as written
  }
  return joinPath(vaultPath, ATTACH_DIR, name);
}

/**
 * Rewrites the "../" count of the attachment links in `body` when its note moves from one folder to
 * another. ponytail: also rewrites such a link inside a code block.
 */
export function relinkAttachments(
  body: string,
  from: string | null,
  to: string | null,
): string {
  if (depth(from) === depth(to)) return body;
  return body.replace(
    /\]\((?:\.\.\/)*attachments\//g,
    `](${"../".repeat(depth(to))}${ATTACH_DIR}/`,
  );
}
