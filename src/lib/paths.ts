// Path helpers. Paths here use "/" (Windows accepts it too), so one that came from the OS with "\" is
// run through joinPath first.

/** Joins parts with "/", turning "\" into "/" and dropping doubled and trailing slashes. */
export function joinPath(...parts: string[]): string {
  return parts
    .join("/")
    .replace(/\\/g, "/")
    .replace(/\/+/g, "/")
    .replace(/\/$/, "");
}

/** `absolute` relative to `root`, with no leading slash; unchanged when it is not inside `root`. */
export function relativePath(root: string, absolute: string): string {
  const base = joinPath(root);
  const abs = joinPath(absolute);
  return abs.startsWith(`${base}/`) ? abs.slice(base.length + 1) : abs;
}

/** A path as the OS writes it, for the clipboard or a message: a Windows path (a drive letter first) gets back its "\\". */
export const nativePath = (path: string) =>
  /^[A-Za-z]:/.test(path) ? path.replace(/\//g, "\\") : path;

/** The last part of a path, which must already use "/". */
export const fileName = (path: string) => path.slice(path.lastIndexOf("/") + 1);

/** The folder part of a "/" path, or null for a top-level one. */
export const dirOf = (path: string): string | null =>
  path.includes("/") ? path.slice(0, path.lastIndexOf("/")) : null;

/**
 * What two file or folder names (or whole paths) are compared by when the question is "is this the same file, or is the name taken":
 * lower case, because Windows and macOS ignore case, and NFC, because APFS ignores the NFC/NFD difference (a name typed in Finder
 * is NFD, the same name made on Windows or by Graphene is NFC). Only for comparing: never write, store or show a key as a name.
 */
export const nameKey = (name: string): string =>
  name.normalize("NFC").toLowerCase();

/** The lower-case extension of a file name without its dot, or "" when it has none. */
export function extOf(name: string): string {
  const dot = name.lastIndexOf(".");
  return dot < 0 ? "" : name.slice(dot + 1).toLowerCase();
}
