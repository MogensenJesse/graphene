import {
  type RefObject,
  useCallback,
  useEffect,
  useRef,
  useState,
} from "react";
import { clearHighlight, paintHighlight } from "../lib/highlights";
import type { TaskFind } from "../lib/search";

// Find in note (Ctrl+F). The read view paints its matches with the CSS Custom Highlight API, which
// leaves React's DOM alone; the editor selects the current match in its textarea.

const MAX_MATCHES = 2000;

export interface Finder {
  count: number;
  /** The current match, 0-based. */
  index: number;
  next: () => void;
  prev: () => void;
}

/**
 * The open state and search text of a find bar. `signal` goes up each time Ctrl+F is pressed:
 * the bar opens on a change (never just because the view was created with some signal already).
 */
export function useFindState(signal: number) {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const seen = useRef(signal);
  useEffect(() => {
    if (signal === seen.current) return;
    seen.current = signal;
    setOpen(true);
  }, [signal]);
  return { open, setOpen, query, setQuery };
}

function useCursor(count: number, query: string) {
  const [index, setIndex] = useState(0);
  // biome-ignore lint/correctness/useExhaustiveDependencies: start from the first match whenever the search text changes
  useEffect(() => {
    setIndex(0);
  }, [query]);
  const step = useCallback(
    (delta: number) =>
      setIndex((i) =>
        count === 0 ? 0 : (Math.min(i, count - 1) + delta + count) % count,
      ),
    [count],
  );
  return {
    index: count === 0 ? 0 : Math.min(index, count - 1),
    next: () => step(1),
    prev: () => step(-1),
  };
}

/** One Range per occurrence of `query` inside a single text node. ponytail: a match split by formatting ("**bo**ld") is not found. */
function findRanges(root: HTMLElement, query: string): Range[] {
  const q = query.toLowerCase();
  const ranges: Range[] = [];
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  for (
    let node = walker.nextNode();
    node && ranges.length < MAX_MATCHES;
    node = walker.nextNode()
  ) {
    const text = (node.nodeValue ?? "").toLowerCase();
    for (
      let at = text.indexOf(q);
      at !== -1 && ranges.length < MAX_MATCHES;
      at = text.indexOf(q, at + q.length)
    ) {
      const range = document.createRange();
      range.setStart(node, at);
      range.setEnd(node, at + q.length);
      ranges.push(range);
    }
  }
  return ranges;
}

/** Find `query` in the rendered note under `rootRef` and highlight it; `content` is the note text, to search again when it changes. */
export function useDomFind(
  rootRef: RefObject<HTMLElement | null>,
  query: string,
  content: string,
): Finder {
  const [ranges, setRanges] = useState<Range[]>([]);
  const { index, next, prev } = useCursor(ranges.length, query);

  // biome-ignore lint/correctness/useExhaustiveDependencies: content is the trigger: the rendered text changed
  useEffect(() => {
    const root = rootRef.current;
    setRanges(root && query ? findRanges(root, query) : []);
  }, [rootRef, query, content]);

  useEffect(() => {
    paintHighlight("find", ...ranges);
    return () => clearHighlight("find");
  }, [ranges]);

  useEffect(() => {
    const range = ranges[index];
    if (!range) return;
    paintHighlight("find-current", range);
    range.startContainer.parentElement?.scrollIntoView({ block: "nearest" });
    return () => clearHighlight("find-current");
  }, [ranges, index]);

  return { count: ranges.length, index, next, prev };
}

/** A word to paint in a note that a search result opened. Each opening makes a new object: it is what tells one from the last. */
export interface SearchMark {
  text: string;
}

// The marks painted already: one is painted once, so coming back to the note (from the editor, or by a click in the sidebar)
// does not paint it again
const painted = new WeakSet<SearchMark>();

/** Runs `off` at the next click or key press (not the one going on now); the function it returns runs it at once. */
function offAtInput(off: () => void): () => void {
  const stop = () => {
    clearTimeout(timer);
    document.removeEventListener("pointerdown", stop, true);
    document.removeEventListener("keydown", stop, true);
    off();
  };
  // After this event: the key press that picked the result must not take the paint off again
  const timer = setTimeout(() => {
    document.addEventListener("pointerdown", stop, true);
    document.addEventListener("keydown", stop, true);
  }, 0);
  return stop;
}

/**
 * Paints every place `mark.text` is in the rendered note under `rootRef` after a search result opened it, scrolls to the first
 * one, and takes the paint off at the next click or key press, or when the note changes. `enabled` is false while the find bar
 * is open: it paints the matches then. ponytail: a match split by formatting ("**bo**ld") is not found, as in the find bar.
 */
export function useSearchMark(
  rootRef: RefObject<HTMLElement | null>,
  mark: SearchMark | null,
  enabled: boolean,
): void {
  useEffect(() => {
    if (!mark || !enabled || painted.has(mark)) return;
    let frame = 0;
    let clear: (() => void) | undefined;
    const paint = (retry: boolean) => {
      const root = rootRef.current;
      const ranges = root ? findRanges(root, mark.text) : [];
      if (ranges.length === 0) {
        // The text may not be drawn yet (the markdown is loaded on demand): once more on the next frame
        if (retry) frame = requestAnimationFrame(() => paint(false));
        return;
      }
      painted.add(mark);
      paintHighlight("search-hit", ...ranges);
      paintHighlight("search-hit-current", ranges[0]);
      ranges[0].startContainer.parentElement?.scrollIntoView({
        block: "center",
      });
      clear = offAtInput(() => {
        clearHighlight("search-hit");
        clearHighlight("search-hit-current");
      });
    };
    paint(true);
    return () => {
      cancelAnimationFrame(frame);
      clear?.();
    };
  }, [rootRef, mark, enabled]);
}

// A found task is lit once: opening the same task again by hand does not light it again
const taskLit = new WeakSet<TaskFind>();

/**
 * A task a search result found: its row in the list is lit and scrolled to, with the word painted in its title when the title has
 * it, until the next click or key press. Its details are not opened. ponytail: a word found in the note or a step cannot show in
 * the row, which has neither: the lit row is all there is.
 */
export function useFoundTask(
  found: (TaskFind & { taskId: string }) | null,
): void {
  useEffect(() => {
    if (!found || taskLit.has(found)) return;
    let frame = 0;
    let clear: (() => void) | undefined;
    const light = (retry: boolean) => {
      const row = document.querySelector<HTMLElement>(
        `.task-row[data-task-id="${CSS.escape(found.taskId)}"]`,
      );
      if (!row) {
        // The list may not be drawn yet (the tasks pane is loaded on demand): once more on the next frame
        if (retry) frame = requestAnimationFrame(() => light(false));
        return;
      }
      taskLit.add(found);
      row.dataset.found = "";
      row.scrollIntoView({ block: "center" });
      const title = row.querySelector<HTMLElement>(".task-row__title");
      const ranges =
        found.field === "title" && title ? findRanges(title, found.text) : [];
      if (ranges.length) {
        paintHighlight("search-hit", ...ranges);
        paintHighlight("search-hit-current", ranges[0]);
      }
      clear = offAtInput(() => {
        delete row.dataset.found;
        clearHighlight("search-hit");
        clearHighlight("search-hit-current");
      });
    };
    light(true);
    return () => {
      cancelAnimationFrame(frame);
      clear?.();
    };
  }, [found]);
}

/** How far down a textarea's content the line of the text at `offset` ends (a hidden copy of the text measures it) */
function lineBottomAt(el: HTMLTextAreaElement, offset: number): number {
  const style = getComputedStyle(el);
  const mirror = document.createElement("div");
  for (const p of [
    "fontFamily",
    "fontSize",
    "fontWeight",
    "fontStyle",
    "fontFeatureSettings",
    "lineHeight",
    "letterSpacing",
    "tabSize",
  ] as const)
    mirror.style[p] = style[p];
  Object.assign(mirror.style, {
    position: "absolute",
    visibility: "hidden",
    // From the textarea, so a code note that does not wrap (lib/markdown/codeWrap) is measured as it is drawn
    whiteSpace: style.whiteSpace,
    overflowWrap: style.overflowWrap,
    boxSizing: "border-box",
    width: `${el.clientWidth}px`,
    padding: style.padding,
  });
  mirror.textContent = `${el.value.slice(0, offset)}​`;
  document.body.appendChild(mirror);
  const bottom = mirror.scrollHeight; // the bottom of the match's line
  mirror.remove();
  return bottom;
}

const lineHeightOf = (el: HTMLTextAreaElement) =>
  Number.parseFloat(getComputedStyle(el).lineHeight) || 20;

/** Scrolls a textarea so the line of the text at `offset` is at its top (the first line: the very top, padding and all). */
export function scrollOffsetToTop(
  el: HTMLTextAreaElement,
  offset: number,
): void {
  const style = getComputedStyle(el);
  const top =
    lineBottomAt(el, offset) -
    lineHeightOf(el) -
    (Number.parseFloat(style.paddingBottom) || 0);
  el.scrollTop = top <= (Number.parseFloat(style.paddingTop) || 0) ? 0 : top;
}

/** Scrolls a textarea so the text at `offset` is in view. */
function scrollToOffset(el: HTMLTextAreaElement, offset: number): void {
  const bottom = lineBottomAt(el, offset);
  const line = lineHeightOf(el);
  if (bottom - line < el.scrollTop || bottom > el.scrollTop + el.clientHeight)
    el.scrollTop = Math.max(0, bottom - el.clientHeight / 2);
}

/** Find `query` in the editor's text and select the current match. `content` is the text, to search again when it changes. */
export function useTextareaFind(
  ref: RefObject<HTMLTextAreaElement | null>,
  query: string,
  content: string,
): Finder {
  const [matches, setMatches] = useState<number[]>([]);
  const { index, next, prev } = useCursor(matches.length, query);
  // The text lower-cased, for as long as the text is the same: typing a longer search word does not copy a big note again
  const lowered = useRef({ text: "", lower: "" });

  // biome-ignore lint/correctness/useExhaustiveDependencies: content is the trigger: the text changed
  useEffect(() => {
    const el = ref.current;
    const found: number[] = [];
    if (!query && lowered.current.text)
      lowered.current = { text: "", lower: "" }; // the bar is closed or empty: keep no copy of the note
    if (el && query) {
      const value = el.value;
      if (lowered.current.text !== value)
        lowered.current = { text: value, lower: value.toLowerCase() };
      const text = lowered.current.lower;
      const q = query.toLowerCase();
      for (
        let at = text.indexOf(q);
        at !== -1 && found.length < MAX_MATCHES;
        at = text.indexOf(q, at + q.length)
      )
        found.push(at);
    }
    // With the bar closed this runs on every keystroke: no matches before and none now is no change, so no second render
    setMatches((prev) =>
      prev.length === 0 && found.length === 0 ? prev : found,
    );
  }, [ref, query, content]);

  useEffect(() => {
    const el = ref.current;
    const at = matches[index];
    // While the user types in the editor itself, their cursor stays where it is
    if (!el || at === undefined || document.activeElement === el) return;
    el.setSelectionRange(at, at + query.length);
    scrollToOffset(el, at);
  }, [ref, matches, index, query]);

  return { count: matches.length, index, next, prev };
}
