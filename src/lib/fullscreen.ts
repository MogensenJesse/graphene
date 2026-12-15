import { getCurrentWindow } from "@tauri-apps/api/window";

/**
 * Keeps `data-fullscreen` on <html> in step with the window (a Mac only: its traffic lights, which the page leaves room for in the
 * top left corner, are gone in full screen, so the room goes too; see _app). A failure leaves the room where it is.
 */
export function watchFullscreen(): void {
  const win = getCurrentWindow();
  const sync = () =>
    win
      .isFullscreen()
      .then((full) =>
        document.documentElement.toggleAttribute("data-fullscreen", full),
      )
      .catch(console.error);
  void sync();
  win.onResized(sync).catch(console.error);
}
