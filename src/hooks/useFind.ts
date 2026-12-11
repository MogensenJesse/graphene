import {
  type RefObject,
  useCallback,
  useEffect,
  useRef,
  useState,
} from "react";
import type { TaskFind } from "../lib/search";
import { usePhone } from "./usePhone";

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
export function findRanges(root: HTMLElement, query: string): Range[] {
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
    CSS.highlights.set("find", new Highlight(...ranges));
    return () => {
      CSS.highlights.delete("find");
    };
  }, [ranges]);

  useEffect(() => {
    const range = ranges[index];
    if (!range) return;
    CSS.highlights.set("find-current", new Highlight(range));
    range.startContainer.parentElement?.scrollIntoView({ block: "nearest" });
    return () => {
      CSS.highlights.delete("find-current");
    };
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
    let timer: ReturnType<typeof setTimeout> | undefined;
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
      CSS.highlights.set("search-hit", new Highlight(...ranges));
      CSS.highlights.set("search-hit-current", new Highlight(ranges[0]));
      ranges[0].startContainer.parentElement?.scrollIntoView({
        block: "center",
      });
      const off = () => {
        CSS.highlights.delete("search-hit");
        CSS.highlights.delete("search-hit-current");
        document.removeEventListener("pointerdown", off, true);
        document.removeEventListener("keydown", off, true);
      };
      clear = off;
      // After this event: the key press that picked the result must not take the paint off again
      timer = setTimeout(() => {
        document.addEventListener("pointerdown", off, true);
        document.addEventListener("keydown", off, true);
      }, 0);
    };
    paint(true);
    return () => {
      cancelAnimationFrame(frame);
      clearTimeout(timer);
      clear?.();
    };
  }, [rootRef, mark, enabled]);
}

// A find object is applied once: opening the same task again by hand does not select the word again
const taskFound = new WeakSet<TaskFind>();

/**
 * A task opened from a search result: focuses the field the word was found in and selects it. The first letter typed then goes
 * after the word instead of replacing it; a click or leaving the field ends that. Not on a phone: the focus would raise the keyboard.
 */
export function useTaskFind(
  rootRef: RefObject<HTMLElement | null>,
  find: TaskFind | null,
): void {
  const phone = usePhone();
  useEffect(() => {
    const root = rootRef.current;
    if (!root || !find || phone || taskFound.has(find)) return;
    const f = find.field;
    const field = root.querySelector<HTMLInputElement | HTMLTextAreaElement>(
      f === "title"
        ? ".task-detail__title"
        : f === "note"
          ? ".task-detail__note"
          : `[data-step="${CSS.escape(f.step)}"]`,
    );
    const at = field ? field.value.toLowerCase().indexOf(find.text) : -1;
    if (!field || at < 0) return;
    taskFound.add(find);
    const end = at + find.text.length;
    field.focus({ preventScroll: true });
    field.setSelectionRange(at, end);
    if (field instanceof HTMLTextAreaElement) scrollToOffset(field, at);
    field.scrollIntoView({ block: "nearest" });
    const onKey = (e: Event) => {
      if (!(e instanceof KeyboardEvent)) return;
      if (e.ctrlKey || e.metaKey || e.altKey) return;
      if ([...e.key].length !== 1 && e.key !== "Enter" && e.key !== "Process")
        return;
      field.setSelectionRange(end, end);
      off();
    };
    const off = () => {
      field.removeEventListener("keydown", onKey);
      field.removeEventListener("pointerdown", off);
      field.removeEventListener("blur", off);
    };
    field.addEventListener("keydown", onKey);
    field.addEventListener("pointerdown", off);
    field.addEventListener("blur", off);
    return off;
  }, [rootRef, find, phone]);
}

/** Scrolls a textarea so the text at `offset` is in view. A hidden copy of the text measures where that is. */
function scrollToOffset(el: HTMLTextAreaElement, offset: number): void {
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
    // From the textarea, so a code note that does not wrap (lib/codeWrap) is measured as it is drawn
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
  const line = Number.parseFloat(style.lineHeight) || 20;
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
