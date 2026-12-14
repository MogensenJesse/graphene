import { useState } from "react";
import type { Vaults } from "../../hooks/useVaults";
import { pointBelow } from "../../lib/ui/popoverBounds";
import AddVaultDialog from "../dialogs/AddVaultDialog";
import type { OpenSettings } from "../dialogs/SettingsDialog";
import { useContextMenu } from "../ui/ContextMenuProvider";
import {
  ChevronDownIcon,
  FolderIcon,
  FolderPlusIcon,
  GearIcon,
} from "../ui/Icon";
import Tooltip from "../ui/Tooltip";

interface VaultSwitcherProps {
  vaults: Vaults;
  onOpenSettings: OpenSettings;
}

// The name of the open vault in the sidebar header; a click lists the vaults, then "Add vault…" (the Add a vault dialog: a new vault, a
// folder, or one from the account) and "Manage vaults".
function VaultSwitcher({ vaults, onOpenSettings }: VaultSwitcherProps) {
  const { openAt } = useContextMenu();
  const [adding, setAdding] = useState(false);
  const current = vaults.vaults.find((v) => v.path === vaults.active);

  const switchTo = async (path: string) => {
    // The folder is gone: the Vaults section says so and offers to remove it
    if ((await vaults.switchTo(path)) === "missing") onOpenSettings("vaults");
  };

  const openMenu = (e: React.MouseEvent<HTMLButtonElement>) => {
    openAt(...pointBelow(e.currentTarget), [
      ...vaults.vaults.map((v) => {
        const missing = vaults.isMissing(v.path);
        return {
          label: missing ? `${v.name} (folder not found)` : v.name,
          icon: <FolderIcon size={14} />,
          checked: v.path === vaults.active,
          disabled: missing,
          onSelect: () => switchTo(v.path),
        };
      }),
      "separator",
      {
        label: "Add vault…",
        icon: <FolderPlusIcon size={14} />,
        onSelect: () => setAdding(true),
      },
      {
        label: "Manage vaults",
        icon: <GearIcon size={14} />,
        onSelect: () => onOpenSettings("vaults"),
      },
    ]);
  };

  return (
    <>
      <Tooltip label={`Vault: ${current?.name ?? ""}`}>
        <button
          type="button"
          className="sidebar__vault"
          onClick={openMenu}
          aria-haspopup="menu"
        >
          <span>{current?.name ?? "Vault"}</span>
          <ChevronDownIcon size={12} />
        </button>
      </Tooltip>
      {adding && (
        <AddVaultDialog
          vaults={vaults}
          onClose={() => setAdding(false)}
          onAdded={() => setAdding(false)}
          onOpenAccount={() => onOpenSettings("account")}
        />
      )}
    </>
  );
}

export default VaultSwitcher;
