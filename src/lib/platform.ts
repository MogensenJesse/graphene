// Where the page runs. The Android build is the same page in the system WebView, the Mac and iOS builds the same page in WKWebView, so
// the one thing that tells them apart is the user agent.

export type Platform = "android" | "ios" | "macos" | "other";

/**
 * Which system the page runs on. iPadOS asks for the desktop version of a site by default, so its agent says Macintosh too: only a
 * touch screen tells it from a Mac.
 */
export function detectPlatform(
  userAgent: string,
  maxTouchPoints = 0,
): Platform {
  if (/Android/i.test(userAgent)) return "android";
  if (/iPhone|iPad|iPod/i.test(userAgent)) return "ios";
  if (/Macintosh/i.test(userAgent)) return maxTouchPoints > 1 ? "ios" : "macos";
  return "other";
}

export const PLATFORM: Platform =
  typeof navigator === "undefined"
    ? "other"
    : detectPlatform(navigator.userAgent, navigator.maxTouchPoints);

export const IS_ANDROID = PLATFORM === "android";
export const IS_IOS = PLATFORM === "ios";
export const IS_MAC = PLATFORM === "macos";
// A phone or tablet shell: no folder picker, no window buttons, no updater, the notes in the app's own storage. (What only Android has,
// such as the Back key, stays on `IS_ANDROID`.)
export const IS_MOBILE = IS_ANDROID || IS_IOS;
// The window buttons (minimize, maximize, close) drawn by the page: a computer with no title bar of its own. A Mac keeps its traffic lights.
export const HAS_WINDOW_BUTTONS = !IS_MOBILE && !IS_MAC;
// What the system calls the program that shows files, for "Show in ..." (a phone has none: those entries are not offered there)
export const FILE_MANAGER = IS_MAC ? "Finder" : "Explorer";

// The main input is a touch screen: nothing waits for a hover (the rules of `_Touch.scss` are under the same query)
export const IS_TOUCH =
  typeof window !== "undefined" &&
  typeof window.matchMedia === "function" &&
  window.matchMedia("(pointer: coarse)").matches;

// A phone: a touch screen narrower than this has the list as a screen of its own (see `phone` in App), not a drawer
export const PHONE_QUERY = "(max-width: 599px) and (pointer: coarse)";

// Below this window width the sidebar starts out hidden, and opens over the note instead of beside it (a drawer): on a computer, and on
// a phone turned sideways. A phone is narrower still, so it is `compact` too.
export const COMPACT_QUERY = "(max-width: 799px)";

// What a person on a phone should know: the vault is inside the app, and nothing else keeps a copy (Settings, Vaults and About)
export const PRIVATE_VAULT_NOTICE =
  "Your notes are stored inside this app. Uninstalling the app, or clearing its storage, deletes them, unless the vault syncs (Settings, Account).";
