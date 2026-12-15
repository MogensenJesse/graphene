import React from "react";
import ReactDOM from "react-dom/client";
import App from "./App";
import "./assets/styles/main.scss";
import ErrorBoundary from "./components/ui/ErrorBoundary";
import { applyNoteWidth } from "./lib/columnWidth";
import { watchCrashes } from "./lib/crashLog";
import { watchFullscreen } from "./lib/fullscreen";
import { applyCodeWrap } from "./lib/markdown/codeWrap";
import { observeIpc, observeLongFrames, perfMark } from "./lib/perf";
import { IS_ANDROID, IS_IOS, IS_MAC, PLATFORM } from "./lib/platform";
import { loadSession } from "./lib/sync/account";
import { applyFontPrefs } from "./lib/ui/fontPrefs";
import { watchKeyboard, watchVisualViewport } from "./lib/ui/keyboard";
import { watchLongPress } from "./lib/ui/longPress";
import { initScrollbars } from "./lib/ui/scrollbars";
import { initTheme } from "./lib/ui/theme";

perfMark("main");
observeLongFrames();
observeIpc();
watchCrashes();

// Before the first render, so the wrong theme or font never flashes
initTheme();
applyFontPrefs();
applyCodeWrap();
applyNoteWidth();
// The styles that differ by system hang on this (the notch for the window buttons, the opaque dark surfaces: see _app and _variables)
if (PLATFORM !== "other") document.documentElement.dataset.platform = PLATFORM;
if (IS_ANDROID) watchKeyboard();
if (IS_MAC) watchFullscreen();
if (IS_IOS) {
  watchVisualViewport();
  watchLongPress();
  // TEMPORARY (ios-check debugging): the numbers behind the white band at the bottom
  const dbg = document.createElement("div");
  dbg.style.cssText =
    "position:fixed;top:120px;left:0;right:0;z-index:99999;background:#ff0;color:#000;font:11px monospace;padding:4px;white-space:pre-wrap";
  const show = () => {
    const app = document.querySelector(".app");
    dbg.textContent = [
      `inner ${innerWidth}x${innerHeight} vv ${window.visualViewport?.width}x${window.visualViewport?.height} off ${window.visualViewport?.offsetTop}`,
      `screen ${screen.width}x${screen.height} client ${document.documentElement.clientHeight} dpr ${devicePixelRatio}`,
      `--visual-height ${document.documentElement.style.getPropertyValue("--visual-height")} app ${app ? getComputedStyle(app).height : "-"} ${app?.getBoundingClientRect().bottom}`,
      `sat ${getComputedStyle(document.documentElement).getPropertyValue("padding-top")} kb ${document.documentElement.hasAttribute("data-keyboard")}`,
    ].join("\n");
  };
  setInterval(show, 1000);
  document.body.appendChild(dbg);
}
initScrollbars();

// The sync session comes from the credential store: read it first, so a sync at start knows whether this device is signed in
void loadSession().then(() =>
  ReactDOM.createRoot(document.getElementById("root") as HTMLElement).render(
    <React.StrictMode>
      <ErrorBoundary>
        <App />
      </ErrorBoundary>
    </React.StrictMode>,
  ),
);
