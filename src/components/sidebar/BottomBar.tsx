// src/components/sidebar/BottomBar.tsx
import Segmented from "../ui/Segmented";
import { type SidebarTab, TABS } from "./Sidebar";

interface BottomBarProps {
  tab: SidebarTab;
  onTab: (tab: SidebarTab) => void;
}

/** A phone's Notes | Tasks, at the bottom where the thumb is, on the list and on the screens above it (see App, `phone`). */
function BottomBar({ tab, onTab }: BottomBarProps) {
  return (
    <div className="bottom-bar">
      <Segmented label="Sections" value={tab} options={TABS} onChange={onTab} />
    </div>
  );
}

export default BottomBar;
