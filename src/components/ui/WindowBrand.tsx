import { HexagonIcon } from "./Icon";

/**
 * A Mac's brand mark, at the top right of the window where the Windows build has its window buttons (a Mac draws its own at the
 * left, so the sidebar header no longer has the brand: see SidebarHeader). It floats over the notch of the main panel: see _app.
 * It lets clicks through, so the strip under it still drags the window.
 */
function WindowBrand() {
  return (
    <div className="sidebar__brand win-brand">
      <HexagonIcon size={14} />
      <span>Graphene</span>
    </div>
  );
}

export default WindowBrand;
