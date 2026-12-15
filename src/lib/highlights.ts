// The CSS Custom Highlight API paints the find matches and the word a search result opened (see ::highlight in _FindBar.scss). WebKit has
// it from Safari 17.2, so a Mac before macOS 14.2 and an iPhone before iOS 17.2 do not: there the marks are simply not painted (the find
// bar still counts and scrolls), where an unguarded call would throw and take the note's view down with it.
const supported = () =>
  typeof CSS !== "undefined" &&
  "highlights" in CSS &&
  typeof Highlight === "function";

/** Paints `ranges` under `name`; nothing happens where the system cannot. */
export function paintHighlight(name: string, ...ranges: Range[]): void {
  if (supported()) CSS.highlights.set(name, new Highlight(...ranges));
}

/** Takes the paint of `name` away. */
export function clearHighlight(name: string): void {
  if (supported()) CSS.highlights.delete(name);
}
