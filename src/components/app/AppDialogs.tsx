import { lazy, Suspense } from "react";
import type { useShareUi } from "../../hooks/useShareUi";
import type { useVersionHistory } from "../../hooks/useVersionHistory";
import type { ListEntry, TaskEntry, TaskFind } from "../../lib/search";
import type { Folder, Item } from "../../types";

// Dialogs that open on demand are scripts of their own, so they are not in the first one; the first open waits for one small file
const SearchPalette = lazy(() => import("../dialogs/SearchPalette"));
const ShareDialog = lazy(() => import("../dialogs/ShareDialog"));
const MoveShareDialog = lazy(() => import("../dialogs/MoveShareDialog"));
const VersionHistory = lazy(() => import("../dialogs/VersionHistory"));

interface AppDialogsProps {
  vaultPath: string;
  items: Item[];
  folders: Folder[];
  searchOpen: boolean;
  /** Every task with its list, and every list with its group's name: what Ctrl+K searches besides the notes */
  tasks: TaskEntry[];
  lists: ListEntry[];
  indexing: boolean;
  /** `text` is the word the result was found by, painted in the note it opens */
  onOpenNote: (id: string, text: string | null) => void;
  onOpenTask: (listId: string, taskId: string, find: TaskFind | null) => void;
  onOpenList: (listId: string) => void;
  onCloseSearch: () => void;
  history: ReturnType<typeof useVersionHistory>;
  share: ReturnType<typeof useShareUi>;
}

/** The dialogs of a vault's screen that open on demand: search, version history, the move-into-a-share question and Share. */
export default function AppDialogs({
  vaultPath,
  items,
  folders,
  searchOpen,
  tasks,
  lists,
  indexing,
  onOpenNote,
  onOpenTask,
  onOpenList,
  onCloseSearch,
  history,
  share,
}: AppDialogsProps) {
  const { syncedScope, historyItem } = history;
  const { moveAsk, shareTarget } = share;
  return (
    // The boundary stays mounted (only its content comes and goes), so the transition in openSearch can wait for the script
    <Suspense fallback={null}>
      {searchOpen && (
        <SearchPalette
          items={items}
          folders={folders}
          tasks={tasks}
          lists={lists}
          indexing={indexing}
          onOpen={onOpenNote}
          onOpenTask={onOpenTask}
          onOpenList={onOpenList}
          onClose={onCloseSearch}
        />
      )}
      {historyItem && syncedScope && (
        <VersionHistory
          vaultPath={vaultPath}
          scope={syncedScope}
          item={historyItem}
          onRestore={(version) =>
            history.handleRestoreVersion(historyItem.id, version)
          }
          onClose={history.closeHistory}
        />
      )}
      {moveAsk && (
        <MoveShareDialog
          what={moveAsk.what}
          title={moveAsk.title}
          change={moveAsk.change}
          onConfirm={share.confirmMove}
          onCancel={share.cancelMove}
        />
      )}
      {shareTarget && (
        <ShareDialog
          vaultPath={vaultPath}
          target={shareTarget}
          shares={share.shares}
          onClose={share.closeShare}
        />
      )}
    </Suspense>
  );
}
