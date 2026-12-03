# Open items: everything the plans, the audits and AGENTS.md leave open

Status: written 2026-12-02, updated 2026-12-03 after wave 1. **Only what is open is listed.** A finished item is removed, not struck
through (this file's earlier versions, with the results of wave 1, are in its Git history: commit `2e4a222`; the plans 02 to 04 keep their
struck-through text).
Nothing in this file is built, except where an item says so. It adds no design: each item says who does it, how big it is, what it needs,
and where the detail is.

Sources: [02-android-app.md](02-android-app.md), [03-cloud-sync-and-collaboration.md](03-cloud-sync-and-collaboration.md),
[04-sync-production-and-sharing.md](04-sync-production-and-sharing.md), `docs/audits/`, the "Open items and reference numbers" bullet of
`AGENTS.md`, and the hand-over note of the sync work.

Who: **me** is Claude in a session. **you** is the owner: a decision, something on your own machine, or something only you have.
Sizes as in plan 04: S up to a week, M 2 to 4 weeks, L 1 to 3 months (estimates). An item that sits in several places is listed once.
Items the owner skipped are not listed.

## Order

| Wave | What | Who | Needs |
|---|---|---|---|
| 1 | **What is left of wave 1** (it ran 2026-12-03): V9, V10, V18, V22, V23 (the F15 re-test, after the next release) | you, and me where a phone is needed | the DNS to arrive (V22), phone settings (V18, V23) |
| 2 | Before anyone else signs in: the privacy policy and terms on the website (O2), ~~C5 account delete (with the F9 fix)~~ (built 2026-12-03, in the next release), A1 step 3 mail text | you and me | the website (O4) |
| 3 | C2 devices, ~~C3 version history, C4 diagnostics~~ (built 2026-12-03, in the next release), P1 stable folder ids, P2, P3, ~~A6 zip export~~ (built 2026-12-03, in the next release) | me | |
| 4 | D1 and the invite mail, D4, the D2 spike, then D2, D3, D5, D6, D7 | me and you | the website with a download page (O4) |
| any | F items (decide), A items (Android product), K items (desktop) | you decide, then me | |
| last | **Clean up the test leftovers** (the last section of this file) | me, with your yes | everything above built and checked |

## O. Only you can do these

- **O2. Privacy policy and terms** (decision 9). Drafted 2026-12-02 in `docs/legal/privacy-policy.md` and `docs/legal/terms.md`, filled in 2026-12-03
  with your answers: controller Jesse Mogensen, Jan Furnièrestraat 39, 9050 Gent; country Belgium, authority the
  Gegevensbeschermingsautoriteit (GBA / APD, Drukpersstraat 35, 1000 Brussel; I looked it up, you were not sure); history: the Neon project
  keeps **6 hours** of change history (its restore window; checked in the project settings, no snapshots and no schedule), the server keeps
  the newest 30 versions of a note (at least 5) and a deleted note keeps only its last text, and the policy says exactly that; the email
  provider stays Resend. The terms copy the provider details, and their liability section follows `docs/legal/liability-research-be.md`
  (what Belgian law lets a provider limit: research from law-firm summaries, with sources and the points a lawyer should check).
  **Still open, yours:** (a) a contact email address for both texts (none named yet; the Neon account's `hello@jessemogensen.be` is one you
  could use); (b) the cap in the terms (proposal: what a person paid in the last 12 months, at least EUR 100); (c) the processors: a data
  processing agreement and the transfer mechanism with Neon, Resend, Vercel and GitHub (usually accepting their standard terms in each
  dashboard); (d) a read by a Belgian lawyer if you can; (e) put both on the website (O4) with the date; (f) when payments start: business
  registration, VAT, the right to withdraw and the dispute-resolution details (the note at the top of `terms.md`). They must exist
  before the first people outside you use the sync. [04 decisions; 03 Accounts]
- **O4. The website.** Made 2026-12-02, in its own folder `D:\graphene-website\` (its own git repository, no remote yet): a static page with a
  download link to the newest GitHub release, and placeholder pages for the privacy policy and the terms, linked from the footer. It is the Vercel project `graphene-website`, live at
  https://graphene-website-mogensenjesses-projects.vercel.app, and the domain `graphene.jessemogensen.be` is added to it. **You add one DNS
  record at Versio:** a CNAME for `graphene` pointing to `5cb56c9b02ffdcff.vercel-dns-017.com` (Vercel then issues the certificate by
  itself; `cname.vercel-dns.com` also works). **You added it on 2026-12-03;** it was not visible yet from `1.1.1.1` that day, so it may still be propagating. The project is deployed by upload and is not connected to GitHub yet: connect it when the folder has a GitHub
  repository (your call to create one). The `api/invite` function comes with D1 and goes into the same project; it needs the
  Resend key as an environment variable on Vercel, which you set there (never in chat or the repo). The same function carries the custom
  text of the sign-in code mail (A1 step 3). [04 D1, A1]

## V. Verify what is left

Wave 1 ran on 2026-12-03 (Windows debug build, the emulator, the signed draft release, the OnePlus). What is left needs you (your inbox,
your DNS) or a phone setting that I do not change.

- **V9. A locked or broken session store on a real phone.** Done on Windows and on the emulator (a broken store falls back to
  `localStorage` and is moved back at the next start); not tried on the OnePlus. [S] [04 A2]
- **V10. A big, heavily edited vault against the 250 MB limit:** how fast the kept revisions grow in a vault that is edited for weeks. The
  cost model is measured (a revision costs its payload plus 256 bytes per row; `used_bytes` counts the logical bytes, so the 5k vault is
  42.4 MB logical and about 31 MB in the database), the limit itself was not run. [M] [04 A3, A4]
- **V18. The Android release build, what is left** (the rest ran on the OnePlus on 2026-12-03 with Gboard, now its default keyboard;
  SwiftKey is installed too and was used before): done were a 30-line note typed with the keyboard open (the caret stays above it, the
  toolbar sits on it, Undo and Redo work), the app killed 2.5 s after typing (the text is there, three notes, no copy), Back from the
  note, the row menu, "Move to" into a new folder, Search with its highlighted hit above the keyboard, and the Dark theme (list and
  note). Also done: rotating to landscape (the sidebar becomes a drawer, the note takes the width, the state is kept), the app in the
  background for about 1.7 hours (it came back on the open note), and split-screen in landscape (the phone layout in a pane of about
  370 by 354 dp: header, editor, toolbar and bottom bar all visible, typing scrolls; Gboard was floating, so it covers the other half and
  does not resize the pane); the same in portrait split-screen (top half, about 354 by 350 dp, the docked keyboard covers the other
  pane and leaves the toolbar and caret alone), and back to full-screen with the note and its text intact. Left: a look at the launcher icon and the Recents
  card (**you**, I do not screenshot your app list), a 1,000-note vault on the phone (the release build cannot be seeded: do it with a
  debug build or skip it), and "a newer APK over an older one keeps the data" (with V23's release). The keyboard animation was measured with raw
  screen captures (235 ms apart, the phone does not allow `screenrecord`): the editor takes its final height in one step as the keyboard
  starts to slide, nothing is ever covered (A8). [S] [02]
- **V23. F15 on the OnePlus, with the release that has the fix:** a debug build cannot be installed over the signed release APK without
  uninstalling (which would delete the phone's `Notes` vault), so this waits for the next release. Then: a synced vault, Wi-Fi and
  mobile data off, edit a note, both on again; the sync mark must go back to idle by itself. Also check in the app info that the
  permission list now shows "view network connections". [S] [04 A5]
- **V24. C5 in the real apps, with the release that has it:** on Windows and on the OnePlus, make a free or test account, sync a vault,
  use **Delete synced copy…** (the server copy goes, the notes stay, "Sync this vault" is off) and **Delete account…** (back to the sign-in
  form, the vault stays, the same address signs up again). Use a test address (`delivered+<label>@resend.dev` works: Resend's sink with a
  label), never your own account. Also: a second device of the deleted account says it is signed out at its next sync. [S] [04 C5]
- **V22. The website** after the DNS record (O4). Checked 2026-12-03 afternoon: the CNAME resolves from `1.1.1.1` to Vercel, the domain is
  verified and "configured by CNAME, not misconfigured" in the project, `http://graphene.jessemogensen.be` answers 200, and there is no CAA
  record in the way. **Left: the HTTPS certificate.** About 40 minutes after the record arrived the TLS handshake still fails (the server
  closes the connection: no certificate yet), so the Download link and the footer links were not checked over HTTPS. Vercel issues it by
  itself; I tried to ask it to issue one now (`issue_cert`) and was not allowed to, so: look at the project's Domains page in the Vercel
  dashboard (it says whether the certificate is pending, or why not), or give me the go-ahead to request it. Then check the Download link and the
  footer links. [S]

## F. Found, and what was decided

- **F3. A folder renamed differently on two devices** split its notes (14 and 1 in the test). Decided 2026-12-02: the later rename wins and
  nothing is split. That needs P1 below, because a folder's id is its path today, so a rename is only many notes that each changed folder.
- **F5. The session cookie reaches the page.** Stronger: do the sign-in and the token exchange in Rust so the page holds only the 15-minute
  token; and set a content security policy (`csp` is `null`). Do both before sharing brings other people's notes into the page. Accepted
  by the owner as planned. [M] [04 A2]
- **F7. Storage, in plain words.** The server keeps up to 30 older versions of every note (at least the 5 newest; fewer of a big note). A
  device remembers only a fingerprint and the version number of each note it last synced, not its text. When two devices changed the same
  note, the sync asks the server for the version this device started from and merges both edits against it (`get_rev`); without it, two
  edits at different lines of one note would become a "conflict copy" instead of merging. A device that was offline for long needs an
  older version, hence so many. They also feed a later "Version history". Pictures are kept as text inside the database. Both use the
  free plan's 1 GB. Nothing to do now: V10 shows how fast it grows. If it grows too fast, a device could keep the text it last synced
  itself (more local state) and the server could keep only a few versions, or pictures could move to file storage. [04 A3, Not in this plan]
- **F9 (fixed in migration 005, applied 2026-12-03): a push or a picture upload that loses the race against `delete_vault` answered 400
  (SQLSTATE 23502) instead of 403.** When the call had passed `require_member` and then waited on the scope row that `delete_vault` holds,
  the row was gone when it got the lock and the insert failed on a null (the picture failed on a foreign key, 23503 = 409). Nothing was stored.
  Fixed in `push` and `put_blob` (PT403 when the vault is not there after the lock) and checked with two connections on a Neon branch
  (`server/tests/race.mjs`): before the fix 23502 and 23503, after it PT403, also against `delete_account`. A transient 401 from the Data API
  was seen twice under that load (the app retries once).
- **F11. The other device keeps the picture of a note that a sync deleted** until a sweep runs. Harmless (phone storage only).
- **F15 (fixed in `fa25e1b`, not released yet): a sync that failed for lack of network was not started again when the
  network came back.** Found by you in V15 on the OnePlus, 2026-12-03: data and Wi-Fi off, a note made, data on; the mark stayed on "could
  not reach the sync service" and "Sync now" settled it (the note arrived on the server). Two causes: `useSync` had no trigger for the
  network coming back (it starts at mount, focus, 5 s after a change, sign-in and the 10-minute poll), and on Android the WebView never
  fires `online` (`navigator.onLine` stays true) while the manifest has only `INTERNET`. Fix: `useSync` also syncs on the window's
  `online` event, and the manifest asks for `ACCESS_NETWORK_STATE` (a normal permission, no prompt). Checked on the emulator with the
  debug build: Wi-Fi and data off, "Sync now" gives the error, both on again, and the mark is back to "Synced at" within 3 seconds
  without a tap (before: it stayed on the error). Left out: a timed retry after other failures ("paused for a minute, it goes on by
  itself" for too many changes still waits for the next trigger; at most a minute, add a retry if it shows). Re-test on the OnePlus
  once the next release is installed (see V23). [S] [04 A5]

## Planned work (ids of plan 04, and P and A ids of this file)

Before anyone else signs in:

- **C5. Account delete** [M] (built 2026-12-03; in the app it ships with the next release), first of phase C, because a person must be able
  to leave before their address is collected. What was done: the spike (Neon Auth's own `delete-user` answers 404 to a signed-in session
  and has no setting, so the database function deletes the Neon Auth user itself), migration 005 (`delete_account()`, a one-day list of
  deleted ids so a token that is still valid cannot make the profile again, and the F9 fix), applied to `main` and checked live with a
  throwaway address (it deleted itself and signed up again as a new account), the SQL tests (`server/tests/sync.test.sql`: cascade, the
  Neon Auth user, a refused delete, a free account, tokens), and in the app **Delete account…** (Settings, Account) and **Delete synced
  copy…** (a synced vault in Settings, Vaults, calls `delete_vault`), both with a confirm bar. Tried on the emulator with the debug
  build: both buttons did what they say, the app went back to the sign-in form with a one-line notice and the vault showed "Sign in to
  sync this vault". The details are in `server/README.md`. **Left out on purpose:** "Download my synced copy" (the notes are plain files on
  every device; the Account panel does not offer it). **Left:** the real apps (Windows and the OnePlus) with the release that has it
  (V24); the other devices of a deleted account learn of it at their next sync ("This account no longer has access to this synced
  vault", then signed out); sharing (D1) must stop a delete while another member is in a vault, which PT409 already does. [04 C5, A3]
- **A1 step 3. The mail text of the sign-in code** [S]: needs O4. [04 A1]

Wave 3:

- **C2. Device list and "sign out other devices"** [M]. Spike first: do `list-sessions`, `revoke-session`, `revoke-other-sessions` exist on
  this Neon Auth and work with the cookie from `plugin-http`. [04 C2]
- **C3. Version history and restore** [M] (built 2026-12-03; in the app it ships with the next release). What was done: migration 006
  (`list_revs(scope, id)`: the current version and the kept old ones, newest first, with who pushed it and its size; members only; tried
  on a Neon branch, applied to `main`, the Data API schema refreshed), `Remote.listRevs`, and in the app **Version history…** in the
  "…" menu of a note (only when the vault syncs): a list of the versions, the text of the chosen one beside the note now, and **Restore
  this version**. Restore first syncs, fetches the pictures that version links (so none is missing), then puts the old title and text in
  the note as an ordinary edit, so it syncs as a new version and the text it replaced stays in the list. Tried on the emulator with the
  debug build and a throwaway paid account (made, used and deleted again through the app): five edits gave six kept versions, the dialog
  listed them, Restore put the first text back and the server held it as version 7. **Left out on purpose:** a diff view (two plain texts
  are shown), restoring a deleted note's version (the Trash does that), and restoring one picture. A version is one sync, not one
  keystroke, which the dialog says. **Left:** the real apps with the release that has it. [04 C3]
- **C4. Diagnostics** [S] (built 2026-12-03; in the app it ships with the next release): **Copy diagnostics** in Settings, Account puts
  a few plain lines on the clipboard: app version, the webview, the time, the account id with plan and storage, each vault that syncs on
  this device (its server id, how many things it tracks, state, last good sync) and the last 20 syncs of this run with their result
  (`src/lib/sync/syncLog.ts`, `diagnostics.ts`). No note text, titles, paths or email address. `server/README.md` has a section on what
  to look at when someone reports a missing note (the account id finds the account, then `sync.docs`, `sync.doc_revs` and the
  trash flag). Tried on the emulator: the paste showed the vault and seven syncs. **Left:** the real apps with the release that has
  it. [04 C4]
- **P1. Stable folder ids** [M], from F3 and plan 03's prerequisite 4. A folder gets an id of its own in the folder list, and a note
  points to the id, so a rename is one change to one record and the later rename wins. On disk nothing changes (a folder is still a
  directory). Sketch [M]: the id is kept in the sync state, and a rename is recognised when the notes of a vanished folder turn up
  together under a new path. Spike first; extend the random multi-device test with two devices renaming the same folder, and do it
  before D2, which needs the same ids.
- **P2. Keep unknown frontmatter keys** [S to M], from plan 03's prerequisite 6: the note parser keeps only `id`, `title`, `folderId`,
  `createdAt`, `updatedAt` and `order`, so a key an older or newer build wrote is dropped on the next rewrite, and there is no schema
  version. Needed before a second app version writes new keys. [03]
- **P3. The server collects unused pictures** [M], from prerequisite 9: the local sweep removes pictures no note links, but the server
  never does, so they count against the 250 MB until the vault is deleted. [03]
- **A6. Zip export** [M], decided 2026-12-02, built 2026-12-03 (in the app it ships with the next release): a vault can be exported as a
  .zip, and **Delete** on a vault offers it first. What was done: Settings, Vaults has **Save as zip…** on every vault (also the only
  vault of a phone); on a phone **Delete** has **Save as zip first…** beside it, and its Delete button waits while the zip is made.
  `src/lib/vaultZip.ts` (tested with a fake disk and fflate's unzip) zips the folder as it is on disk, file by file, so unzipping gives a
  vault the app opens: notes, `.tasks`, `.trash`, pictures and empty folders, but not `.graphene` (this device's sync state and the
  vault's id), `*.tmp` or links; a file that cannot be read stops the export. On a computer a Save As dialog
  (`dialog:allow-save`); on a phone the zip is built in the app's storage and `ExportBridge` in `MainActivity.kt` opens the system's
  "Save as" screen (Downloads, Drive, ...) and copies it there, with no manifest change and no storage permission. **Not checked:** the
  desktop Save As dialog in a built Windows app (only the shared file code was); **left out on purpose:** a share-sheet button, exporting
  only a folder, and flushing the open editor first (the last 800 ms of typing can miss the zip). [02 open 2; audit #2 and Round 8]

Phase D, sharing, after A to C and the website:

- **D1. Invites and members** [M], migration 007 (005 is C5, 006 is C3), plus the invite mail from the Vercel function (O4). [04 D1]
- **D4. Rename `shared` to `assistantAccess`** [S]: read either key, write both for good (an installed MCP bundle reads only `shared`); the
  UI text stays "Share with AI assistants". Not started: the new name is nowhere in the code yet. [04 D4]
- **D2. Mounts** [L], the riskiest piece: the partition spike first, then one engine run per shared folder, with a random multi-user test
  at 2,000 runs. [04 D2]
- **D3. Sharing UI** [M], **D5. Shared trash** [S], **D6. Activity feed** [S], **D7. When a plan ends** [S]. [04 D3, D5 to D7]

Deferred: Google's developer verification for sideloaded apps (the testers can sideload it, 02 open 5). Not planned at all: live
co-editing, a viewer role, end-to-end encryption, background sync, iOS, OAuth sign-in, object storage for images, the Play Store (a new
personal account needs a closed test of 12 testers for 14 days) and F-Droid.

## A. The Android app

Product items; none blocks sync. Decided 2026-12-02: the round "+" and the current menus look fine (no `[...]` menu on the list, no
extra "+" on the Tasks list screen), a note opens without the keyboard (done), and the share target is skipped.

- **A2. A search field in the list that filters in place** (it opens the palette now). [02]
- **A3. Swipes:** between the two tabs, from the note edge for Back. [02]
- **A4. Quick capture and widgets** (deferred). [02]
- **A5. Vaults:** order by hand, an icon or colour, moving a note between vaults. [audit Round 8]
- **A6.** is the zip export, built 2026-12-03 (see Planned work).
- **A7. A monochrome layer** for the themed icons of Android 13 and later. [02 App icon]
  - The owner designs the custom logo and icons by hand in the Figma draft "Graphene app icons (draft)" (https://www.figma.com/design/d3eILSsuPnQ79HH0jPHEUT), which holds the current icons as editable vectors; the monochrome layer is designed there too, then everything is regenerated (see the page's notes).
- **A8. Small things from the audits:**
  - the status-bar icons do not follow the app's Theme setting (#33);
  - a tapped toolbar button keeps its hover look until the next tap (#20);
  - the "+" overlaps the Trash drop zone while a note is held;
  - a haptic tick and a lift animation when a row is picked up;
  - moving a task to another list by drag (the menu's "Move to list" does it);
  - a drag with a pen on a tablet, and landscape;
  - the `FORTIFY: pthread_mutex_lock` abort in the crash log when Back leaves the app (in every exit, not investigated);
  - the "Download" rows of "Add synced vault" sit loosely beside the vault name at 354 px;
  - when the keyboard opens the editor takes its final height at once while the keyboard slides in, so a blank band shows between the
    toolbar and the rising keyboard for about a quarter second (Gboard, OnePlus; nothing is covered; going back is the same in reverse).
- **A9. The code audit's leftovers:** the recommendations of #21, the one flag shared by the drawer and the list screen when the window
  rotates across 600 px, the shell leftovers of #12. Details in `docs/audits/2026-11-27-android-code-audit.md`, "Left alone, and why",
  "Recommendations" and "To check".

## K. The desktop app and performance

From `AGENTS.md`, "Open items and reference numbers".

- **K1. Small bugs:** the image cache is keyed by path only (a replaced file keeps its old picture until a restart); an animated WebP over
  2000 px is scaled down to one frame; the 3-second poll cannot see an outside write that keeps the same time and size; `useTasks` of a vault
  that vanished may read as no tasks while the missing-vault bar shows (seen again in V6: after Try again on a missing vault the Tasks stay
  empty until the next focus); `.app__sidebar` has the same hidden-visibility transition the task
  details pane had.
- **K2. Seen once, never confirmed fixed:** a click on a dialog's backdrop leaves the focus on `<body>`; a blue focus ring round the whole
  sidebar tree after the first click on a note while a draft's textarea had the focus.
- **K3. Measure:** 5k and 50k startup after wave 2; the update dialog's unsaved-text hold (no update was available to drive it); a look by
  eye over the snapped font sizes, gaps, tints, weights and scrollbars in both themes (left to you).
- **K4. On a 20k vault:** the search palette finds text in the last batch of bodies about 0.9 s after `bodies-read`, rename and move take
  1.3 to 3 s each during the load, the task store makes about 22 `exists` and 18 `read_text_file` calls per focus rescan, and the sweep of
  unused pictures after Empty trash lands a few seconds later.
- Left out on purpose, so not items: virtualising the tree, a chunked reading view, a Rust-side search index, a file watcher.

## How the work is done

Small commits that each pass `npx tsc --noEmit`, `npx vitest run` and `npx biome check --line-ending=crlf src mcp`; a GitNexus
`detect-changes` before each commit; `AGENTS.md` and the plans kept in step; a server change is a numbered migration tried on a Neon branch
first; tests sign in only as `delivered@resend.dev`; nothing is pushed or tagged except what you approve (the go-ahead of 2026-12-02 covered the branch and the tag of v1.9.0); the Resend key never goes
into chat or the repo; and while I use the Windows debug build your own Graphene must be closed, because every Graphene build on the PC
shares one stored sign-in.

## Last step: clean up the test leftovers

**Only when everything above is implemented and checked and the release is ready to go** (you asked for this on 2026-12-03). Until then
the leftovers stay, because later passes reuse them. Nothing here is deleted without your yes at that moment; the list is what was known
on 2026-12-03, so look again at what exists then.

- **The `V15test` vault** (a folder "Box" and a few test notes) on the OnePlus and on your account: delete it in the app (Settings,
  Vaults, Delete), which also removes the server copy; then check `sync.scopes` for your account (`8050c7b1-…`) shows only your own
  `Notes` vaults and `sync.profiles.used_bytes` matches (`sync.recount`).
- **The test account `delivered@resend.dev`:** delete the vaults it still owns, and decide whether the account itself stays as the test
  identity (it is paid, by hand) or goes too (the account delete of C5 does it, and is a good last test of C5).
- **The emulator** (`Medium_Phone_API_37.0`): sign out, uninstall the debug build, `adb forward --remove`, `adb emu kill`, and reset
  `wm size`, `wm density` and `font_scale` if a pass left them changed.
- **The OnePlus:** only your own things remain on it (the release app, the `Notes` vault, the hotmail sign-in if you want to keep it);
  nothing of mine should be in `/data/local/tmp` or in `adb forward --list`.
- **The PC:** the Windows debug build and its config swap (`owner-session.bak.json`) are gone from your profile and the Credential
  Manager entry is your own session; delete old `target\debug` builds if you want the disk back.
- **Neon:** no test branches or snapshots left (four test branches were deleted on 2026-12-03, the last two, `c5-delete-account` and
  `c5-f9-before`, with your yes; the branch `scratch-c3-list-revs` where migration 006 was tried is still there and goes with your yes), the free plan kept, and `history_retention_seconds` still what the privacy policy says. The test profiles left in `sync.profiles` (`spike-1@graphene.test`, `spike-3@graphene.test` and
  `android-check@graphene.test`, with their users in `neon_auth.user`) are from the first tests with made-up addresses: remove them too. The
  rows of `sync.deleted_users` (one per deleted account) are forgotten by the next account delete after a day; nothing to do.
- **Release page:** only real releases and their tags; no draft left over.
- **Vercel and Resend:** the website serves the real policy and terms (O2), not the placeholders; no test key or test address remains in
  either dashboard.
