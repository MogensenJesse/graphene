# Open items: everything the plans, the audits and AGENTS.md leave open

Status: written 2026-12-02, updated the same day with the owner's answers and on 2026-12-03 with the results of wave 1. Struck through means done or settled; the rest is open.
Nothing in this file is built, except where an item says so. It adds no design: each item says who does it, how big it is, what it needs,
and where the detail is. When an item is done, strike it through, as in the other plans.

Sources: [02-android-app.md](02-android-app.md), [03-cloud-sync-and-collaboration.md](03-cloud-sync-and-collaboration.md),
[04-sync-production-and-sharing.md](04-sync-production-and-sharing.md), `docs/audits/`, the "Open items and reference numbers" bullet of
`AGENTS.md`, and the hand-over note of the sync work.

Who: **me** is Claude in a session. **you** is the owner: a decision, something on your own machine, or something only you have.
Sizes as in plan 04: S up to a week, M 2 to 4 weeks, L 1 to 3 months (estimates). An item that sits in several places is listed once.
Items the owner skipped are not listed.

## Order

| Wave | What | Who | Needs |
|---|---|---|---|
| 1 | **One go:** every V item and B6, the signed draft release | me | **Ran 2026-12-03** (see V); left: V14 (your inbox), the data on/off and keyboard parts of V15 and V18, V22 (your DNS) and the updater step of V17 (after you publish) |
| 2 | Before anyone else signs in: the privacy policy and terms on the website (O2), C5 account export and delete, A1 step 3 mail text | you and me | the website (O4) |
| 3 | C2 devices, C3 version history, C4 diagnostics, P1 stable folder ids, A6 zip export | me | |
| 4 | D1 and the invite mail, D4, the D2 spike, then D2, D3, D5, D6, D7 | me and you | the website with a download page (O4) |
| any | F items (decide), A items (Android product), K items (desktop) | you decide, then me | |

## O. Only you can do these

- ~~**O1. Go-ahead for B6, the signed release.**~~ Given 2026-12-02. It includes pushing the branch and the tag of the draft release;
  nothing has been pushed or tagged so far. It runs in wave 1 (V16, V17). [04 B6]
- **O2. Privacy policy and terms** (decision 9). I drafted both from these docs (2026-12-02), in `docs/legal/privacy-policy.md` and `docs/legal/terms.md`;
  the top of each lists what only you can fill in or confirm (who the controller is, a contact address, the country, how long Neon keeps
  history). They are drafts, not legal advice. You review them and put them on the website (O4: its pages for them exist as placeholders, linked from the footer). They
  must exist before the first people outside you use the sync. [04 decisions; 03 Accounts]
- ~~**O3. The phone.**~~ Done 2026-12-03: it dropped off USB once in the middle of wave 1 and came back; the signed v1.9.0 APK now runs on it (it
  updated v1.8.0 in place, data kept) and I ran V15, V18, V19 and V20 (see V). I did not enter the lock code or change a phone setting.
- **O4. The website.** Made 2026-12-02, in its own folder `D:\graphene-website\` (its own git repository, no remote yet): a static page with a
  download link to the newest GitHub release, and placeholder pages for the privacy policy and the terms, linked from the footer. It is the Vercel project `graphene-website`, live at
  https://graphene-website-mogensenjesses-projects.vercel.app, and the domain `graphene.jessemogensen.be` is added to it. **You add one DNS
  record at Versio:** a CNAME for `graphene` pointing to `5cb56c9b02ffdcff.vercel-dns-017.com` (Vercel then issues the certificate by
  itself; `cname.vercel-dns.com` also works). The project is deployed by upload and is not connected to GitHub yet: connect it when the folder has a GitHub
  repository (your call to create one). The `api/invite` function comes with D1 and goes into the same project; it needs the
  Resend key as an environment variable on Vercel, which you set there (never in chat or the repo). The same function carries the custom
  text of the sign-in code mail (A1 step 3). [04 D1, A1]
- ~~**O5. Outlook spam.**~~ Seems fixed (owner, 2026-12-02). [04 A1]

## V. Verify what is built

Wave 1 ran on 2026-12-03 on the Windows debug build, the emulator (API 37, x86_64) and the draft release v1.9.0. A struck-through item is
done, with what was seen. What is left needs you (your inbox, your DNS, your publish) or a phone setting that I do not change.

- ~~**V1. Rebuild** the Windows debug exe and the APK.~~ Done: both rebuilt (35 s each with a warm cache).
- ~~**V2. C1 in the running app:** the ring in its three states, Sync now, and the clash notice with a real same-line conflict.~~ Done on
  Windows and the emulator: the ring showed idle ("Synced at 08:57."), syncing and the error state (the free-plan sentence, back to idle
  once the plan was paid again). A same-line edit on both devices (the emulator offline) kept the local text in "Alpha" and the other in
  "Alpha (conflict copy)", with the notice; both devices converged. On the phone: V15.
- **V3. C6 live:** an idle poll (every 10 minutes now) that makes one `head` call and nothing else. Measured on the Windows debug build by counting the app's IPC calls across a poll: a poll made **one `head` call, plus one `/token` call** when the 15-minute token had expired (2 HTTP calls, no `pull`, no `push`, no note read), **and one write of `.graphene/sync.json`** (F14, fixed since). It is not "nothing else", but it is cheap and as designed. A second 10-minute window was disturbed by window events (a minimise and a drag that were not mine, each a focus sync), so it only agrees. [S] [04 C6]
- ~~**V4. The progress line on a 5k vault**~~ Done: seen on the 5,510-document vault; the upload took 33 s.
- ~~**V5. The whole `server/tests/sync.test.sql`**~~ Done: it passed on a fresh Neon branch with 001 to 004 and no `FAILED`; the branch is
  deleted.
- ~~**V6. B1 rows not run**~~ Done, and it found three bugs (F10 to F13 below): image paste through the UI (the note links
  `attachments/<id>.png` and the other device shows it); steps and due dates; a task moved between lists; the same task field edited on
  both devices; a note with a picture in a folder that is renamed (the link becomes `../attachments/...` and renders on both); a note with
  a picture that is trashed and deleted (the picture is swept); folder drag and drop with real mouse events; the over-6-MB picture (the
  sender's status sentence names it; the other device shows the "image" placeholder); and F2 (no empty directory in `.trash`).
- ~~**V7. A throttled network and the first download of a big vault**~~ Done on the emulator throttled to 1.5 Mbit with 100 to 300 ms of
  delay: the first download of the 5k vault took about 17 minutes, the app stayed usable and the progress line moved. A weak signal on the
  phone itself is not tried.
- ~~**V8. An unplugged drive**~~ Done.
- **V9. The session store:** done on Windows (Credential Manager entry `sync-session.com.graphene.app`) and on the emulator (the keyring
  file `keyring-default.xml`); a broken store falls back to `localStorage` and is moved back at the next start. A locked store on a real
  device is not tried.
- **V10. A big, heavily edited vault against the 250 MB limit.** Measured, not run to the limit: the server counts payload plus 256
  bytes per row for a revision, `used_bytes` counts the logical bytes (the 5k vault is 42.4 MB logical and about 31 MB in the database).
  So the limit is a count of what the user wrote, not of what Neon stores. Still open: how fast kept revisions grow in a vault that is
  edited for weeks. [M] [04 A3, A4]
- ~~**V11. The lock order of `delete_vault`** against a push at the same time~~ Done: both lock the scope row, then the owner's profile row
  (003 lines 83 to 85 and 259 and 260), so no deadlock is possible. A live race of 20 runs, in both orders, against the Data API: the
  delete waits for a push that started first; a push after a delete gets 403 (and sometimes 400, F9). Nothing was stored.
- ~~**V12. Plan 03's prerequisite refactors 3 to 13**~~ Done: 3, 5, 7, 8, 10, 11 and 12 are built in another shape and are struck in plan
  03; 4 (P1), 6 (P2), 9 (P3) and 13 (D4) are open and listed in this file.
- ~~**V13. The desktop app after the Android work**~~ Done.
- **V14. Sign-in with a non-test address on the Windows release app and on the OnePlus.** Open, **you:** it needs your own inbox. [S] [04 A1]
- **V15. The OnePlus at 354 px with its real 90 % font.** Done on the phone (2026-12-03, the signed v1.9.0 APK installed over v1.8.0 with
  `adb install -r`: same signing certificate, the `Notes` vault kept, first-install date unchanged): the sign-in form fits (the field and the
  button stay above the keyboard; the code arrived and the sign-in worked); a vault downloaded from the server (the "Download" rows of
  "Add synced vault" sit loosely beside the name, a small look nit); a change from the Windows signed exe arrived on the phone, and a line typed on
  the phone reached the server (seq 27) and the Windows vault; the real Back key goes editor to read view to list and, at the list root,
  leaves the app; Home in the middle of typing saves at once (the text reached the server as seq 28) and the app comes back where it was.
  **Not done:** mobile data off and on (a phone setting, so I leave it to you: turn data off in the notification shade, edit, turn it on,
  and watch the sync mark settle). I cleaned up: the test vault is deleted from the phone, the test account is signed out there, only
  `Notes` is left. [S] [04 A5]
- ~~**V16. The CI release build of the APK**~~ Done: the draft release v1.9.0 has the signed APK (versionCode 1009000, only the INTERNET
  permission, v3 signature, arm64).
- **V17. B6 itself:** the draft release v1.9.0 exists (branch and tag pushed, O1) with the installer, its `.sig`, `latest.json`, the MCP
  bundle and the APK; the signature verifies against the public key in `tauri.conf.json` and the changelog text is right. The HTTP host scope works in the signed Windows exe from the draft (the unpacked installer, run under
  the harness): it synced at start with the stored test sign-in, and a note edited on disk went up on the focus (seq 26, rev 2 on the server). Not
  possible: the updater from the previous version, because a draft is invisible to it; it is checked after you publish. [S] [04 B6]
- **V18. The Android release build:** permissions looked at (INTERNET only). On the phone's own keyboard (Microsoft SwiftKey, AZERTY) the
  editor and its format bar sit above the keyboard and the caret stays in view. **Not done:** another keyboard such as Gboard (a phone
  setting), measuring the keyboard animation, split-screen, and the rest of plan 02's checklist on a real device. [S] [02]
- ~~**V19. The app icon on a real phone:** the Recents card and the Android 12 start screen show the Graphene logo.~~ Done on the emulator
  and on the OnePlus: the start screen shows the hexagon mark in a rounded square while the app loads, and the Recents card shows the hexagon
  beside the live list. [S] [02 App icon]
- ~~**V20. Opening a note on a phone** shows it without the keyboard; tapping Edit opens the keyboard with the caret in the text.~~ It
  failed first (Edit opened the editor with no focus: F13), fixed in `9a07ef0`, checked on the emulator with real taps and then on the OnePlus
  (the signed v1.9.0): a note opens with no keyboard, Edit raises it with the caret at the end of the text.
- ~~**V21. The "..." change (A1).**~~ Done: on the desktop no row draws a "..." (notes, folders, lists, groups), right-click, the menu key
  and Shift+F10 open the menu, and the touch emulator still shows it.
- **V22. The website** after the DNS record (O4): the Vercel address loads (checked); `graphene.jessemogensen.be` waits for your CNAME at
  Versio (no record seen on 2026-12-03), then check the certificate, the Download link and the footer links. [S]

## F. Found, and what was decided

- ~~**F1. A delete of a task list beats a task added offline to it,** and the task has no Trash.~~ Accepted as a known limit
  (2026-12-02). [04 B1]
- ~~**F2. Empty `.trash/<old folder>/` directories** after a sync renames, moves or deletes a folder.~~ Fixed (`76cb9df`): a sync that takes
  a folder away removes its empty copy in the trash, and one that holds something stays. Empty ones from older syncs stay (they are
  harmless). A live look is part of V6. Trashed notes still keep the folder name they had when they were trashed. [04 B1]
- **F3. A folder renamed differently on two devices** split its notes (14 and 1 in the test). Decided 2026-12-02: the later rename wins and
  nothing is split. That needs P1 below, because a folder's id is its path today, so a rename is only many notes that each changed folder.
- ~~**F4. Only the open vault syncs by itself.**~~ A vault you open syncs at once (`useSync` runs when the vault changes), then on focus,
  5 seconds after a change and by poll; another synced vault waits for Sync now. Accepted (2026-12-02). [04 A5]
- **F5. The session cookie reaches the page.** Stronger: do the sign-in and the token exchange in Rust so the page holds only the 15-minute
  token; and set a content security policy (`csp` is `null`). Do both before sharing brings other people's notes into the page. Accepted
  by the owner as planned. [M] [04 A2]
- **F6. The Neon free plan.** Measured 2026-12-02: the first call after the compute had suspended took 1.3 s (the Data API refused it with
  401 once; the app already retries) and the next ones 24 to 56 ms, so a person sees nothing of it. The free plan has 100 compute hours a
  month and this compute is 0.25 CU, so it can be awake about 400 hours a month, not all 730. A window that polls every 2 minutes keeps it
  awake all the time (it was up for 55 minutes straight when I looked). **Done (`2274137`, the owner's yes):** the poll is
  every 10 minutes (30 after an hour without activity) instead of 2 and 10. A change made here still goes up after 5 seconds, and a device
  you come back to syncs on focus; only a change from another device waits longer. [04 C6, Risks]
- **F7. Storage, in plain words.** The server keeps up to 30 older versions of every note (at least the 5 newest; fewer of a big note). A
  device remembers only a fingerprint and the version number of each note it last synced, not its text. When two devices changed the same
  note, the sync asks the server for the version this device started from and merges both edits against it (`get_rev`); without it, two
  edits at different lines of one note would become a "conflict copy" instead of merging. A device that was offline for long needs an
  older version, hence so many. They also feed a later "Version history". Pictures are kept as text inside the database. Both use the
  free plan's 1 GB. Nothing to do now: V10 shows how fast it grows. If it grows too fast, a device could keep the text it last synced
  itself (more local state) and the server could keep only a few versions, or pictures could move to file storage. [04 A3, Not in this plan]
- ~~**F8. `package.json` showed as modified.**~~ It was only Git's line-ending bookkeeping on Windows (the file is identical to the committed
  one); `git add` cleared it. The Tauri version trap (`@tauri-apps/api` must stay on the same minor as the Rust crate) is now a note in
  `AGENTS.md`, under "Gotchas".
- **F9. A push or a picture upload that loses the race against `delete_vault` can answer 400 (SQLSTATE 23502) instead of 403.** Found
  in V11: when the call has passed `require_member` and then waits on the scope row that `delete_vault` holds, the row is gone when it
  gets the lock and the insert fails on a null. Nothing is stored; the app shows an error until the next sync, which then gets PT403.
  Fix [S]: in `push` and `put_blob`, `if not found then raise ... 'PT403'` after the `for update` select; fold it into migration 005 with
  C5. A transient 401 from the Data API was seen twice under that load (the app retries once). [V11]
- ~~**F10. Delete forever and Empty trash did not start the 5-second sync.**~~ Fixed 2026-12-03: `useSync` returns `syncSoon`, which asks for the same
  sync a moment later, and `App` calls it after Delete forever and Empty trash (the trash stays out of `syncKey`: it is also read again after a
  sync and when its bodies load, which would ask for more). Seen live on the emulator: Delete forever confirmed at 09:58:19 UTC, the server held the
  doc as deleted at 09:58:27, with no focus or poll in between. Empty trash is the same call; a trash big enough that emptying takes over 5
  seconds goes up in two syncs. [V6]
- **F11. The other device keeps the picture of a note that a sync deleted** until a sweep runs. Harmless (phone storage only). [V6]
- ~~**F12. Tasks of the default list did not sync in a vault with no custom list or group** (no `.tasks/index.json`).~~ Found in V6 and
  fixed in `9a07ef0`: the engine always lists the default list's file; a test is added. A vault that had such tasks catches up at its next sync.
- ~~**F13. Edit on a phone opened the editor with no focus and no keyboard** (V20).~~ Fixed in `9a07ef0`; checked on the emulator.
- ~~**F14. A quick poll rewrote `.graphene/sync.json` every time**~~ with the same content. Fixed 2026-12-03: `syncVault` saves in its `finally` only when
  it did something; a poll that ends after its one `head` call (or fails before it) leaves the file alone. The poll test asserts it. [V3]

## Planned work (ids of plan 04, and P and A ids of this file)

Wave 1:

- ~~**B6. Release pipeline** [S]~~ Done 2026-12-03: the draft release v1.9.0 is built and signed (V16, V17). **You** decide when to publish it;
  the updater from the previous version can only be checked after that.

Before anyone else signs in:

- **C5. Account export and delete** [M], first of phase C, because a person must be able to leave before their address is collected.
  Spike: can a user delete themselves in Neon Auth (`delete-user`) and does it need switching on. Then migration 005 `delete_account()`
  (D1 then becomes 006), the app's "Delete account and synced copies" with a confirm bar, a button for `delete_vault` (not built yet),
  an SQL test for the cascade, and a live check that the address can sign up again. [04 C5, A3]
- **A1 step 3. The mail text of the sign-in code** [S]: needs O4. [04 A1]

Wave 3:

- **C2. Device list and "sign out other devices"** [M]. Spike first: do `list-sessions`, `revoke-session`, `revoke-other-sessions` exist on
  this Neon Auth and work with the cookie from `plugin-http`. [04 C2]
- **C3. Version history and restore** [M]: migration `list_revs`, a "Version history..." dialog, Restore as a normal local edit. [04 C3]
- **C4. Diagnostics** [S]: "Copy diagnostics" in Account, and a section in `server/README.md` on what to look at when someone reports a
  missing note. [04 C4]
- **P1. Stable folder ids** [M], from F3 and plan 03's prerequisite 4. A folder gets an id of its own in the folder list, and a note
  points to the id, so a rename is one change to one record and the later rename wins. On disk nothing changes (a folder is still a
  directory). Sketch [M]: the id is kept in the sync state, and a rename is recognised when the notes of a vanished folder turn up
  together under a new path. Spike first; extend the random multi-device test with two devices renaming the same folder, and do it
  before D2, which needs the same ids.
- **P2. Keep unknown frontmatter keys** [S to M], from plan 03's prerequisite 6: the note parser keeps only `id`, `title`, `folderId`,
  `createdAt`, `updatedAt` and `order`, so a key an older or newer build wrote is dropped on the next rewrite, and there is no schema
  version. Needed before a second app version writes new keys. [V12]
- **P3. The server collects unused pictures** [M], from prerequisite 9: the local sweep removes pictures no note links, but the server
  never does, so they count against the 250 MB until the vault is deleted. [V12]
- **A6. Zip export** [M], decided 2026-12-02: a vault can be exported as a .zip (notes, tasks, pictures), and **Delete** on a vault offers
  it first. On a phone the zip has to be handed to the share sheet or saved to Downloads, which needs a small piece on the Android side.
  [02 open 2; audit #2 and Round 8]

Phase D, sharing, after A to C and the website:

- **D1. Invites and members** [M], migration 005 (006 if C5 is built first), plus the invite mail from the Vercel function (O4). [04 D1]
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
extra "+" on the Tasks list screen), a note opens without the keyboard (V20), and the share target is skipped.

- ~~**A1. Drop the "..." buttons on the desktop.**~~ Done 2026-12-02 (`19ce185`): the rows of notes, folders, task lists and groups draw the
  "..." on a touch screen only (there it is the only sign that a row has a menu); a mouse has right-click and the menu key. The "More
  actions" button in a note's header stays. A look in the running app is V21.
- **A2. A search field in the list that filters in place** (it opens the palette now). [02]
- **A3. Swipes:** between the two tabs, from the note edge for Back. [02]
- **A4. Quick capture and widgets** (deferred). [02]
- **A5. Vaults:** order by hand, an icon or colour, moving a note between vaults. [audit Round 8]
- **A6.** is the zip export, listed under Planned work.
- **A7. A monochrome layer** for the themed icons of Android 13 and later. [02 App icon]
- **A8. Small things from the audits:**
  - the status-bar icons do not follow the app's Theme setting (#33);
  - a tapped toolbar button keeps its hover look until the next tap (#20);
  - the "+" overlaps the Trash drop zone while a note is held;
  - a haptic tick and a lift animation when a row is picked up;
  - moving a task to another list by drag (the menu's "Move to list" does it);
  - a drag with a pen on a tablet, and landscape;
  - the `FORTIFY: pthread_mutex_lock` abort in the crash log when Back leaves the app (in every exit, not investigated).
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
first; tests sign in only as `delivered@resend.dev`; nothing is pushed or tagged except what you approved (O1); the Resend key never goes
into chat or the repo; and while I use the Windows debug build your own Graphene must be closed, because every Graphene build on the PC
shares one stored sign-in.
