import {
  type ReactNode,
  useDeferredValue,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import {
  holdSearchCache,
  type ListEntry,
  noResultsMessage,
  releaseSearchCache,
  type TaskEntry,
  type TaskFind,
} from "../../lib/search";
import { type Result, rowView, searchResults } from "../../lib/searchRows";
import { localDate } from "../../lib/tasks/taskStore";
import type { Folder, Item } from "../../types";
import {
  CircleCheckIcon,
  KindIcon,
  ListIcon,
  SearchIcon,
  XIcon,
} from "../ui/Icon";
import IconButton from "../ui/IconButton";
import Modal from "../ui/Modal";
import Tooltip from "../ui/Tooltip";

interface SearchPaletteProps {
  items: Item[];
  folders: Folder[];
  /** Every task with its list, searched together with the notes. */
  tasks: TaskEntry[];
  /** Every task list, found by its name. */
  lists: ListEntry[];
  /** The texts of the notes are still being read: title matches are complete, text matches fill in as they arrive. */
  indexing?: boolean;
  /** `mark` is the word to paint in the note's text (null when the match was only in the title). */
  onOpen: (id: string, mark: string | null) => void;
  onOpenTask: (listId: string, taskId: string, find: TaskFind | null) => void;
  onOpenList: (listId: string) => void;
  onClose: () => void;
}

/** `text` with the letters at `marks` highlighted. */
function Marked({ text, marks }: { text: string; marks: number[] }) {
  if (marks.length === 0) return <>{text}</>;
  const on = new Set(marks);
  const parts: ReactNode[] = [];
  for (let i = 0; i < text.length; ) {
    let j = i;
    while (j < text.length && on.has(j) === on.has(i)) j++;
    const chunk = text.slice(i, j);
    parts.push(on.has(i) ? <mark key={i}>{chunk}</mark> : chunk);
    i = j;
  }
  return <>{parts}</>;
}

// Ctrl+K palette: recent items while empty, live results while typing.
// Words and "phrases" must all match; in:folder, type:task and -exclude narrow it (see lib/search).
// Tasks are marked with a check icon and a "Task" tag, and show their list and due date. A task list shows its group
// with a list icon and a "List" tag, and opens in the Tasks tab; with no query the lists are left out (they have no date).
function SearchPalette({
  items,
  folders,
  tasks,
  lists,
  indexing = false,
  onOpen,
  onOpenTask,
  onOpenList,
  onClose,
}: SearchPaletteProps) {
  const [query, setQuery] = useState("");
  // How far the background read has come, for the hint under the field
  const loaded = useMemo(
    () => (indexing ? items.filter((i) => !i.unloaded).length : 0),
    [items, indexing],
  );
  const [active, setActive] = useState(0);
  const inputRef = useRef<HTMLInputElement>(null);
  const listRef = useRef<HTMLDivElement>(null);
  // Typing stays responsive in a big vault: the list catches up when it can
  const deferred = useDeferredValue(query);

  const results = useMemo(
    () => searchResults(items, tasks, lists, deferred),
    [items, tasks, lists, deferred],
  );

  useEffect(() => {
    inputRef.current?.focus();
  }, []);

  // The lower-cased copies the search keeps are dropped a while after the palette closes
  useEffect(() => {
    holdSearchCache();
    return releaseSearchCache;
  }, []);

  useEffect(() => {
    listRef.current?.children[active]?.scrollIntoView({ block: "nearest" });
  }, [active]);

  const move = (delta: number) =>
    setActive((i) =>
      results.length === 0 ? 0 : (i + delta + results.length) % results.length,
    );

  const open = (r: Result) =>
    r.kind === "note"
      ? onOpen(r.id, r.hit.mark)
      : r.kind === "task"
        ? onOpenTask(r.hit.entry.listId, r.id, r.hit.find)
        : onOpenList(r.id);

  const handleKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === "ArrowDown") {
      e.preventDefault();
      move(1);
    } else if (e.key === "ArrowUp") {
      e.preventDefault();
      move(-1);
    } else if (e.key === "Enter") {
      e.preventDefault();
      const result = results[active];
      if (result) open(result);
    }
  };

  const activeResult = results[active];
  const today = localDate();

  return (
    <Modal label="Search" onClose={onClose} className="search-palette">
      <div className="search-palette__input-row">
        <SearchIcon size={16} />
        <input
          ref={inputRef}
          className="search-palette__input"
          type="text"
          role="combobox"
          aria-expanded="true"
          aria-controls="search-palette-results"
          aria-activedescendant={
            activeResult ? `search-palette-${activeResult.id}` : undefined
          }
          aria-label="Search notes and tasks"
          placeholder="Search notes and tasks. Try in:folder  type:task  type:list  -word  “a phrase”"
          value={query}
          onChange={(e) => {
            setQuery(e.target.value);
            setActive(0);
          }}
          onKeyDown={handleKeyDown}
        />
        <Tooltip label="Close" keys="Esc">
          <IconButton onClick={onClose} aria-label="Close search">
            <XIcon size={16} />
          </IconButton>
        </Tooltip>
      </div>

      {indexing && (
        <p className="search-palette__hint" role="status">
          Indexing… {loaded} of {items.length} notes. Titles are searchable now;
          text matches appear as notes load.
        </p>
      )}

      {results.length === 0 ? (
        <p className="search-palette__empty">
          {items.length === 0 && tasks.length === 0 && lists.length === 0
            ? "Nothing here yet"
            : noResultsMessage(deferred)}
        </p>
      ) : (
        <div
          ref={listRef}
          id="search-palette-results"
          className="search-palette__list"
          role="listbox"
          aria-label="Results"
        >
          {results.map((r, i) => {
            const v = rowView(r, folders, today);
            return (
              <div
                key={r.id}
                id={`search-palette-${r.id}`}
                role="option"
                aria-selected={i === active}
                tabIndex={-1}
                className={`search-palette__row${i === active ? " search-palette__row--active" : ""}${v.isTask ? " search-palette__row--task" : ""}${v.done ? " search-palette__row--done" : ""}`}
                onMouseMove={() => setActive(i)}
                onClick={() => open(r)}
                onKeyDown={(e) => {
                  if (e.key === "Enter") open(r);
                }}
              >
                <span className="search-palette__icon" aria-hidden="true">
                  {v.icon === "task" ? (
                    <CircleCheckIcon size={16} />
                  ) : v.icon === "list" ? (
                    <ListIcon size={16} />
                  ) : (
                    <KindIcon kind={v.icon} size={16} />
                  )}
                </span>
                <div className="search-palette__text">
                  <div className="search-palette__line">
                    <span className="search-palette__title">
                      {v.title ? (
                        <Marked text={v.title} marks={v.titleMarks} />
                      ) : (
                        "Untitled"
                      )}
                    </span>
                    {v.tag && (
                      <span className="search-palette__tag">{v.tag}</span>
                    )}
                    <span className="search-palette__path">{v.path}</span>
                    <span className="search-palette__date">{v.date}</span>
                  </div>
                  {v.snippet && (
                    <div className="search-palette__snippet">
                      {v.snippet.before}
                      <mark>{v.snippet.match}</mark>
                      {v.snippet.after}
                    </div>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      )}
    </Modal>
  );
}

export default SearchPalette;
