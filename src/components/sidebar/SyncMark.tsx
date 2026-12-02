// src/components/sidebar/SyncMark.tsx
import { memo, useSyncExternalStore } from "react";
import { getSession } from "../../lib/sync/account";
import { getStatus, subscribeStatus } from "../../lib/sync/service";
import { syncMark } from "../../lib/sync/syncMark";
import type { OpenSettings } from "../dialogs/SettingsDialog";
import { RefreshIcon } from "../ui/Icon";
import Tooltip from "../ui/Tooltip";

interface SyncMarkProps {
  /** The open vault: only it syncs by itself. */
  vaultPath: string;
  onOpenSettings: OpenSettings;
}

// A small mark in the header while the open vault syncs: still (idle), turning (syncing) or red (stopped), the sentence on hover. A click
// goes where the sentence and "Sync now" are: the Vaults section, or Account when this device is signed out.
function SyncMark({ vaultPath, onOpenSettings }: SyncMarkProps) {
  const status = useSyncExternalStore(subscribeStatus, () =>
    getStatus(vaultPath),
  );
  const mark = syncMark(status);
  if (!mark) return null;
  return (
    <Tooltip label={mark.label}>
      <button
        type="button"
        className={`sidebar__sync sidebar__sync--${mark.state}`}
        aria-label={mark.label}
        onClick={() => onOpenSettings(getSession() ? "vaults" : "account")}
      >
        <RefreshIcon size={13} />
      </button>
    </Tooltip>
  );
}

export default memo(SyncMark);
