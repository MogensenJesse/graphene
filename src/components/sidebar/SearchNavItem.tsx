import { shortcutLabel } from "../../lib/shortcutLabel";
import { SearchIcon } from "../ui/Icon";

/** The "Search  Ctrl+K" row at the top of both sidebar tabs. */
export default function SearchNavItem({ onClick }: { onClick: () => void }) {
  return (
    <button type="button" className="sidebar__nav-item" onClick={onClick}>
      <SearchIcon size={16} />
      <span>Search</span>
      <span className="sidebar__nav-count sidebar__nav-count--keys">
        {shortcutLabel("Ctrl+K")}
      </span>
    </button>
  );
}
