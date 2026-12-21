// Where a note's reading view is scrolled to, handed to the editor that Edit opens next, so the text stays where it was. The rendered
// blocks say where they stand in the note's text: data-at="start:end" (lib/markdown/rehypeSourceOffsets).

interface Position {
  id: string;
  at: number;
}

let source: (() => Position | null) | null = null;
let kept: Position | null = null;

/** The offset in the note's text of the line at the top of `scroller` (the reading view), or null when no block can tell. */
export function offsetAtTop(scroller: HTMLElement): number | null {
  if (scroller.scrollTop <= 0) return 0;
  const line = scroller.getBoundingClientRect().top;
  let best: { start: number; end: number; f: number } | null = null;
  for (const el of scroller.querySelectorAll<HTMLElement>("[data-at]")) {
    const [start, end] = (el.dataset.at ?? "").split(":").map(Number);
    if (!(end >= start)) continue;
    const r = el.getBoundingClientRect();
    if (r.height === 0) continue; // inside a folded section
    // The first block below the line is where the text is when the line is in a gap between blocks
    if (r.top > line) return best ? at(best) : start;
    // The last block that holds the line is the innermost: a paragraph in an item in a list
    if (r.bottom > line) best = { start, end, f: (line - r.top) / r.height };
  }
  return best ? at(best) : null;
}

const at = (b: { start: number; end: number; f: number }) =>
  Math.round(b.start + b.f * (b.end - b.start));

/** The reading view of note `id` says where it is scrolled to, for as long as it is on screen. Returns the way to stop. */
export function provideReadingPosition(
  id: string,
  scroller: () => HTMLElement | null,
): () => void {
  const read = () => {
    const el = scroller();
    const pos = el ? offsetAtTop(el) : null;
    return pos === null ? null : { id, at: pos };
  };
  source = read;
  return () => {
    if (source === read) source = null;
  };
}

/** Edit was pressed: remember where the reading view is (nothing, when no reading view is on screen). */
export function keepReadingPosition(): void {
  kept = source?.() ?? null;
}

/** The editor of note `id` opens: where its text starts being shown, once. Null when Edit did not come from that note's reading view. */
export function takeReadingPosition(id: string): number | null {
  const pos = kept;
  kept = null;
  return pos?.id === id ? pos.at : null;
}
