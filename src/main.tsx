import React from "react";
import ReactDOM from "react-dom/client";
import App from "./App";
import "./assets/styles/main.scss";
import ErrorBoundary from "./components/ui/ErrorBoundary";
import { applyNoteWidth } from "./lib/columnWidth";
import { watchCrashes } from "./lib/crashLog";
import { applyCodeWrap } from "./lib/markdown/codeWrap";
import { observeIpc, observeLongFrames, perfMark } from "./lib/perf";
import { IS_ANDROID } from "./lib/platform";
import { loadSession } from "./lib/sync/account";
import { applyFontPrefs } from "./lib/ui/fontPrefs";
import { watchKeyboard } from "./lib/ui/keyboard";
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
if (IS_ANDROID) {
  document.documentElement.dataset.platform = "android";
  watchKeyboard();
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
