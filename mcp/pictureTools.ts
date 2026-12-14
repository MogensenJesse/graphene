// Pictures in a vault: the files in <vault>/attachments that notes link as ![](../attachments/x.png) (src/lib/vault/attachments.ts). An assistant
// reads one by its file name and adds one as base64 bytes; never by a path, so it cannot pull a file from outside the vault into it.
import { mkdir, readFile, rename, stat, writeFile } from "node:fs/promises";
import { nanoid } from "nanoid";
import { joinPath } from "../src/lib/paths";
import {
  ATTACH_DIR,
  attachmentLink,
  mimeOf,
} from "../src/lib/vault/attachments";
import { appendToNote, findNote } from "./noteTools";
import { requireVault } from "./vault";

/**
 * The biggest picture taken or given, in bytes. Sync skips a picture over about 6 MB (MAX_IMAGE in src/lib/sync/engine.ts), so a picture
 * added here always syncs. ponytail: the app scales a picture over 2000 px down when it saves one; there is no canvas here, so a picture
 * is stored as it came.
 */
export const MAX_PICTURE_BYTES = 5_000_000;

const KINDS = ["png", "jpg", "gif", "webp"] as const;
type Kind = (typeof KINDS)[number];

/** What the first bytes say a picture is: only these four are kept (an SVG is text that can carry a script, so it is not). */
function sniff(b: Buffer): Kind | null {
  if (b.length < 12) return null;
  if (b.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10])))
    return "png";
  if (b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return "jpg";
  if (b.subarray(0, 4).toString("latin1") === "GIF8") return "gif";
  if (
    b.subarray(0, 4).toString("latin1") === "RIFF" &&
    b.subarray(8, 12).toString("latin1") === "WEBP"
  )
    return "webp";
  return null;
}

/** Base64 text (a `data:image/png;base64,` front is fine) as bytes; refuses text that is not base64 instead of decoding it loosely. */
function decode(data: string): Buffer {
  const text = data.replace(/^data:[^,]*,/, "").replace(/\s+/g, "");
  if (!/^[A-Za-z0-9+/]+={0,2}$/.test(text))
    throw new Error("data must be the picture's bytes as base64 text.");
  if (text.length > Math.ceil((MAX_PICTURE_BYTES * 4) / 3) + 4)
    throw new Error(
      `The picture is over ${MAX_PICTURE_BYTES / 1_000_000} MB, which is more than Graphene syncs.`,
    );
  return Buffer.from(text, "base64");
}

/** Saves the bytes in attachments/ under a new name, through a temp file so a crash leaves no half picture. Returns the file name. */
async function save(vault: string, bytes: Buffer, kind: Kind): Promise<string> {
  await requireVault(vault);
  const dir = joinPath(vault, ATTACH_DIR);
  await mkdir(dir, { recursive: true });
  const file = `${nanoid(10)}.${kind}`;
  const temp = joinPath(dir, `.${file}.tmp`);
  await writeFile(temp, bytes);
  await rename(temp, joinPath(dir, file));
  return file;
}

/** Adds a picture; with `note`, a link to it goes at the end of that note (the "../" count of its folder is the app's). */
export async function addPicture(
  vault: string,
  { data, note, alt = "" }: { data: string; note?: string; alt?: string },
) {
  const bytes = decode(data);
  const kind = sniff(bytes);
  if (!kind) throw new Error("That is not a PNG, JPEG, GIF or WebP picture.");
  // The note first: a wrong id must not leave a picture nobody links
  const target = note ? (await findNote(vault, note)).item : null;
  const file = await save(vault, bytes, kind);
  const label = alt.replace(/[[\]]/g, " ").replace(/\s+/g, " ").trim();
  const markdown = `![${label}](${attachmentLink(target?.folderId ?? null, file)})`;
  if (note && target) await appendToNote(vault, { id: note, text: markdown });
  return { file, bytes: bytes.length, markdown, note: note ?? null };
}

/** The file name in what the assistant gave: a bare name, or the link as a note has it ("../attachments/x.png"). */
function pictureName(given: string): string {
  let name = given.trim().split(/[\\/]/).pop() ?? "";
  name = name.replace(/[?#].*$/, "");
  try {
    name = decodeURIComponent(name);
  } catch {
    // keep the name as written
  }
  if (!name || name.startsWith(".") || /[\\/]/.test(name))
    throw new Error(`"${given}" is not a picture's file name.`);
  return name;
}

export async function readPicture(vault: string, { file }: { file: string }) {
  const name = pictureName(file);
  const mimeType = mimeOf(name);
  if (!/^image\/(png|jpeg|gif|webp)$/.test(mimeType))
    throw new Error("Only PNG, JPEG, GIF and WebP pictures can be shown.");
  const path = joinPath(vault, ATTACH_DIR, name);
  let size: number;
  try {
    size = (await stat(path)).size;
  } catch {
    throw new Error(
      `There is no picture "${name}" in this vault. The names are in the links of read_note.`,
    );
  }
  if (size > MAX_PICTURE_BYTES)
    throw new Error(
      `The picture is ${(size / 1_000_000).toFixed(1)} MB, too big to hand over.`,
    );
  return {
    file: name,
    mimeType,
    bytes: size,
    data: (await readFile(path)).toString("base64"),
  };
}
