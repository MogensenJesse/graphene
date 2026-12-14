import { memo } from "react";
import { TRASH_DROP_ID, useDragValue } from "../../hooks/useDragToFolder";
import type { DragStore } from "../../lib/ui/dragStore";
import type { OpenSettings } from "../dialogs/SettingsDialog";
import { useContextMenu } from "../ui/ContextMenuProvider";
import { GearIcon, TrashIcon } from "../ui/Icon";
import IconButton from "../ui/IconButton";
import Tooltip from "../ui/Tooltip";
import type { SidebarTab } from "./sidebarTabs";
import { trashLabel } from "./trashLabel";

interface SidebarFooterProps {
  /** A phone has Trash and Settings in the header: the footer is only the Trash's drop zone, while a note is dragged */
  phone: boolean;
  tab: SidebarTab;
  trashOpen: boolean;
  trashedCount: number;
  /** The vault cannot be opened: there is no trash to open or to count */
  unavailable: boolean;
  drag: DragStore;
  onOpenTrash: () => void;
  onOpenSettings: OpenSettings;
}

// Trash (a wide drop target while a note is dragged) and Settings. It reads the drag itself: only a note can go to the Trash, and
// a dragged folder cannot
const SidebarFooter = memo(function SidebarFooter({
  phone,
  tab,
  trashOpen,
  trashedCount,
  unavailable,
  drag,
  onOpenTrash,
  onOpenSettings,
}: SidebarFooterProps) {
  const { open } = useContextMenu();
  const noteDragging = useDragValue(
    drag,
    (view) => view.source?.kind === "item",
  );
  const overTrash = useDragValue(
    drag,
    (view) => view.source?.kind === "item" && view.overId === TRASH_DROP_ID,
  );
  if (phone && !noteDragging) return null;
  return (
    <div
      className={`sidebar__footer${noteDragging ? " sidebar__footer--dragging" : ""}${tab === "tasks" ? " sidebar__footer--end" : ""}`}
    >
      {tab === "notes" && (
        <Tooltip label="Trash">
          <button
            type="button"
            className={`sidebar__trash${trashOpen ? " sidebar__trash--active" : ""}${noteDragging ? " sidebar__trash--drop" : ""}${overTrash ? " sidebar__trash--over" : ""}`}
            aria-label={trashLabel(unavailable, trashedCount)}
            disabled={unavailable}
            onClick={onOpenTrash}
            onContextMenu={(e) =>
              open(e, [
                {
                  label: "Open trash",
                  icon: <TrashIcon size={14} />,
                  onSelect: onOpenTrash,
                },
              ])
            }
            data-folder-drop-id={TRASH_DROP_ID}
          >
            <TrashIcon size={16} />
            {noteDragging ? (
              <span>Drop to move to Trash</span>
            ) : (
              !unavailable &&
              trashedCount > 0 && (
                <span className="sidebar__trash-count">{trashedCount}</span>
              )
            )}
          </button>
        </Tooltip>
      )}
      <Tooltip label="Settings" keys="Ctrl+,">
        <IconButton
          size="lg"
          className="sidebar__settings"
          onClick={() => onOpenSettings()}
          aria-label="Settings"
        >
          <GearIcon size={16} />
        </IconButton>
      </Tooltip>
    </div>
  );
});

export default SidebarFooter;
