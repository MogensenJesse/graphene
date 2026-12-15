import { memo } from "react";
import type { Vaults } from "../../hooks/useVaults";
import { perfRender } from "../../lib/perf";
import { IS_MAC } from "../../lib/platform";
import { pointBelow } from "../../lib/ui/popoverBounds";
import type { OpenSettings } from "../dialogs/SettingsDialog";
import { useContextMenu } from "../ui/ContextMenuProvider";
import { ChevronDownIcon, GearIcon, HexagonIcon, TrashIcon } from "../ui/Icon";
import Tooltip from "../ui/Tooltip";
import type { SidebarTab } from "./sidebarTabs";
import { trashLabel } from "./trashLabel";
import VaultSwitcher from "./VaultSwitcher";

interface SidebarHeaderProps {
  updateAvailable: boolean;
  vaults: Vaults;
  onShowUpdate: () => void;
  onOpenSettings: OpenSettings;
  /** A phone: the brand is a button for Trash and Settings, which are not in the footer there */
  phone: boolean;
  tab: SidebarTab;
  trashedCount: number;
  unavailable: boolean;
  onOpenTrash: () => void;
}

// Brand on the left (a Mac has it at the top right of the window instead: WindowBrand); on the right the "Update" pill (only while a new version exists) and the vault switcher. On a phone the brand is
// a button: Trash (Notes only) and Settings are behind it, and with only Settings to offer (Tasks) it goes straight there. The sync
// status is the line along the top of the window (SyncLine). The version number and the update check live in Settings > About. The
// strip also drags the window.
function SidebarHeader({
  updateAvailable,
  vaults,
  onShowUpdate,
  onOpenSettings,
  phone,
  tab,
  trashedCount,
  unavailable,
  onOpenTrash,
}: SidebarHeaderProps) {
  perfRender("SidebarHeader");
  const { openAt } = useContextMenu();
  const hasMenu = tab === "notes";

  const openMenu = (e: React.MouseEvent<HTMLButtonElement>) => {
    if (!hasMenu) return onOpenSettings();
    openAt(...pointBelow(e.currentTarget), [
      {
        label: trashLabel(unavailable, trashedCount),
        icon: <TrashIcon size={14} />,
        disabled: unavailable,
        onSelect: onOpenTrash,
      },
      {
        label: "Settings",
        icon: <GearIcon size={14} />,
        onSelect: () => onOpenSettings(),
      },
    ]);
  };

  return (
    <div className="sidebar__header" data-tauri-drag-region>
      {phone ? (
        <button
          type="button"
          className="sidebar__brand sidebar__brand--menu"
          aria-haspopup={hasMenu ? "menu" : undefined}
          aria-label={
            hasMenu ? "Graphene menu: Trash and Settings" : "Settings"
          }
          onClick={openMenu}
        >
          <HexagonIcon size={14} />
          <span>Graphene</span>
          {hasMenu && <ChevronDownIcon size={12} />}
        </button>
      ) : (
        !IS_MAC && (
          <div className="sidebar__brand" data-tauri-drag-region>
            <HexagonIcon size={14} />
            <span>Graphene</span>
          </div>
        )
      )}
      <div className="sidebar__header-end">
        {updateAvailable && (
          <Tooltip label="A new version is available">
            <button
              type="button"
              className="sidebar__update-pill"
              onClick={onShowUpdate}
            >
              Update
            </button>
          </Tooltip>
        )}
        <VaultSwitcher vaults={vaults} onOpenSettings={onOpenSettings} />
      </div>
    </div>
  );
}

export default memo(SidebarHeader);
