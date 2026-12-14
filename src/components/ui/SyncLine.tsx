import { memo, useSyncExternalStore } from "react";
import { getSession } from "../../lib/sync/account";
import { syncMark } from "../../lib/sync/syncMark";
import { getStatus, subscribeStatus } from "../../lib/sync/syncStatus";
import type { OpenSettings } from "../dialogs/SettingsDialog";

interface SyncLineProps {
  /** The open vault: only it syncs by itself. */
  vaultPath: string;
  onOpenSettings: OpenSettings;
}

// A thin line along the top of the window: a bar sliding across it while the open vault syncs, a red line when syncing stopped, and
// nothing otherwise ("Synced at ..." is in Settings, Vaults). The red line has a strip to tap: it goes where the sentence and "Sync now"
// are, the Vaults section, or Account when this device is signed out.
function SyncLine({ vaultPath, onOpenSettings }: SyncLineProps) {
  const status = useSyncExternalStore(subscribeStatus, () =>
    getStatus(vaultPath),
  );
  const mark = syncMark(status);
  if (!mark || mark.state === "idle") return null;
  return (
    <div
      className={`sync-line sync-line--${mark.state}`}
      role="status"
      aria-label={mark.label}
    >
      <div className="sync-line__track">
        <span className="sync-line__bar" />
      </div>
      {mark.state === "error" && (
        <button
          type="button"
          className="sync-line__hit"
          title={mark.label}
          aria-label={mark.label}
          onClick={() => onOpenSettings(getSession() ? "vaults" : "account")}
        />
      )}
    </div>
  );
}

export default memo(SyncLine);
