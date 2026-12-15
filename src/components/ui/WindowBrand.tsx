import { HexagonIcon } from "./Icon";

/**
 * A Mac's brand mark, at the right end of the header bars, level with their toolbar (a Mac draws its window buttons at the left, so
 * the sidebar header no longer has the brand: see SidebarHeader). It floats over the main panel: see _AppBand. It lets clicks through,
 * so the strip under it still drags the window.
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
