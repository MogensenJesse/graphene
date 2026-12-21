import { pointBelow } from "../../lib/ui/popoverBounds";
import Button from "./Button";
import type { MenuEntry } from "./ContextMenu";
import { useContextMenu } from "./ContextMenuProvider";
import { EllipsisIcon } from "./Icon";
import Tooltip from "./Tooltip";

/** The "…" button of the item header: opens `entries` as a menu right under itself. `label` names it when a page has several. */
function MoreButton({
  entries,
  label = "More actions",
}: {
  entries: MenuEntry[];
  label?: string;
}) {
  const { openAt } = useContextMenu();
  return (
    <Tooltip label="More">
      <Button
        size="sm"
        iconOnly
        onClick={(e) => {
          openAt(...pointBelow(e.currentTarget), entries);
        }}
        aria-label={label}
        aria-haspopup="menu"
      >
        <EllipsisIcon />
      </Button>
    </Tooltip>
  );
}

export default MoreButton;
