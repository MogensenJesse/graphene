import { memo } from "react";
import { perfRender } from "../../lib/perf";
import { IS_TOUCH } from "../../lib/platform";
import type { ColorKey } from "../../lib/tasks/taskStore";
import { treeItemId } from "../../lib/treeNav";
import { pointBelow } from "../../lib/ui/popoverBounds";
import type { ItemKind } from "../../types";
import { shareOf, useShareMarks } from "../sharing/ShareContext";
import ColorDot from "../ui/ColorDot";
import { EllipsisIcon, KindIcon, UsersIcon } from "../ui/Icon";
import IconButton from "../ui/IconButton";
import InlineInput from "../ui/InlineInput";
import Tooltip from "../ui/Tooltip";

// A row is given exactly what it draws, as plain values (and functions that keep their identity), and is memoised: a change to a
// note's text, or to another row, renders nothing here. The note itself is looked up by id when a menu opens.
interface ItemRowProps {
  id: string;
  title: string;
  kind: ItemKind;
  /** The colour dot before the title, when the note has one */
  color: ColorKey | null;
  isSelected: boolean;
  isUnsaved: boolean;
  isRenaming: boolean;
  /** How deep it sits in the tree (the top level is 1), for aria-level */
  level: number;
  onSelect: (id: string) => void;
  onPointerDown: (e: React.PointerEvent, id: string, title: string) => void;
  onContextMenu: (e: React.MouseEvent, id: string) => void;
  // The new title, or null when the rename was cancelled
  onRenameEnd: (id: string, title: string | null) => void;
  /** The "…" button, drawn on a touch screen only: opens the same menu as a right-click, at x, y (under the button) */
  onMore: (id: string, x: number, y: number) => void;
}

function ItemRow({
  id,
  title,
  kind,
  color,
  isSelected,
  isUnsaved,
  isRenaming,
  level,
  onSelect,
  onPointerDown,
  onContextMenu,
  onRenameEnd,
  onMore,
}: ItemRowProps) {
  perfRender("ItemRow");
  const shared = shareOf(useShareMarks().shares, "note", id) !== undefined;

  return (
    // biome-ignore lint/a11y/useFocusableInteractive: the tree container is the single tab stop and takes the arrow keys, so rows are not focusable
    <div
      className={`item-row${isSelected ? " item-row--selected" : ""}`}
      id={treeItemId({ kind: "item", id })}
      data-item-id={id}
      data-sort-kind="item"
      data-sort-id={id}
      title={title}
      // While renaming, the row must not start a drag, select, or hide the input's own context menu
      onPointerDown={
        isRenaming ? undefined : (e) => onPointerDown(e, id, title)
      }
      onClick={isRenaming ? undefined : () => onSelect(id)}
      onContextMenu={isRenaming ? undefined : (e) => onContextMenu(e, id)}
      onKeyDown={(e) => {
        if (e.key === "Enter" || e.key === " ") onSelect(id);
      }}
      role="treeitem"
      aria-level={level}
      aria-selected={isSelected}
      // The name is the title: the "…" button inside must not become part of it
      aria-label={isUnsaved ? `${title}, unsaved changes` : title}
    >
      <span className="item-row__type-icon" aria-hidden="true">
        <KindIcon kind={kind} size={13} />
      </span>
      {color && <ColorDot color={color} />}
      {isRenaming ? (
        <InlineInput
          initial={title}
          className="item-row__rename-input"
          ariaLabel="Rename"
          isolate
          onCommit={(next) => onRenameEnd(id, next)}
          onCancel={() => onRenameEnd(id, null)}
        />
      ) : (
        <span className="item-row__title">{title}</span>
      )}
      {shared && (
        <span
          className="shared-mark"
          role="img"
          aria-label="Shared"
          title="Shared"
        >
          <UsersIcon size={12} />
        </span>
      )}
      {isUnsaved && (
        <Tooltip label="Unsaved changes">
          <span
            className="item-row__unsaved-dot"
            role="img"
            aria-label="Unsaved changes"
          />
        </Tooltip>
      )}
      {IS_TOUCH && !isRenaming && (
        // Only a touch screen draws it (a long press opens the menu too, but nothing shows that it can). A mouse has right-click, and
        // the tree's menu key opens the same menu. The row is the drag handle and selects on click, so this button keeps the press and
        // the keys to itself; it is not a tab stop (a tab stop on every row would be hundreds)
        <IconButton
          size="sm"
          className="item-row__more"
          tabIndex={-1}
          aria-label={`Options for ${title}`}
          aria-haspopup="menu"
          onPointerDown={(e) => e.stopPropagation()}
          onKeyDown={(e) => e.stopPropagation()}
          onClick={(e) => {
            e.stopPropagation();
            onMore(id, ...pointBelow(e.currentTarget));
          }}
        >
          <EllipsisIcon size={13} />
        </IconButton>
      )}
    </div>
  );
}

export default memo(ItemRow);
