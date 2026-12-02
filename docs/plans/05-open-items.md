# Open items: everything the plans, the audits and AGENTS.md leave open

Status: written 2026-12-02, after plans 02 to 04 were struck through (`fcdf314`). Nothing in this file is built. It adds no design: each
item says who does it, how big it is, what it needs, and where the detail is. When an item is done, strike it through, as in the other plans.

Sources: [02-android-app.md](02-android-app.md), [03-cloud-sync-and-collaboration.md](03-cloud-sync-and-collaboration.md),
[04-sync-production-and-sharing.md](04-sync-production-and-sharing.md), `docs/audits/`, the "Open items and reference numbers" bullet of
`AGENTS.md`, and the hand-over note of the sync work.

Who: **me** is Claude in a session. **you** is the owner: a decision, something on your own machine, or something only you have.
Sizes as in plan 04: S up to a week, M 2 to 4 weeks, L 1 to 3 months (estimates). An item that sits in several places is listed once.

## Order

| Wave | What | Who | Needs |
|---|---|---|---|
| 1 | V1 to V9, V14, V15, V17, V20: checks of what is built, on the Windows debug build and the emulator | me | your own Graphene closed while I use the debug build (it shares the stored sign-in) |
| 2 | V10 to V13, V16, V18, V19: the real phone, the CI build, an idle day | you and me | the phone on USB; a push (O1); a day |
| 3 | Before anyone else signs in: O2 privacy policy and terms, B6 draft release, C5 account export and delete, A1 step 3 mail text | you and me | O1, O2 |
| 4 | C2 devices, C3 version history, C4 diagnostics | me | |
| 5 | D1 and the invite mail, D4, the D2 spike, then D2, D3, D5, D6, D7 | me and you | the website on Vercel (O6) |
| any | F items (decide), A items (Android product), K items (desktop) | you decide, then me | |

## O. Only you can do these

- **O1. Go-ahead for B6, the signed release** [S]. A signed Windows build and APK from a **draft** release. It means pushing the branch and
  a tag; nothing has been pushed or tagged so far. V12 and V16 wait for it. [04 B6]
- **O2. Privacy policy and terms** (decision 9). They must exist before the first people outside you use it. Also the data-processing
  agreements with each processor (Neon, Resend, later Vercel). [04 decisions; 03 Accounts]
- **O3. The OnePlus on USB.** It did not show up on 2026-12-02. V10, V11, V18 and V19 need it (the APK has to be rebuilt first, V1).
- **O4. An idle window for a day** (C6 step 1): leave the dev build open on a synced vault for 24 hours; I then read Neon's compute use. [04 C6]
- **O5. Outlook spam.** Mail from the sign-in domain landed in the junk folder of the new Outlook, in the inbox for Gmail. Watch a few more
  mails over some days; if Outlook keeps filing them as junk, send me the message's `Authentication-Results` lines. DMARC is `p=none`
  (monitoring) until then. [04 A1]
- **O6. The website on Vercel** with a download page and the `api/invite` function. D1's invite mail needs it, and so does a custom text for
  the sign-in code mail (A1 step 3, a Neon Auth webhook that sends through Resend). [04 D1, A1]
- **O7. Ask Neon about the sign-in code.** A code can be guessed at about 4 % a day from one source (3 tries, about 9 codes a minute, 6
  digits). Ask what can be set, before real users. [04 A4]
- **O8. Product decisions** (each one blocks an item below):
  - Export from the phone: a mirror folder through the Storage Access Framework, or "share a .zip"; and an export offered before a vault is
    deleted. [02 open 2; audit #2 and Round 8]
  - Share target ("Save to Graphene"): community plugin or a small Kotlin intent filter. [02 open 3]
  - Whether Google's developer verification for sideloaded apps touches your testers, and register the app id before the circle grows.
    [02 open 5 and build step 6]
  - What "+" does on the Tasks list screen and whether the list needs a `[...]` menu at all. [02 open 6]
  - Whether a touch screen should open an existing note without the keyboard (audit #23).
  - The UI text of the AI-assistants flag after the rename: keep "Share with AI assistants" or "Let AI assistants use this vault". [04 D4]
  - When to move Neon to the Launch plan; payments and the grace period stay outside these plans. [03 open 1 and 2]
  - Confirm: Neon is the whole hosted backend while devices keep plain files (03 open 5), and only the owner removes members or stops
    sharing (03 open 6, taken as proposed in D1).

## V. Verify what is built

Wave 1, me, on the Windows debug build and the emulator:

- **V1. Rebuild** the Windows debug exe and the APK. Both are older than C6 and C1, so nothing below was seen in them. [S]
- **V2. C1 in the running app:** the ring in its three states, Sync now, and the clash notice with a real same-line conflict between two
  devices; later on the phone. [S] [04 C1]
- **V3. C6 live:** a 10-minute idle poll that makes one `head` call and nothing else. [S] [04 C6]
- **V4. The progress line on a 5k vault** ("Sending 1,200 of 5,510...", "Receiving 40%..."); only the fakes ran it. [S] [04 B2]
- **V5. The whole `server/tests/sync.test.sql`** on a fresh Neon branch with migration 004; only a cut-down copy with the head assertions
  ran. I delete the branch afterwards. [S]
- **V6. B1 rows not run:** image paste through the UI; steps and due dates; moving a task between lists; the same task field edited on both
  devices; a note with a picture in a folder that is then renamed (the relinking); a note with a picture that is deleted; folder drag and
  drop; what the other device shows for the over-6-MB picture. [M] [04 B1]
- **V7. A throttled network** (a limiter on Windows, a weak signal on the phone) and the first download of a big vault on the phone. [S] [04 B2]
- **V8. An unplugged drive** under a vault (`VaultLooksWiped`, the missing-folder bar). [S] [04 B3]
- **V9. The session store:** a sync with the new credential storage, and a locked or broken store on a real device. [S] [04 A2]
- **V14. A big, heavily edited vault against the 250 MB limit,** which also checks the 256-byte row cost and how fast kept revisions grow.
  This sets whether the limit stays. [M] [04 A3, A4]
- **V15. The lock order of `delete_vault`** against a push at the same time (reasoned, not tested). [S] [04 A4]
- **V17. Plan 03's prerequisite refactors 3 to 13,** one by one against the code: strike through the ones that are built (many were built in
  another shape), turn the rest into real items. [S] [03]
- **V20. The desktop app after the Android work:** the table change and the `IS_ANDROID` rules, a narrow desktop window, the AI-assistants
  section with real MCP data (its card was seen with a stub). [S] [audits]

Wave 2, with the phone, GitHub or time:

- **V10. Sign-in with a non-test address on the Windows release app and on the OnePlus** (done on the emulator only). [S] [04 A1]
- **V11. The OnePlus at 354 px with its real 90 % font:** the real Back and Home presses, mobile data off and on, a change from another
  device arriving, the sign-in form at a small size. [S] [04 A5]
- **V12. The CI release build of the APK** (`--ci`, the signing) from a branch without a tag. The workflow only runs on GitHub, so it needs
  a push (O1). [S] [04 A5; 02 build step 4]
- **V13. Compute hours of an idle window,** from O4. [S] [04 C6]
- **V16. B6 itself:** the HTTP host scope works in the signed build, the updater updates from the previous version, `latest.json` and the
  changelog text are right. [S] [04 B6]
- **V18. The Android release build:** a look at its permissions, the soft keyboard with other keyboards, the IME animation, split-screen,
  and the whole verification checklist of plan 02 on a real device. [S] [02 "Still to do" and checklist]
- **V19. The app icon on a real phone:** the Recents card and the Android 12 start screen show the Graphene logo. [S] [02 App icon]

## F. Found and left

Each one is seen and not fixed. Decide for each: fix, document as a limit, or leave.

- **F1. Delete of a task list beats a task added offline to it,** and the task has no Trash. [04 B1]
- **F2. Empty `.trash/<old folder>/` directories** on the device where a sync renames, moves or deletes a folder; trashed notes keep the
  folder name they had when they were trashed. [04 B1]
- **F3. A folder renamed differently on two devices** splits its notes between the two names (14 and 1 in the test). Nothing is lost or
  copied. [04 B1]
- **F4. Only the open vault syncs by itself;** another synced vault needs Sync now. Fine for now; a "sync all vaults" would change that. [04 A5]
- **F5. The session cookie reaches the page.** Stronger: do the sign-in and the token exchange in Rust so the page holds only the 15-minute
  token; and set a content security policy (`csp` is `null`). Do both before sharing brings other people's notes into the page. [M] [04 A2]
- **F6. The Neon free plan.** Compute suspends after 5 minutes without a query, so a 10-minute poll keeps it awake about half the time. The
  move to Launch comes before a wider beta (O8). [04 C6, Risks]
- **F7. Storage by design:** revision coalescing was not built (decision 3), and images are base64 rows. Revisit both only if V14 or the 1 GB
  project limit says so (object storage then). [04 A3, Not in this plan]
- **F8. `package.json` shows a line-ending-only change in the working tree** that did not come from these sessions. It is not committed:
  discard it or commit it. Also keep `@tauri-apps/api` pinned with the Rust `tauri` crate (2.12.x): an `npm install` of a plugin bumped it
  once and `tauri build` refused. [hand-over]

## Planned work (ids of plan 04)

Before anyone else signs in:

- **B6. Release pipeline** [S]: needs O1; checks are V12 and V16.
- **C5. Account export and delete** [M], first of phase C, because a person must be able to leave before their address is collected.
  Spike: can a user delete themselves in Neon Auth (`delete-user`) and does it need switching on. Then migration 005 `delete_account()` (D1 then becomes 006),
  the app's "Delete account and synced copies" with a confirm bar, a button for `delete_vault` (not built yet), an SQL test for the cascade,
  and a live check that the address can sign up again. [04 C5, A3]
- **A1 step 3. The mail text of the sign-in code** [S]: needs O6. [04 A1]

Phase C, after that:

- **C2. Device list and "sign out other devices"** [M]. Spike first: do `list-sessions`, `revoke-session`, `revoke-other-sessions` exist on
  this Neon Auth and work with the cookie from `plugin-http`. [04 C2]
- **C3. Version history and restore** [M]: migration `list_revs`, a "Version history..." dialog, Restore as a normal local edit. [04 C3]
- **C4. Diagnostics** [S]: "Copy diagnostics" in Account, and a section in `server/README.md` on what to look at when someone reports a
  missing note. [04 C4]

Phase D, sharing, after A to C and the website:

- **D1. Invites and members** [M], migration 005 (006 if C5 is built first), plus the invite mail from the Vercel function. [04 D1]
- **D4. Rename `shared` to `assistantAccess`** [S]: read either key, write both for good (an installed MCP bundle reads only `shared`). Not
  started: the new name is nowhere in the code yet. [04 D4]
- **D2. Mounts** [L], the riskiest piece: the partition spike first, then one engine run per shared folder, with a random multi-user test
  at 2,000 runs. [04 D2]
- **D3. Sharing UI** [M], **D5. Shared trash** [S], **D6. Activity feed** [S], **D7. When a plan ends** [S]. [04 D3, D5 to D7]

Not planned at all: payments and the grace period, live co-editing, a viewer role, end-to-end encryption, background sync, iOS, OAuth
sign-in, object storage for images, the Play Store (a new personal account needs a closed test of 12 testers for 14 days) and F-Droid.

## A. The Android app

Product items; none blocks sync.

- **A1. The list's `[...]` menu** (Settings, Trash, Vaults, New code, New folder), if O8 says it is needed. [02 open 6]
- **A2. A search field in the list that filters in place** (it opens the palette now). [02]
- **A3. "+" on the Tasks list screen.** Plan 02 contradicts itself (the round "+" is on the Tasks tab since 2026-12-01, and an open item
  still asks for it): look at the app, then fix the wording or the screen. [02]
- **A4. Swipes:** between the two tabs, from the note edge for Back. [02]
- **A5. Share target and quick capture/widgets** (deferred). [02]
- **A6. Export** (O8): a mirror folder or a .zip; an export before a vault is deleted. [02, audits]
- **A7. Vaults:** order by hand, an icon or colour, moving a note between vaults. [audit Round 8]
- **A8. A monochrome layer** for the themed icons of Android 13 and later. [02 App icon]
- **A9. Small things from the audits:**
  - the status-bar icons do not follow the app's Theme setting (#33);
  - a tapped toolbar button keeps its hover look until the next tap (#20);
  - the "+" overlaps the Trash drop zone while a note is held;
  - a haptic tick and a lift animation when a row is picked up;
  - moving a task to another list by drag (the menu's "Move to list" does it);
  - a drag with a pen on a tablet, and landscape;
  - the `FORTIFY: pthread_mutex_lock` abort in the crash log when Back leaves the app (in every exit, not investigated).
- **A10. The code audit's leftovers:** the recommendations of #21, the one flag shared by the drawer and the list screen when the window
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
first; tests sign in only as `delivered@resend.dev`; nothing is pushed or tagged unless you say so; the Resend key never goes into chat or
the repo; and while I use the Windows debug build your own Graphene must be closed, because every Graphene build on the PC shares one
stored sign-in.
