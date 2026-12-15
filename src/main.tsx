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
