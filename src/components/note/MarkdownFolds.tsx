// Folding the sections of a note in the reading view. `rehypeSections` wraps each heading and what is under it in a <section> with a
// key; this is what the state of those keys is (kept for the note on this device, `lib/foldState`) and the two components that draw
// it: the section hides its body when folded, and the heading has the chevron that folds it.
import {
  type ComponentProps,
  createContext,
  useCallback,
  useContext,
  useMemo,
  useRef,
  useState,
} from "react";
import type { ExtraProps } from "react-markdown";
import { readFolds, writeFolds } from "../../lib/foldState";
import { ChevronDownIcon } from "../ui/Icon";

export interface Folds {
  /** The keys of the folded sections. */
  folded: ReadonlySet<string>;
  /** Every section is shown, with no chevrons: a note found by a search, or with its find bar open. */
  all: boolean;
  toggle: (key: string) => void;
}

export const FoldContext = createContext<Folds | null>(null);

const NONE: ReadonlySet<string> = new Set();

/** The folds of one note. `all` shows everything for now (the folds stay as they were). */
export function useFolds(noteId: string, all: boolean): Folds {
  const [folded, setFolded] = useState(() => readFolds(noteId));
  const latest = useRef(folded);
  latest.current = folded;
  const toggle = useCallback(
    (key: string) => {
      const next = new Set(latest.current);
      if (!next.delete(key)) next.add(key);
      latest.current = next;
      writeFolds(noteId, next);
      setFolded(next);
    },
    [noteId],
  );
  return useMemo(
    () => ({ folded: all ? NONE : folded, all, toggle }),
    [folded, all, toggle],
  );
}

type Keyed = { "data-fold"?: string; "data-fold-key"?: string };

export function FoldSection({
  node: _node,
  children,
  className,
  ...rest
}: ComponentProps<"section"> & ExtraProps) {
  const folds = useContext(FoldContext);
  const key = (rest as Keyed)["data-fold"];
  const folded = key !== undefined && !!folds?.folded.has(key);
  return (
    <section
      {...rest}
      className={className}
      data-fold={key}
      data-folded={folded ? "true" : undefined}
    >
      {children}
    </section>
  );
}

export function FoldHeading({
  node,
  children,
  className,
  ...rest
}: ComponentProps<"h1"> & ExtraProps) {
  const folds = useContext(FoldContext);
  const Tag = (node?.tagName ?? "h2") as "h1";
  const key = (rest as Keyed)["data-fold-key"];
  if (key === undefined || !folds || folds.all)
    return (
      <Tag className={className} {...rest}>
        {children}
      </Tag>
    );
  const folded = folds.folded.has(key);
  return (
    <Tag className={`md-heading${className ? ` ${className}` : ""}`} {...rest}>
      <button
        type="button"
        className="md-fold"
        aria-expanded={!folded}
        aria-label={folded ? "Expand this section" : "Collapse this section"}
        onClick={() => folds.toggle(key)}
      >
        <ChevronDownIcon size={14} />
      </button>
      {children}
    </Tag>
  );
}
