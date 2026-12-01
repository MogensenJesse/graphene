# Android app: code audit (2026-11-27)

An audit of the code behind the Android app (not of how it looks: the two UI audits next to this one cover that), asked for after ten rounds of
phone fixes: file and folder structure, refactoring needs, redundant, unused and legacy code, duplicate logic, logic that fights other logic, and
overall quality. It was done as a report plus the fixes and refactors it found, each group as its own commit on `ccr-e5d99dda-20d9kw`.
Evidence below is from the tree at `a384184`, the commit before the audit started; line numbers are from there.

## Scope and method

- **Scope.** The React page as it runs in the Android WebView (`src/`: the phone branches, `_Touch.scss`, `_PhoneNav.scss`, popups, the back
  stack), the Tauri shell (`src-tauri/`: `cfg(mobile)`, capabilities, config), the generated Android project (`src-tauri/gen/android`, 46 tracked
  files, one hand-written `MainActivity.kt`) and the docs about it.
- **Method.** Three read-only agents (structure; dead, duplicate and legacy code and docs; conflicts, quality and tests) and a reading of the
  files. Each finding below was read again in the file it cites; claims of the agents that could not be confirmed are not in the table. Bugs
  were reproduced on the emulator (API 37, 411 x 914 css px) before they were fixed, and a finding that did not reproduce is recorded as such.
- **Not in scope.** The desktop-only code, the UI/UX of the screens (see `2026-11-26-android-ui-ux-audit.md` and `2026-11-27-android-phone-audit.md`).

## Summary

21 findings: **11 fixed** (bugs, config, dead code, docs), **8 refactors**, **2 that did not reproduce** (#8, and #1 as a bug) and the items of
#21, which are left with a recommendation; parts of #9, #11 and #12 are left too (the table says which). Four of the fixed ones are real bugs:
**#16** (Back ran a step the user could not see), **#17** (a menu closed when the keyboard hid), **#18** (Back left the app and dropped a
rename) and **#19** (a vault path in `config.json` could widen the file-system scope). One is a decision: **#20** (Android's Auto Backup was on).

| Measure | At `a384184` | Now |
|---|---|---|
| `src/App.tsx` | 1,568 lines | 1,485 lines (phone navigation and Android lifecycle are hooks) |
| `_Touch.scss` | 399 lines, 23 `44px` | 187 lines, one `--touch` token |
| `44px` outside comments, all SCSS | 31 | 6 (none a tap target) |
| Copies of "Move to" folder list / "Show in Explorer" pair / menu-under-a-button snippet | 3 / 3 / 8 | 1 / 1 / 1 |
| Files for the shell that nothing used (`activity_main.xml`, `values-night/themes.xml`, `colors.xml`) | 3 | 0 |
| Tests | see "Verification" | 422 in 65 files, 6 test files added or extended |

## Findings

Status: **Fixed** and **Refactor** are done, with the commit; **Not reproduced** was checked and left; **Left** is not changed and has a recommendation.

| # | Sev | Finding and evidence | Status |
|---|---|---|---|
| 1 | Med | `CodeLanguagePicker` placed its list with `window.innerHeight` and an 8 px edge (`CodeLanguagePicker.tsx:108-125`), against the rule that popups use `visibleBounds`, which `Select` already did. Opening it upward did not go under the status bar on the emulator | Not reproduced as a bug; **Refactor** `f664e31`: `placeBelow` + `visibleBounds`, one rule |
| 2 | Med | The "Move to" folder list existed three times with drift: the phone's "…" menu (`App.tsx:911-940`) sorted by name and never disabled the open note, the sidebar's (`Sidebar.tsx:662-682`) followed the chosen order, the folder row's (`FolderRow.tsx:185-209`) a third variant | **Refactor** `8186aba`: `folderChoiceEntries`. The phone's list is now in manual order, like the desktop folder chip |
| 3 | Med | `ui/BottomBar.tsx` imported `TABS`/`SidebarTab` from `sidebar/Sidebar` (a `ui` file reaching up into a feature); `.bottom-bar` and `.new-fab` lived in `_PhoneNav.scss` | **Refactor** `4628080`: both moved to `components/sidebar`, one partial each |
| 4 | Med | `App.tsx` held the phone/drawer state (`:338-380`), the Android Back and exit (`:1450-1462`), the save on hide (`:1465-1481`) and the leave gate twice. `compactOpen` really meant "the list is showing", and two navigation models (drawer for 600-799 px, list screen under 600 px) shared four flags with nothing tested | **Refactor** `b077424`: `usePhoneNav` (with the pure, tested `navView`), `useAndroidLifecycle`, `tryLeave` shared; `compactOpen` is gone |
| 5 | Med | Nine overlapping signals for "phone / touch / Android": `IS_ANDROID`, `data-platform`, `IS_TOUCH`, two literal `matchMedia("(pointer: coarse)")` (`ContextMenu.tsx:87`, `Select.tsx:135`), CSS `pointer: coarse`, `PHONE_QUERY`, `COMPACT_QUERY` (in `App.tsx`, not `platform.ts`), `pointerType`; `useMediaQuery(PHONE_QUERY)` ran in two components | **Refactor** `f664e31`: `IS_TOUCH` for the literals, `COMPACT_QUERY` in `platform.ts`, `usePhone()`; the rule for which one to use is in AGENTS.md |
| 6 | Med | The APK carried the desktop MCP server: `bundle.resources` is global, so `gen/android/.../assets/mcp` held `graphene-mcp.mjs` (798 KB) and `graphene.mcpb` (181 KB), and `beforeBuildCommand` built both | **Fixed** `f664e31`: `tauri.android.conf.json` (`"resources": null`, no MCP build). The debug APK has no `assets/mcp` entry any more. Its size barely changed (282.9 MB, the native debug libraries dominate): the gain is in a release build, not measured here |
| 7 | Med | Settings, Appearance offered a "Custom" font on a phone whose list is always empty (`fontdb` has no Android branch: `fontdb-0.24.0/src/lib.rs:463,485,503`) | **Fixed** `f664e31` |
| 8 | Med | `_PhoneNav.scss:97` hides the bottom bar on `.app:has(textarea:focus, input:focus)`; a task's checkbox is an `<input>`, so tapping one might hide the bar | **Not reproduced** on the emulator: the bar stayed after a tap on a checkbox. Left |
| 9 | Low-Med | Built, then hidden by CSS on a phone: `HeaderActions`, the sidebar's own Notes\|Tasks control and New rows, 52 `Tooltip`s (timers and portal still ran), `FolderPicker`, Settings' header | **Fixed** `f664e31` for `HeaderActions`, the Segmented control, the New rows and `Tooltip` (it returns its child on touch). **Left**: `FolderPicker` (`_PhoneNav.scss`) and Settings' header are still hidden by CSS: they are one rule each and the desktop needs them |
| 10 | Low-Med | `_Touch.scss` was half not finger sizing (Settings screen 274-389, the formatting row, its keyframes and the keyboard rule, the Trash), 27 `44px` literals though tokens exist, `.segments__item {min-height:44px}` written three times, `calc(z('sidebar-float') + 1/2)` against the "never a number" z rule | **Refactor** `4628080`: blocks moved to `_Settings`, `_NoteEditor`, `_TrashView` (still under `pointer: coarse`), `--touch`, layers `sidebar-fab` and `sidebar-toast`, the repeats deleted. Computed styles identical before and after (see Verification) |
| 11 | Low | The same code written 3-8 times: the menu-under-a-button snippet (8 places), the Show in Explorer / Copy path pair, the Trash button's label, the blank-draft reset, the leave gate | **Refactor** `8186aba`: `pointBelow`, `revealEntries`, `trashLabel`, `resetDraft`, `tryLeave`. **Left**: the three-line overlaps of `useVaults.add`/`create` and `useDragToFolder` `reset`/`stop`, and the double Android check for the window buttons (`AppBand` and `App`), because merging them moves code the tests do not reach |
| 12 | Low | Shell leftovers: `res/layout/activity_main.xml` ("Hello World", `MainActivity` extends `TauriActivity`), `values-night/themes.xml` = `values/themes.xml`, template `colors.xml`, Android TV lines in the manifest, unused `androidTest`/`junit` dependencies, `adjustResize` (a no-op under edge-to-edge, and minSdk is 31) | **Fixed** `f664e31`. The keyboard still lifts the page (emulator: with it up the window is 578 of 914 css px, the text ends at 480 and the formatting row sits at 506-560, on the keyboard). **Left**: `capabilities/default.json` still grants window-only permissions to Android |
| 13 | Low | Dead: `EyeIcon`, `EyeOffIcon`, `GripVerticalIcon`, `--space-1`; stale comments (`_Button.scss:59` "36px", `_ErrorToast.scss:10`, "drawer" for the list screen); the back arrow used `toggleSidebar` while Back and the bottom bar used `showList` | **Fixed** `f664e31` and this commit (`--space-1`) |
| 14 | Med | The docs had fallen behind: `docs/plans/02-android-app.md` opened with a 2,100-character paragraph that was wrong in places, and `AGENTS.md` had one Android bullet of about 13,000 characters on line 62 that said "Still missing: long-press drag" (built) and that `adjustResize` is "for Android before 11" | **Fixed**, this commit |
| 15 | Med | No tests for the navigation state, `useAnchorRect`, `useDragToFolder` (319 lines); the phone-verification tooling lived only in a scratch folder | **Refactor**: tests for every new pure function (see Verification). `useDragToFolder`'s pure parts (`dragDrop`, `dragScroll`, `dragStore`) already had tests; its 190-line closure still has none (it needs a DOM) and was not restructured. The probes are in `scripts/android-probe/` |
| 16 | Med | **Back could run a step the user cannot see.** `backStack` runs the newest registered step, and React runs a child's effects before its parent's. Opening the editor or the Trash from the list closes the list and mounts the screen in one commit, so the stack was `[screen, showList]`: Back 1 showed the list, Back 2 ran the hidden screen's step with nothing to see, Back 3 left the app (`backStack.ts:12-25`, `App.tsx:371`, `TrashView.tsx:48`, `NoteEditor.tsx:285`) | **Fixed** `b077424`, reproduced first. `BackCovered` (read by `useBack`): screens the list covers register no step. Now Back goes to the list, one more leaves the app |
| 17 | Med | `ContextMenu` closed on every window `resize` (`ContextMenu.tsx:281`), which the keyboard hiding causes, so a "…" tapped with the keyboard up could lose its menu at once. `Select` and `DatePick` had been fixed for this | **Fixed** `f664e31`, reproduced first: on touch the menu places itself again; the desktop still closes |
| 18 | Low-Med | `InlineInput` registered no Back step: a rename or a new folder/list name with the keyboard already hidden made Back leave the app and drop the text | **Fixed** `f664e31`, reproduced first |
| 19 | Low-Med | `allow_vault_folders` (`lib.rs:13-34`) passed every `vaults[].path` of `config.json` to the fs scope unchecked (`boot.rs:36-43`); an empty path becomes the pattern `/**`, the whole file system on Unix and Android. The page can write that file. The same family: `deletePrivateVaultFolder` had no `..` handling (`vault.ts:146`) | **Fixed** `f664e31`: `is_safe_vault_path` (absolute, has a parent, no `..`), Rust tests in `tests/boot_config.rs`, Vitest cases for `..` |
| 20 | Med | **Auto Backup was on.** Nothing in Graphene set `allowBackup`, `dataExtractionRules` or `fullBackupContent`, so Android's default applied and the private vault could be copied to the user's Google backup. That is not the stated setup (the free tier has no sync; `PRIVATE_VAULT_NOTICE` says uninstalling deletes the notes) | **Fixed** `f664e31`: `android:allowBackup="false"`. Revisit when Neon sync (paid tiers) or Google Drive sync arrives |
| 21 | Low | Not changed, each with a recommendation: see the next section | **Left** |

## Left alone, and why

- **The drawer for 600-799 px** is live, not legacy: it serves landscape phones and narrow desktop windows, and it behaves as before (Back closes it,
  the toggle opens it, picking a note closes it; checked at 685 css px).
- **Sound as they are:** `popoverBounds` (tested), `backStack` with `useBack`/`useEscape` (one registry), no `!important` outside the reduced-motion
  reset, hover only under `(hover: hover)`, one touch media block, the 64-line `MainActivity.kt`, the three-place `cfg(mobile)`.
- **`VaultsPanel.tsx`** (13 `IS_ANDROID` branches) is not split: both modes share its row and the branches are copy.

## Recommendations (#21 and the owner's calls)

| Item | Evidence | Recommendation |
|---|---|---|
| Back at the list root calls `exit(0)` | `App.tsx` (now `useAndroidLifecycle`) | Kills the process, so the next start is cold. Android's convention is to finish the activity and let the system keep the process. Change when start-up time matters |
| `INTERNET` permission in the release manifest | merged manifest | The free tier needs none; a release build was not available to confirm it is merged in. Check with a signed build, drop it until sync exists |
| `csp: null` | `tauri.conf.json` | Shared with the desktop, which has the same exposure. Set a policy when remote content (sync) is added |
| `FileProvider` paths, `capabilities/default.json` | `gen/android`, `src-tauri/capabilities` | Prune what Android never uses (window permissions); their errors are caught in `windowShow.ts` and `theme.ts`, so a miss cannot block start-up |
| Cold-start window colour | `values-night` = `values`, `MainActivity.kt:23-34` | The window is light or dark by the system mode until the page says otherwise, so a dark Theme on a light phone can flash light. Fixing it needs the last Theme stored where `MainActivity` can read it |
| First-run `VaultPicker` on Android | `useVaults.ts:125-129`, `VaultPicker.tsx:24` | If the private vault cannot be made, the picker offers a desktop folder dialog that does not exist there. Show the error instead |
| The drop tint of a selected folder is removed on the phone list | `_PhoneNav.scss` (selection reset) | Keep the tint for `.drop-target` only |
| `.calendar__day` is a fixed 30 px; `.sidebar__trash` is 32 px on a 600-799 px touch screen | `_DatePick.scss:59` | Use `--touch` for both |
| `useLatest` updates in a passive effect | `useLatest.ts` | A native Back event could see a closure one commit old. Not seen; use a layout effect if it is |
| `commitTaskFields` blurs the field on every hide | `TaskDetail.tsx` | Returning to the app loses the keyboard. Save without blurring |
| `onBackButtonPress` has no `.catch` | `useAndroidLifecycle.ts` | Log a failed registration |
| Windows font stacks (Segoe, Consolas) are offered on Android | `AppearancePanel.tsx` | Offer the Android set |
| `CAN_REVEAL_FILES`-style named capabilities | `platform.ts` | `revealEntries` is the one user; add the name when a second appears |

## To check

- **Rotating across 600 px** (a portrait list screen to a landscape drawer) shares one flag between the two models. Widening the emulator to
  685 css px with the list showing left the drawer open, the same as before the refactor. Whether that is wanted is a design question.
- **Settings** is full-screen on any touch screen, while the list is a screen only under 600 px. Deliberate (a 354 px-high landscape cannot
  hold a dialog), and now written in AGENTS.md.
- **`initScrollbars` and `data-tauri-drag-region`** still run on touch.

## Verification

- **Automated, after every step:** `npx tsc --noEmit` clean, `npx vitest run` (422 tests in 65 files at the end), `npx biome check --line-ending=crlf src`
  clean; `cargo test` in `src-tauri` after the Rust change; GitNexus `detect-changes` before every commit. GitNexus rates the changes to `App`/`MainApp`
  and `useBack` CRITICAL because `App` sits in 37 indexed flows and `useBack` has 6 direct callers (22 symbols reach it); the change to `useBack` only adds a
  context whose default leaves every caller outside the new provider as it was.
- **New tests:** `menuEntries` (the two entry helpers, Android included), `popoverBounds` (`pointBelow`), `trashLabel`, `phoneNav` (`navView` for a
  phone on its list and on a screen, a small window, a wide one), `backStack` (a step another step takes off is never run), `vault` (`..` paths).
- **Emulator, after the navigation change (#16):** Back from the list's "Edit" goes to the list, and the next Back leaves the app; the same from a note
  and its editor (editor, note, list), the Trash, the "+" draft (the first Back only hides the keyboard), a menu (closes only the menu), Settings,
  the back arrow, and the 685 px drawer.
- **Emulator, after the CSS move (#3, #10):** the computed style of every element, 11 screens before and after (list, tasks list, a task list,
  task details, note, editor, Trash, a menu, Settings in its 3 tabs). Two runs of one build give 0 differences. Between the builds: 0 differences on
  the list, the note, the editor, the Trash, a task list and task details (the tasks list differs only in a due date that moved from "later" to
  "today" with the date). For the menu and the three Settings tabs the page behind them was in another remembered state, so only their own
  elements were compared (`context-menu`; `settings`, `modal`, `segments`, `select`): 0 differences.
  Not measured: the editor under `(max-height: 300px)` (the landscape keyboard), whose rules keep a higher specificity than anything loaded between
  `_NoteEditor` and `_Touch`.
- **Tooling:** `scripts/android-probe/` (see its README) has what was used: `cdp.mjs`, `popups.js`, `small-targets.js`, `snapshot.js`,
  `snapshot-diff.mjs`.
- **Rust:** `cargo test` in `src-tauri`: 27 passed, 0 failed, 1 ignored (the new `is_safe_vault_path` cases among them).
- **Not verified on the real phone.** Everything above ran on the emulator; the phone was not connected when the work ended. Before this is
  released, install an `aarch64` debug build on it, open a throwaway vault, and run `popups.js` and `small-targets.js` on the note, the list,
  the tasks, Settings and a menu with the keyboard up and down (the README of `scripts/android-probe` has the steps). The things most worth
  looking at on it are the Back sequence from the list's "Edit" and the Trash (#16) and a "…" menu opened with the keyboard up (#17).
