# Open items: everything the plans, the audits and AGENTS.md leave open

Status: written 2026-12-02 and updated the same day with the owner's answers. Struck through means done or settled; the rest is open.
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
| 1 | **One go:** every V item and B6, the signed draft release | me | your heads-up that the phone is connected (O3); your own Graphene closed while I use the debug build (it shares the stored sign-in) |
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
- **O3. The phone.** You attach the OnePlus and tell me; then I run wave 1 in one go (V14, V15, V18 and V19 need it). It did not show up
  on USB on 2026-12-02.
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

All of these run in wave 1, with the Windows debug build, the emulator and, once it is connected, the phone.

- **V1. Rebuild** the Windows debug exe and the APK. Both are older than C6 and C1, so nothing below was seen in them. [S]
- **V2. C1 in the running app:** the ring in its three states, Sync now, and the clash notice with a real same-line conflict between two
  devices; later on the phone. [S] [04 C1]
- **V3. C6 live:** an idle poll (every 10 minutes now) that makes one `head` call and nothing else. [S] [04 C6]
- **V4. The progress line on a 5k vault** ("Sending 1,200 of 5,510...", "Receiving 40%..."); only the fakes ran it. [S] [04 B2]
- **V5. The whole `server/tests/sync.test.sql`** on a fresh Neon branch with migration 004; only a cut-down copy with the head assertions
  ran. I delete the branch afterwards. [S]
- **V6. B1 rows not run:** image paste through the UI; steps and due dates; moving a task between lists; the same task field edited on both
  devices; a note with a picture in a folder that is then renamed (the relinking); a note with a picture that is deleted; folder drag and
  drop; what the other device shows for the over-6-MB picture; and that a folder a sync takes away leaves no empty directory in `.trash`
  (F2). [M] [04 B1]
- **V7. A throttled network** (a limiter on Windows, a weak signal on the phone) and the first download of a big vault on the phone. [S] [04 B2]
- **V8. An unplugged drive** under a vault (`VaultLooksWiped`, the missing-folder bar). [S] [04 B3]
- **V9. The session store:** a sync with the new credential storage, and a locked or broken store on a real device. [S] [04 A2]
- **V10. A big, heavily edited vault against the 250 MB limit,** which also checks the 256-byte row cost and how fast kept revisions grow.
  This sets whether the limit stays. [M] [04 A3, A4]
- **V11. The lock order of `delete_vault`** against a push at the same time (reasoned, not tested). [S] [04 A4]
- **V12. Plan 03's prerequisite refactors 3 to 13,** one by one against the code: strike through the ones that are built (many were built in
  another shape), turn the rest into real items. [S] [03]
- **V13. The desktop app after the Android work:** the table change and the `IS_ANDROID` rules, a narrow desktop window, the AI-assistants
  section with real MCP data (its card was seen with a stub). [S] [audits]
- **V14. Sign-in with a non-test address on the Windows release app and on the OnePlus** (done on the emulator only). [S] [04 A1]
- **V15. The OnePlus at 354 px with its real 90 % font:** the real Back and Home presses, mobile data off and on, a change from another
  device arriving, the sign-in form at a small size. [S] [04 A5]
- **V16. The CI release build of the APK** (`--ci`, the signing) from the draft release (O1). [S] [04 A5; 02 build step 4]
- **V17. B6 itself:** the HTTP host scope works in the signed build, the updater updates from the previous version, `latest.json` and the
  changelog text are right. [S] [04 B6]
- **V18. The Android release build:** a look at its permissions, the soft keyboard with other keyboards, the IME animation, split-screen,
  and the whole verification checklist of plan 02 on a real device. [S] [02 "Still to do" and checklist]
- **V19. The app icon on a real phone:** the Recents card and the Android 12 start screen show the Graphene logo. [S] [02 App icon]
- **V20. Opening a note on a phone** shows it without the keyboard (decided 2026-12-02, audit #23); tapping the Edit icon opens the
  editor with the keyboard up and the caret in the text. [S] [audit #23]
- **V21. The "..." change (A1):** on the desktop the rows of notes, folders, lists and groups draw no "...", right-click and the menu key
  still open the menu, and a touch screen still shows it. [S]
- **V22. The website** after the DNS record (O4): `graphene.jessemogensen.be` loads with a certificate, the Download link goes to the
  newest release, and the footer links work. [S]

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

## Planned work (ids of plan 04, and P and A ids of this file)

Wave 1:

- **B6. Release pipeline** [S]: approved (O1); checks are V16 and V17.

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
  that vanished may read as no tasks while the missing-vault bar shows; `.app__sidebar` has the same hidden-visibility transition the task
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
