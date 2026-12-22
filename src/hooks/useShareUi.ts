import { type RefObject, startTransition, useMemo, useState } from "react";
import {
  type ShareChange,
  type ShareTarget,
  shareChange,
  taskShareChange,
} from "../components/sharing/ShareContext";
import type { ShareInfo } from "../lib/sync/shareService";
import type { Item } from "../types";
import { useStable } from "./useLatest";
import { useShares } from "./useShares";
import type { TasksApi } from "./useTasks";

/** A note, folder or task that is about to move into or out of a share, waiting for the person's yes. */
export interface MoveAsk {
  what: "note" | "folder" | "task";
  title: string;
  change: ShareChange;
  /** Makes the move */
  go: () => void;
}

/** Makes the move, after the question when it changes who can see the thing (`change` is null when it does not). */
export type AskMove = (
  ask: Omit<MoveAsk, "change"> & { change: ShareChange | null },
) => void;

/**
 * The sharing side of a vault's screen: the shares it has, the marks the sidebar draws from them (and opens the Share dialog with),
 * and the question asked before something moves into or out of a share, since that changes who can see it.
 */
export function useShareUi(
  vaultPath: string,
  itemsRef: RefObject<Item[]>,
  moveItem: (id: string, folderId: string | null) => void,
) {
  const shares: ShareInfo[] = useShares(vaultPath);
  const [shareTarget, setShareTarget] = useState<ShareTarget | null>(null);
  const shareMarks = useMemo(
    () => ({
      shares,
      open: (t: ShareTarget) => startTransition(() => setShareTarget(t)),
    }),
    [shares],
  );
  const [moveAsk, setMoveAsk] = useState<MoveAsk | null>(null);
  const askMove: AskMove = useStable(({ change, ...move }) => {
    if (change) setMoveAsk({ ...move, change });
    else move.go();
  });
  /** `go` puts the note in the folder: by itself, or with its place in the order there */
  const askMoveItem = useStable(
    (id: string, folderId: string | null, go: () => void) => {
      const item = itemsRef.current.find((i) => i.id === id);
      if (!item) return;
      askMove({
        what: "note",
        title: item.title,
        change: shareChange(shares, id, item.folderId, folderId),
        go,
      });
    },
  );
  const handleMoveItem = useStable((id: string, folderId: string | null) =>
    askMoveItem(id, folderId, () => moveItem(id, folderId)),
  );
  return {
    shares,
    shareTarget,
    closeShare: () => setShareTarget(null),
    shareMarks,
    moveAsk,
    askMove,
    askMoveItem,
    handleMoveItem,
    confirmMove: () => {
      setMoveAsk(null);
      moveAsk?.go();
    },
    cancelMove: () => setMoveAsk(null),
  };
}

/** The tasks as the screens get them: moving one into or out of a shared list is asked about first. */
export function useAskedTasks(
  api: TasksApi,
  shares: readonly ShareInfo[],
  askMove: AskMove,
): TasksApi {
  return useMemo(
    () => ({
      ...api,
      moveTask: (fromId: string, toId: string, id: string) =>
        askMove({
          what: "task",
          title: api.tasks[fromId]?.find((t) => t.id === id)?.title ?? "",
          change: taskShareChange(shares, fromId, toId),
          go: () => api.moveTask(fromId, toId, id),
        }),
    }),
    [api, shares, askMove],
  );
}
