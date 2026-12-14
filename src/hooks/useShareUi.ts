import { type RefObject, startTransition, useMemo, useState } from "react";
import {
  type ShareChange,
  type ShareTarget,
  shareChange,
} from "../components/sharing/ShareContext";
import type { ShareInfo } from "../lib/sync/shareService";
import type { Item } from "../types";
import { useStable } from "./useLatest";
import { useShares } from "./useShares";

/** A note that is about to move into or out of a shared folder, waiting for the person's yes. */
export interface MoveAsk {
  id: string;
  title: string;
  folderId: string | null;
  change: ShareChange;
}

/**
 * The sharing side of a vault's screen: the shares it has, the marks the sidebar draws from them (and opens the Share dialog with),
 * and the question asked before a note moves into or out of a shared folder, since that changes who can see it.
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
  const handleMoveItem = useStable((id: string, folderId: string | null) => {
    const item = itemsRef.current.find((i) => i.id === id);
    if (!item || item.folderId === folderId) return;
    const change = shareChange(shares, id, item.folderId, folderId);
    if (change) setMoveAsk({ id, title: item.title, folderId, change });
    else moveItem(id, folderId);
  });
  return {
    shares,
    shareTarget,
    closeShare: () => setShareTarget(null),
    shareMarks,
    moveAsk,
    handleMoveItem,
    confirmMove: () => {
      if (!moveAsk) return;
      moveItem(moveAsk.id, moveAsk.folderId);
      setMoveAsk(null);
    },
    cancelMove: () => setMoveAsk(null),
  };
}
