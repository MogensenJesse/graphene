import { HAS_WINDOW_BUTTONS, IS_MOBILE } from "../../lib/platform";
import WindowControls from "./WindowControls";

/**
 * The strip across the top of a screen that has no panels: the vault picker and the error screen. The window has no title bar,
 * so this is it: an empty spot of it moves the window (and a double-click maximizes it) and the window buttons are at its right.
 * In the app the buttons float over the notch of the main panel instead (see _app). A Mac has its own buttons: only the strip is left.
 */
function AppBand() {
  if (IS_MOBILE) return null; // no window buttons, and the system draws the bar
  return (
    <div className="app-band" data-tauri-drag-region>
      {HAS_WINDOW_BUTTONS && <WindowControls />}
    </div>
  );
}

export default AppBand;
