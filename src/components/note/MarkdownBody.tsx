// The rendered text of a note. This is the one place the Markdown pipeline (react-markdown, remark-gfm, rehype-highlight and its
// grammars) is used by the note view, and NoteDetail loads it on demand (`lazy`), so those libraries are not in the first script.
import { useMemo } from "react";
import ReactMarkdown from "react-markdown";
import { REHYPE_PLUGINS, REMARK_PLUGINS } from "../../lib/markdown/markdown";
import { taskRunner } from "../../lib/markdown/markdownFormat";
import { FoldContext, useFolds } from "./MarkdownFolds";
import {
  NOTE_COMPONENTS,
  type TaskActions,
  TaskActionsContext,
} from "./MarkdownTasks";

interface MarkdownBodyProps {
  noteId: string;
  body: string;
  /** Tick or untick the checkbox whose marker starts at `offset` in the note's text */
  onToggleTask: (id: string, offset: number) => void;
  /** The grip of a checklist item was pressed: starts its drag (see NoteDetail) */
  onDragItem?: TaskActions["drag"];
  /** Every section is shown, the folds as they were kept (see NoteDetail) */
  unfoldAll: boolean;
}

function MarkdownBody({
  noteId,
  body,
  onToggleTask,
  onDragItem,
  unfoldAll,
}: MarkdownBodyProps) {
  const folds = useFolds(noteId, unfoldAll);
  const runOf = useMemo(() => taskRunner(body), [body]);
  const taskActions = useMemo<TaskActions>(
    () => ({
      toggle: (offset) => onToggleTask(noteId, offset),
      runOf,
      drag: onDragItem,
    }),
    [noteId, onToggleTask, runOf, onDragItem],
  );
  return (
    <FoldContext.Provider value={folds}>
      <TaskActionsContext.Provider value={taskActions}>
        <ReactMarkdown
          remarkPlugins={REMARK_PLUGINS}
          rehypePlugins={REHYPE_PLUGINS}
          components={NOTE_COMPONENTS}
        >
          {body}
        </ReactMarkdown>
      </TaskActionsContext.Provider>
    </FoldContext.Provider>
  );
}

export default MarkdownBody;
