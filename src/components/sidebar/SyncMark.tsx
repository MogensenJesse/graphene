// src/components/sidebar/SyncMark.tsx
import { memo, useSyncExternalStore } from "react";
import { getSession } from "../../lib/sync/account";
import { getStatus, subscribeStatus } from "../../lib/sync/service";
import { syncMark } from "../../lib/sync/syncMark";
import type { OpenSettings } from "../dialogs/SettingsDialog";
import Tooltip from "../ui/Tooltip";

interface SyncMarkProps {
  /** The open vault: only it syncs by itself. */
  vaultPath: string;
  onOpenSettings: OpenSettings;
}

// A small ring in the header while the open vault syncs: a quiet one at rest (idle), a blue arc turning round it (syncing), a red one
// (stopped), the sentence on hover. A click goes where the sentence and "Sync now" are: the Vaults section, or Account when this device
// is signed out. The arc is 40% of the ring (pathLength 100), drawn from twelve o'clock.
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
        <svg width="15" height="15" viewBox="0 0 16 16" aria-hidden="true">
          <circle className="sidebar__sync-track" cx="8" cy="8" r="6" />
          <circle
            className="sidebar__sync-arc"
            cx="8"
            cy="8"
            r="6"
            pathLength="100"
            transform="rotate(-90 8 8)"
          />
        </svg>
      </button>
    </Tooltip>
  );
}

export default memo(SyncMark);
