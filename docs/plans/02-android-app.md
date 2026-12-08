# Android app

Status: built and in use (started 2026-11-26). The app runs on the Android emulator (API 37) and on a real phone (OnePlus, Android 16, 354 x 792
css px). Releases carry a signed APK, `Graphene_<version>_android-arm64.apk`, built by the `android` job of `.github/workflows/release.yml`.
What is built is described in the "Android" bullets of `AGENTS.md`; this plan keeps the decisions and what is open. What is open across all plans
is in [05-open-items.md](05-open-items.md). Related: [03-cloud-sync-and-collaboration.md](03-cloud-sync-and-collaboration.md). Evidence
markers: **[V]** verified against a source when written, **[M]** from memory or an estimate.

## Goal and scope

An Android app for Graphene's notes and tasks, one codebase with the desktop app. The **free tier** is local: notes and tasks live on the phone, no
account, nothing syncs. The paid tier (sync and sharing, see 03 and 04) runs on this same app, only while it is open. Out of scope for now: the
Play Store, automatic updates, background sync, a home-screen widget, iOS.

## Decisions

- **Platform:** Android first; iOS later with the same approach.
- **Minimum version:** Android 12 (API 31): `bundle.android.minSdkVersion` is 31 in `tauri.conf.json`; changing it means deleting
  `src-tauri/gen/android` and generating it again, then redoing the hand edits.
- **Distribution:** sideloaded APK only, no Play Store, no in-app updater (the updater plugin is not built for Android; each release is a new
  APK installed over the old one). The Android app id stays stable; the release key is the app's identity (see "Releases" in `AGENTS.md`).
- **Shell:** Tauri 2 on Android. Mobile is the less mature path (expect plugin and permission surprises); a thin platform layer
  (`src/lib/platform.ts`, `onAppFocus`, `useAndroidLifecycle`) keeps swapping the shell (Capacitor) a one-to-two-week hedge [M].
- **Rejected:** Capacitor (a second shell, its Filesystem plugin has no folder-tree access either), React Native / Expo (UI would be rewritten),
  Kotlin / Compose (merge logic twice), a PWA (folder access unverified, no store presence).
- **Where the notes live: app-private storage.** The dialog plugin has no folder picker on Android; the Storage Access Framework is the only
  way to an arbitrary folder and is very slow for many small files (anecdotal 100 to 500 times) and the fs plugin cannot list a SAF tree; the
  community SAF plugin is unofficial with many breaking versions [V]. So the vault is a real path in the app's storage: fast, no permission
  prompts, same folder layout as the desktop (`.md` files, `.tasks/`, `.trash/`, `attachments/`), so the scan and the sync engine work
  unchanged. The first vault is `Notes`, others are `vaults/<id>`. Getting notes out is **Save as zip…** (decided 2026-12-02; a vault's
  Delete offers it first), sync, or the share target (not built). Other apps cannot see the notes, and uninstalling deletes them unless the
  vault syncs: the UI says so (`PRIVATE_VAULT_NOTICE`).
- **Several private vaults** (decided 2026-11-27), each with a name, never the last one deleted. Android hands a picked folder over as a
  `content://` address and all-files access is restricted on Google Play, so there is no "Add vault…". `makePrivateVaultFolder` writes the
  vault's `nanoid` to `.graphene/vault.json` (the id sync keys a vault by; `Notes` gets its file when sync links it).
- **What does not exist on Android** and is hidden or guarded: the updater, window-state and single-instance plugins, `WindowControls`, Settings >
  AI assistants (the MCP server is a desktop stdio tool; `tauri.android.conf.json` drops the bundled MCP files), "Show in Explorer" and "Copy
  path", the custom font list (`fontdb` has no Android branch). The window's focus events are replaced by `visibilitychange` (`onAppFocus`).
  The CSS Custom Highlight API (find in note) is Baseline 2025 [V].
- **Touch:** 44 px targets (`--touch`), no tooltips (labels never depend on them), long-press menus plus a "…" button at rest, popups placed
  inside what the page can show (`popoverBounds.ts`), dragging by touch (rest a finger 400 ms, then move), the Back key (`useBack`), the soft
  keyboard (`MainActivity` pads the content view by the IME inset; a formatting row with undo, redo, indent, outdent sits on the keyboard),
  Settings as a full screen. All of it is described in `AGENTS.md`.

## Phone navigation (built 2026-11-26 and later)

On a touch screen under 600 px (`PHONE_QUERY`; a narrow desktop window keeps the drawer, 600 to 800 px the floating drawer, from 800 px the
docked sidebar) the app is a few full screens with the main actions in the thumb's reach. The sidebar is the **list screen** and where the app
starts, on the tab used last; the note, the editor, the Trash, the tasks and a task's details are screens above it. Back goes from a screen to
the list and, on the list, leaves the app. `usePhoneNav` holds the state, `navView` (`lib/phoneNav.ts`) derives what is showing, `BackCovered`
keeps the hidden screens from registering Back steps. Decided:

- **Notes | Tasks is a bottom bar** on the list and on every screen (hidden while a field has the focus or a code block's language list is
  open). The back arrow replaces the sidebar toggle.
- **A round "+"** (`NewFab`) makes a new note straight away (a new task on the Tasks tab, in the default list): code notes are not something
  people make on a phone. New code and New folder stay in menus and folder rows.
- Trash and Settings are buttons at the end of the list's header; Search is one row above the list (it opens the palette); the note header has
  no folder chip ("Move to" is in its "…" menu); a task's details are full width with a left chevron.
- A list-screen `[...]` menu and a "+" for a list on the Tasks screen are **not wanted** (decided 2026-12-02).

An audit of the emulator build (2026-11-26), of the real phone (2026-11-27) and of the code (2026-11-27) are in `docs/audits/`; their fixes
are built. The phone audit's cause was popups placed for the window and not for what a finger reaches; `src/lib/popoverBounds.ts` now places
every popup inside the visible bounds.

## App icon

The launcher icon is the logo (`src-tauri/icons/app-icon.svg`) on the app's near-black (`#0f1013`). An adaptive icon is 108 dp with only the
middle 66 dp always visible, so the foreground layer (`app-icon-fg.svg`) draws the hexagon at 68% (`android_fg_scale` in the manifest did
not shrink it). Regenerate with `npx tauri icon src-tauri/icons/icon-manifest.json -o <a scratch folder>` and copy only that folder's
`android/` over `src-tauri/icons/android` and `src-tauri/gen/android/app/src/main/res` (the desktop icons stay). `src-tauri/gen/android` is
kept in git because the manifest and icons are edited by hand. **Open:** a monochrome layer for the themed icons of Android 13 and later
(`android_monochrome`; the owner designs the icons by hand in Figma, see plan 05 A7), and a look at the Recents card and the Android 12 start
screen on a real phone.

## Build, sign, sideload

`npx tauri android build --debug --apk --target x86_64` (emulator; `aarch64` for a phone) with `JAVA_HOME`, `ANDROID_HOME` and `NDK_HOME` set,
then `adb install -r`. Releases are built and signed by CI with the release key (secrets `ANDROID_KEYSTORE_BASE64`,
`ANDROID_KEYSTORE_PASSWORD`, alias `graphene`; never regenerate it); a debug build (the debug key) and a release build cannot update each other.
The APK holds the INTERNET and ACCESS_NETWORK_STATE permissions. `tauri-plugin-http` (with `ring` and rustls) compiles for Android and carries
all sync traffic there [checked 2026-12-01]. Deferred: Google's developer verification for sideloaded apps (started in Brazil, Indonesia,
Singapore and Thailand on 2026-09-30, global in 2027, a limited-distribution account for up to 20 devices [V]; the testers can sideload it).
Later, the Play Store: a new personal developer account needs a closed test with 12 testers for 14 days, an organisation account is exempt [V];
F-Droid is plausible because the repository is Apache-2.0 [M].

## Risks

- **Soft keyboard and the editor:** done on the emulator and tried on the phone with one keyboard; other keyboards, IME animation and
  split-screen are not tried.
- **No background sync:** a phone only catches up when opened (deliberate).
- **App-private storage:** uninstalling deletes unsynced notes.
- **Sideloading friction** for testers (install-unknown-apps prompts, developer verification).

## Open items

Everything open is in [05-open-items.md](05-open-items.md): A2 a search field in the list that filters in place, A3 swipes (between the tabs,
from the note edge for Back), A4 quick capture and widgets (deferred), A5 vault order, icon, moving a note between vaults, A7 the monochrome
icon layer, A8 and A9 the small things from the audits. Also not tried: the Recents card and start screen, other keyboards.

## Verification checklist (a real Android 12+ device)

Fresh install creates the default vault and a note and task can be made, edited, moved and trashed with Undo; typing in a long note with the
keyboard open keeps the caret visible with undo and redo working; killing the app mid-edit loses and duplicates nothing; Back and the arrow,
long-press menus, "Move to…" and Search work; rotation, split-screen and app switching keep the layout and state; a 1,000-note vault starts
and scrolls smoothly (startup numbers in `AGENTS.md`); both themes read correctly; a newer APK over an older one keeps the data; the launcher,
Recents card and start screen show the Graphene logo.
