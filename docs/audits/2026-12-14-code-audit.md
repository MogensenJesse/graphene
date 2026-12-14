# Code audit (2026-12-14)

An audit of the whole codebase, asked for after the sharing work and the 2.2.0 release: file and folder structure, refactoring needs, separation of
concerns, redundant, unused and legacy code, duplicate logic, inefficiencies, and overall quality. It was done as a report plus the clean-ups
and splits it found, each as its own commit on `next-minor`, with no version bump, tag or push.
Evidence below is from the tree at `b5ace21`, the commit before the audit started; line numbers are from there.

## Scope and method

- **Scope.** `src/` (components, hooks, lib), `mcp/`, `scripts/`, the docs, and the Rust side only where it names a TypeScript file.
- **Method.** Read-only measurement first: `tsc` (strict, `noUnusedLocals`), Biome's `complexity/noExcessiveCognitiveComplexity` (cap 15), an
  import graph for files nothing imports and exports nothing else uses, text searches for TODO/FIXME, CSS classes and doc paths, and a reading of
  the largest files. Each finding below was read again in the file it cites before it was acted on, and three of the first list turned out
  wrong or smaller (see "Corrections").
- **How a split was checked.** A split must not change what the app does, so every one of them was compared before and after, in headless
  Edge over the DevTools protocol, with the real components and the real compiled CSS and Tauri replaced by an in-memory vault:
  the sidebar (49 scripted records: keys, F2, menus, sort, drags, new folder, delete banner, tabs, render counts), the whole `App` (65 records:
  open, edit, new draft, typing and autosave to the file, Tab to Tasks and back, Trash and Escape, delete and Undo, Ctrl+K for a note and a
  task, Settings, a note added outside, a vault that cannot be opened and then retried, the editor's keys, the note's "…" menu, the window's
  menu, a task's menu, the sidebar's Edit, a 354 px phone with its back stack, a new note and the Trash; render counts per component) and the Share dialog (19 records against a fake
  server). A record is the text, classes, focus, toasts, files written and render counts; the runs are deterministic (repeated runs are
  identical), and the old and the new code gave identical records after every commit. One thing is not compared: the render count of
  `NoteEditor` while keys are being typed, which follows the timing of the keys.
- **Not in scope.** How anything looks (the two UI audits cover the phone), the Android project (see `2026-11-27-android-code-audit.md`).

## Summary

13 findings: **4 refactored** (#1 partly, #2, #3 partly, #7), **3 fixed** (#5 partly, #8 partly, #10), **#4 refactored in a smaller form**, **#6
retracted** (it was wrong), and four left with a recommendation (#9, #11, #12, #13). The baseline was already healthy: nothing here was
broken, and no bug was found; this was structure.

| Measure | At `b5ace21` | Now |
|---|---|---|
| `src/App.tsx` | 1,501 lines | 998 lines (`MainApp` about 1,170 → about 715, complexity 35 → 27) |
| `Sidebar.tsx` | 1,021 lines, 41 props | 611 lines, 17 props (the 24 callbacks are one `actions` object) |
| Tree keyboard handler (`handleTreeKeyDown` → `useTreeKeys`) | complexity 48 | 25 |
| `ShareDialog.tsx` | 655 lines, six components | 51 lines; one file per tab in `dialogs/share/` |
| `SearchPalette` result list | complexity 47 | 21; the rows' words are pure code with 6 tests |
| `NoteEditor` key handlers | complexity 34 and 20 | pure functions with 8 tests (24, in a file of their own) |
| `TasksPane.tsx` | 559 lines | 439 lines (the score of the component stays 30) |
| Files at the top of `src/lib` | 146, tests included | 70; `vault/`, `tasks/`, `markdown/`, `ui/` |
| Functions over the complexity cap, whole repo | 78 | 77 (most are tests and sync code the audit did not touch) |
| Tests | 103 files, 747 tests (+ `mcp` 15 files, 94 tests) | 105 files, 761 tests (+ `mcp` unchanged) |

## Findings

Status: **Refactor** and **Fixed** are done, with the commit; **Retracted** was checked and was wrong; **Left** is not changed and has a recommendation.

| # | Sev | Finding and evidence | Status |
|---|---|---|---|
| 1 | Med | `MainApp` (`App.tsx:157-1327`) was one 1,170-line function with about 90 hook calls and six jobs in it: the vault's load and rescan, the note navigation and editor session, the Tasks tab's state, what a note's menus do, the share and history dialogs, and the menus and layout | **Refactor, partly** `7765e21` (the dialogs, share state and version history: `AppDialogs`, `useShareUi`, `useVersionHistory`), `6b891ca` (`useNoteActions`), `2c3dbec` (`useTasksView`), `2161b6f` (`useVaultLoad`, `useVaultLive`), `db39922` (`appMenus`), `029dd70` (`useSelection`, `useNoteSession`: the selection, the draft and every move between a note, a draft, the editor, the Trash and the tabs). `renderMain` is **Left**, see below |
| 2 | Med | `Sidebar` was a 710-line function with 41 props (24 of them callbacks); sorting and ranking, the tree's keyboard, the note menus and drag all lived in it | **Refactor** `a123882` (tabs, sort tables and footer into files), `71b910d` (`useSidebarOrder`, `useTreeKeys`, `useNoteMenus`), `f31d69e` (one `actions` prop). The `Sidebar` ↔ `SidebarHeader` import cycle is gone |
| 3 | Med | 28 or more functions over Biome's cap: `SearchPalette` 47, `NoteEditor`'s handlers 34 and 20, `VaultsPanel` 32, `TasksPane` 30, `ShareDialog` 28, `ContextMenu` 26 | **Refactor, partly**: `36362fa` (`searchRows.ts`: results and row words, 47 → 21), `b47f230` (`editorKeys.ts`), `c9ee3bc` (`ShareDialog` split by tab; `ManageShare` is still 28, it only moved), `96e774e` (`taskMenu.tsx`; `TasksPane` stays 30). The others are **Left** |
| 4 | Low | The note's menu was built twice (`Sidebar.itemEntries`, `App.moreEntries`) | **Refactor** `26fb115`. Smaller than estimated: the colour, share and reveal entries already had builders; only Move to, Duplicate and Move to trash needed `moveToEntry`, `duplicateEntry`, `trashEntry` |
| 5 | Low | Same-named helpers: `plural` ×2, `isStr` ×2, `parseJson` ×2, `sleep`/`pause`, `isInside` ×2 (two meanings), `stampOf` ×3 (three stamp types) | **Fixed** `89a0b15`: one copy each of `plural`, `isStr`, `parseJson`, `sleep` in `lib/utils.ts`; `isInside` → `isInsidePath`, `stampOf` → `noteStampKey` and `fileStamp`. `splitLines` ×2 and `listShares` (service and MCP tool) are **not** duplicates: different inputs and layers |
| 6 | Med | Claimed: "the two note-file scanners (Rust and `mcp/vault.ts`) are never compared" | **Retracted.** `fixtures/vault.expected.json` is already asserted by `src-tauri/tests/vault_scan.rs`, `mcp/vault.test.ts` and `src/lib/fileFormat.test.ts`. No code was needed |
| 7 | Low | `src/lib` had 66 source files in one folder, plus `sync/` | **Refactor** `d6c4b1e`: 80 files (with their tests) moved by script with `git mv`; every relative import and every `lib/name` in comments, docs and Rust comments rewritten by the same script. `AGENTS.md` describes the layout |
| 8 | Low | 17 exports used only inside their own file | **Fixed, partly** `2067eda`: the 7 values and functions are no longer exported. The 10 types (`ScanResult`, `NoteRead`, `VaultCheck`, …) stay: other exported signatures use them |
| 9 | – | `serializeVaultConfig` (`vaultList.ts`) still writes `vaultPath` and `shared` for pre-2.x MCP bundles; `execCommand` is deprecated | **Left**, both on purpose: the first keeps an old bundle working (AGENTS.md says when it can go), the second is the only edit that keeps the textarea's undo history |
| 10 | Low | `docs/backlog.md` was stale: K5 said the next free migration was 011 (it is applied), A8 listed the Download rows of the old Add synced vault dialog | **Fixed** `fc9bd89` |
| 11 | – | The hooks with the most logic have no vitest test: `useTasks` 444, `useItems` 434, `useDragToFolder` 351, `useVaults` 340, `useFind` 313, `useFolders` 261, `useVaultRefresh` 247. The project has no jsdom | **Left.** They are checked by scripted browser runs outside the repo. New pure code from this audit has tests (`searchRows`, `editorKeys`); a hook test needs a DOM, which is a decision for the project |
| 12 | – | 8 UI files import `@tauri-apps/*` directly (`UpdateDialog`, `VaultImage`, `AboutPanel`, `AssistantsPanel`, `ClientSetup`, `vaultAdd`, `WindowControls`, `App`) while `lib/` has wrappers | **Left.** Each is one or two calls; a wrapper per call would be more code than it saves |
| 13 | – | Efficiency was not profiled; known items are in `docs/backlog.md` K4 (about 22 `exists` and 18 `read_text_file` calls per focus rescan of tasks, the 3 s poll) | **Left.** What the audit did check: the render counts of `MainApp`, `Sidebar`, `FolderRow`, `ItemRow`, `NoteEditor`, `TasksPane` after every split are the same as before |

## Left alone, and why

- **`MainPane` (`renderMain`, finding 1).** `renderMain` is a view of everything `MainApp` holds: as a component it takes about 45 props, and
  moving it would not make it simpler. `MainApp` stays the place where a vault's screen is put together (about 715 lines, mostly wiring and one
  JSX tree). If it is done later, group what it reads by pane (Tasks, Trash, note, editor) before moving anything, and keep the scripted `App`
  run as the check.
- **Other functions over the cap** that the audit did not take: `useVaultRefresh` 68, `useTaskDrag` 59, `vaultStore` 58, `folderIds` 48,
  `VaultsPanel` 32, `ContextMenu` 26. They are cohesive and tested or checked in the browser; split them when one of them has to change.
- **`Icon.tsx`, `markdownFormat.ts`, `taskStore.ts`, `shareService.ts`**: long but one idea each.

## Corrections to the audit's own first list

- **#6 was wrong** (above). It came from reading the two tests separately; the shared fixture and its expected file were already there.
- **#8:** only 7 of the 17 were dead; the other 10 are types that other exports mention.
- **#5:** two of the "duplicates" were two different things with one name (`splitLines`, `listShares`).
- **#4** was about a third of the estimate (the builders for colour, share and reveal already existed).
- **`TasksPane`:** the plan said "handlers into `useTasksKeys`", but the component has no key handlers. The 110-line menu builder was the hotspot,
  and moving it cut the file, not the component's score (30 before and after: the rest of its logic is in the body).
- **`useNoteSession` was first left out** (the report of this audit said it needed about 25 inputs and a circular order) and then done on
  request: the selection's three states are made first (`useSelection`), `usePhoneNav` and `useTasksView` read them, and the session takes
  the selection, the screens and the tabs as three objects, so the order is a straight line and the hook has 13 inputs.
- **`useVaultSession`** became two hooks, `useVaultLoad` and `useVaultLive`: `loadFailed` is needed by the handlers early in `MainApp`, and the
  rescan and sync need values from the editor session, which comes later.

## GitNexus

`impact` on `Sidebar` and `MainApp` answered `UNKNOWN` (no callers resolved); a text search confirmed that each is rendered in exactly one
place (`App.tsx`). `detect-changes` called several commits high or critical (the `MainApp` splits because `MainApp` is the root of seven flows;
the helper unification, the Share dialog split and the `src/lib` regroup because they touch 13, 6 and 198 files). All of them are moves or import rewrites, shown by `tsc`,
the tests, the builds and the identical browser records, not by the graph.

## Verification

- `npx tsc --noEmit`: clean after every commit. `npx biome check --line-ending=crlf src mcp scripts`: clean.
- `npx vitest run`: 105 files, 761 tests (`mcp`: 15 files, 94 tests). `node scripts/release.mjs check`: passes.
- After the regroup: `npx vite build` and `npm run build:mcp` both build, so every import in both bundles resolves.
- The scripted browser runs above, old against new, identical after each commit (the whole `App`, the Sidebar, the Share dialog).
- **Not run:** the live app (it reads the real `config.json`), a real phone or the emulator, the Android build, `cargo test` (the Rust files changed
  only in comments that name TypeScript paths), a profiler.
