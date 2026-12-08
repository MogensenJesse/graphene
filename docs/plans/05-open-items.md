# Open items: the ordered plan

Status: rewritten 2026-12-04, after P1 (stable folder ids), P2 (unknown frontmatter keys), C2 (device list) and P3 (the server collects
unused pictures) were built, and updated the same day after they were checked on two devices. **Only what is open is listed, in the order to do it.** A finished item is removed, not struck through
(earlier versions, with the results of wave 1, are in Git history: commit `2e4a222`; the plans 02 to 04 keep their struck-through text).
Item ids (V24, A2, K1...) are kept so the plans and `AGENTS.md` can still point here.

**Where things stand:** v1.11.0 is released and live (tagged 2026-12-04, published 2026-12-07; pull request 3). It holds P1, P2, C2 and P3,
which were tested (tsc, Biome, 581 tests, the Rust tests, the SQL tests on a branch) and run on the Windows debug build and the emulator
against the real server on 2026-12-04 (below). The release build passed on its first run with the new workflow: the installer without the
version was attached by the workflow, and the Windows job restored its Rust cache and took about 5.5 minutes instead of 9 (W1). **No device
of yours runs it yet: F12 is the first step.** Migration 007 (P3) has been applied to `main` since 2026-12-04.

**Checked on two devices, 2026-12-04** (a throwaway paid account; the emulator and the Windows debug build): V26 folder ids (a folder renamed
on one device arrives on the other as a directory rename with its notes; the same folder renamed differently on both while one was offline
ends as one folder with every note in it, and both devices and the server agree; a folder and a note made in the emulator's own screens
arrive on the desktop; a `tags:` line added to a note's frontmatter with an outside editor is sent, survives the app's own save, and is in
the file on the other device). V27 the device list ("Windows (this device)" and "Android", "Another device" for a sign-in with an old
browser identity, **Sign out other devices** leaves one; the revoked session is refused and the emulator, restarted, shows "You are signed
out. Sign in under Account to keep syncing."). V24 (the account deleted on Windows; the emulator's next sync, with its cached token and no
restart, says "This account no longer has access to this synced vault."). **One bug was found and fixed:** a note has no `stamp` (the
folder it was in) until the next look, so a folder renamed within the next poll (10 minutes) of a sync that sent or brought its notes got a
new id; a sync that moved docs now ends with one more `changes()` look (`engine.ts`, a test in `folderSync.test.ts`).

Sources: [02-android-app.md](02-android-app.md), [03-cloud-sync-and-collaboration.md](03-cloud-sync-and-collaboration.md),
[04-sync-production-and-sharing.md](04-sync-production-and-sharing.md), `docs/audits/`, the "Open items and reference numbers" bullet of
`AGENTS.md`, and the hand-over note of the sync work.

Who: **me** is Claude in a session. **you** is the owner: a decision, something on your own machine, or something only you have.
Sizes as in plan 04: S up to a week, M 2 to 4 weeks, L 1 to 3 months (estimates). An item that sits in several places is listed once.
Items the owner skipped are not listed.

## The order at a glance

| # | What | Who | Needs |
|---|---|---|---|
| 1 | Update both of your devices to v1.11.0 together (F12) | you | the release is live (2026-12-07) |
| 2 | A1 step 3: the text of the sign-in code mail | you and me | your wording; the Resend key set on Vercel |
| 3 | Sharing: D1, the D2 spike, D2, D3, D5, D6, D7 | me and you | steps 1 and 2 |
| 4 | When payments start: what is left of O2 | you | the decision to charge |
| 5 | The product backlog: K1, K2, A8, A2, A3, A9, A5, A7, K3, K4, K5, A4 | you pick, then me | nothing blocks it |
| dated | V28: a real picture is collected | you and me | on or after 2027-01-03 |
| last | Clean up the test leftovers | me, with your yes | everything above built and checked |

## 1. F12: update both devices to v1.11.0

**Status (2026-12-07):** v1.11.0 is installed on your phone and your desktop. Neither had been opened since, so neither had synced: the
first sync of your real vault with it is the first step.

Every Graphene build on the PC shares one stored sign-in, so the debug build of the two-device checks never ran against your real
account.

- **F12. Update both devices together.** A build with folder ids and one from before cannot share an account: the old one makes a directory
  named after each id and sends the ids back as paths (nothing is lost, but the folders look wrong on that device, and the other devices
  ignore the entries it sends). Install v1.11.0 on the phone (the APK on the release page) and on the desktop (the update dialog, or the
  installer), and sync neither in between. The first sync with the new build turns the old docs into the new form by itself (every note
  in a folder is sent once more). Do it before anyone else signs in. After it, look at your real vault on both devices: the folders and the
  notes in them, and Settings, Account (the devices list shows both only for a sign-in less than a day old; v1.11.0 leaves it empty for an older one, the build with the
  sign-in in Rust says to sign in again). [S]

## 2. A1 step 3: the text of the sign-in code mail

[S] [04 A1]. The mail is Neon's default text; changing it needs a Neon Auth webhook that sends through Resend, which is the same
`api/` function folder of the website project that D1 uses (the website is live; its repository is `MogensenJesse/graphene-website`, local
folder `D:\graphene-website\`). **You:** the wording, and the Resend key as an environment variable on Vercel (set there, never in chat or
the repo). **Me:** the function, the webhook setting in Neon, and a test with `delivered@resend.dev`. Before anyone else signs in.

**Status (2026-12-08):** both functions (`api/auth-mail`, `api/invite`) and their tests are written, with the mail texts you approved, in the website
repository, and were deployed to production on 2026-12-08 (website `main` `ac6e74a`, after a Preview test), with the privacy-policy wording applied (the policy is dated 8 December 2026). `RESEND_API_KEY` is set on Vercel (Production and Preview). **The Neon Auth webhook is on** (event `send.otp` only, 5-second timeout, URL `https://graphene.jessemogensen.be/api/auth-mail`). First test: a code for `delivered@resend.dev` left through the function with the new subject "Your Graphene sign-in code", Resend marked it delivered, and Neon sent no mail of its own. Not run yet: `api/invite` with a real invitation (it has only been called without a token, which it refuses with 401), and the first code of someone other than you.
**Left:** a look at the first real code of someone other than you, and at the first real invitation mail (the app's Share dialog with two accounts);
nothing else waits on you here.
**Rollback** is one setting (webhook off): Neon's own mail, through the SMTP setting that stays in place, is back at once.

## 3. Sharing (phase D)

In this order. The website's `api/` function folder is shared with step 2.

1. **D1. Invites and members** [M], migration 008 (005 is C5, 006 is C3, 007 is P3), plus the invite mail from the Vercel function. **The SQL is
   done (2026-12-07, `server/migrations/008_sharing.sql`, `server/tests/share.test.sql`), tried on a branch and applied to `main` on your go-ahead.**
   The invite mail function is written (website repository, deployed 2026-12-08 with the sign-in function; migration 009 limits it to two mails per
   invitation, tried on a branch and applied to `main` on 2026-12-07); the app's calls (D3) are built and merged; left: a real invitation through them. An account delete
   with another member in a vault is refused (PT409) and tested. [04 D1]
2. ~~**The D2 spike: the partition.**~~ Done 2026-12-08: a share is a second view of the same disk, so the engine needs no change (`src/lib/sync/partition.ts`, 2,000 random runs
   pass); what it found for step 3 is in plan 04, D2. [04 D2]
3. **D2. Mounts** [L], the riskiest piece: one engine run per shared folder, with a random multi-user test at 2,000 runs. [04 D2] **Built 2026-12-08, merged into `main` and pushed the same day** (steps 2 to 4 of D2 in plan 04, with
   a service-level test over two accounts and a cloud that has the server's rules; 13 removals of a protection in `service.ts` each caught). **Done 2026-12-08, `b0e854f`:** the 2,000-run random multi-user test through the service (`serviceShares.test.ts`: three accounts on four devices; `SERVICE_SEEDS=2000`, about 40 seconds; of seven protections broken by hand it caught five, and the other two have their own tests in `partition.test.ts`). **Also done the same day:** a run in the real app, on Windows (bundled build, CSP on) and on the phone (debug build with its own app id): two accounts, an invitation mailed and accepted, notes both ways, the shared trash and the activity across users, and a live PT411 (the owner on the free plan: the phone let go of the share, kept the folder as its own, and offered "Set up here" again).
4. **D3. Sharing UI** [M], **D5. Shared trash** [S], **D6. Activity feed** [S], **D7. When a plan ends** [S]. [04 D3, D5 to D7] **Built 2026-12-08, merged into `main` and pushed the same day**: migration 010 (shared trash, activity, PT411; tried on the scratch
   branch, **applied to `main` on 2026-12-08**), the Share dialog, the invitations in the Account panel, the "Shared" marks, and the app's calls for 008's functions. **Left, and not mine to do:** refresh the Data API's
   schema cache (then check that a PT411 comes out as HTTP 411; 010 is applied, and the branch is merged and pushed); deploy `api/invite` with the Resend key (step 2); the privacy-policy wording for the invitation mail. **Left, mine:** a look at the dialog in a real build
   (Windows and the phone: done 2026-12-08), "Shared with Anna and 2 others" in a folder's header (not looked at), and the 2,000-run random test above (done). The app's call to `api/invite` is allowed in `src-tauri/capabilities/default.json` (`https://graphene.jessemogensen.be/api/invite`).

## 4. When payments start: what is left of O2

[you] The privacy policy and terms are final and live on the website (`/privacy`, `/terms`; the owner notes are in `docs/legal/README.md`).
What is open is everything that payments bring: business registration, VAT, the right to withdraw, the dispute-resolution details, and a
rewrite of terms 3, 5 and 8 (see the README). [04 decisions; 03 Accounts]

## 5. The product backlog

None of it blocks sync; take it in this order, or choose another. Bug-sized things first, then the phone gains, then what waits on you.

- **K1. Small bugs** [S]: the image cache is keyed by path only (a replaced file keeps its old picture until a restart); an animated WebP
  over 2000 px is scaled down to one frame; the 3-second poll cannot see an outside write that keeps the same time and size; `useTasks` of
  a vault that vanished may read as no tasks while the missing-vault bar shows (after Try again on a missing vault the Tasks stay empty
  until the next focus); `.app__sidebar` has the same hidden-visibility transition the task details pane had.
- **K2. Seen once, never confirmed fixed:** a click on a dialog's backdrop leaves the focus on `<body>`; a blue focus ring round the whole
  sidebar tree after the first click on a note while a draft's textarea had the focus.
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
- **A2. A search field in the list that filters in place** (it opens the palette now). [02]
- **A3. Swipes:** between the two tabs, from the note edge for Back. [02]
- **A9. The code audit's leftovers:** the recommendations of #21, the one flag shared by the drawer and the list screen when the window
  rotates across 600 px, the shell leftovers of #12. Details in `docs/audits/2026-11-27-android-code-audit.md`, "Left alone, and why",
  "Recommendations" and "To check".
- **A5. Vaults:** order by hand, an icon or colour, moving a note between vaults. [audit Round 8]
- **A7. A monochrome layer** for the themed icons of Android 13 and later. [02 App icon] You design the custom logo and icons by hand in
  the Figma draft "Graphene app icons (draft)" (https://www.figma.com/design/d3eILSsuPnQ79HH0jPHEUT), which holds the current icons as
  editable vectors; the monochrome layer is designed there too, then everything is regenerated (see the page's notes).
- **K3. Measure:** 5k and 50k startup after wave 2; the update dialog's unsaved-text hold (no update was available to drive it); a look by
  eye over the snapped font sizes, gaps, tints, weights and scrollbars in both themes (left to you).
- **K4. On a 20k vault:** the search palette finds text in the last batch of bodies about 0.9 s after `bodies-read`, rename and move take
  1.3 to 3 s each during the load, the task store makes about 22 `exists` and 18 `read_text_file` calls per focus rescan, and the sweep of
  unused pictures after Empty trash lands a few seconds later.
- **K5. Same-named vaults look the same in "Add synced vault"** [S]: the list shows only the server's name, so two vaults called "Notes" cannot
  be told apart (found on 2026-12-07). The download itself now gets a free name, "Notes 2" (on `main` since 2026-12-08, not in a release yet).
  `list_scopes` would have to give the date it was made and the number of notes (a migration; the next free number is 011); a vault renamed
  on one device keeps its old name on the server and on every other device.
- **A4. Quick capture and widgets** (deferred). [02]

## Dated: V28, a real picture is collected

[S] [P3]. On or after 2027-01-03 (30 days after migration 007 was applied; until then no picture on the server is old enough): put a
picture in a note on a synced vault, delete the note for good, wait 30 days, sync (the app asks after a full sync), and see `used_bytes` in Account drop by the
picture's size. The rules themselves passed as SQL tests on a branch.

## Watch from the first real use

**F7, storage.** The server keeps up to 30 older versions of every note (at least the 5 newest; fewer of a big note) and the pictures as
text inside the database; both count against the 250 MB of an account and use the free plan's 1 GB. Watch the Storage line in Settings,
Account. If it grows too fast: a device could keep the text it last synced itself (more local state), the server could keep fewer
versions, or pictures could move to file storage. [04 A3]

**Before the next release: the content security policy.** It is set in `tauri.conf.json` (2026-12-07) and was checked on the Android
emulator only. It needs one look on a Windows debug build with the console open, with your Graphene closed (every build shares one stored
sign-in), before a release carries it.

## Rules for every step

Small commits that each pass `npx tsc --noEmit`, `npx vitest run` and `npx biome check --line-ending=crlf src mcp`; a GitNexus
`detect-changes` before each commit; `AGENTS.md` and the plans kept in step; a server change is a numbered migration tried on a Neon branch
first; tests sign in only as `delivered@resend.dev` or `delivered+<name>@resend.dev`; nothing is pushed or tagged except what you approve;
the Resend key never goes into chat or the repo; and while I use the Windows debug build your own Graphene must be closed, because every
Graphene build on the PC shares one stored sign-in.

Decided against, so not items: live co-editing, a viewer role, end-to-end encryption, background sync, iOS, OAuth sign-in, object storage
for images, the Play Store (a new personal account needs a closed test of 12 testers for 14 days), F-Droid, and on the desktop
virtualising the tree, a chunked reading view, a Rust-side search index and a file watcher. Deferred: Google's developer verification for
sideloaded apps (the testers can sideload it, 02 open 5).

## Last step: clean up the test leftovers

**Only when everything above is implemented and checked and the release is ready to go** (you asked for this on 2026-12-03). Until then
the leftovers stay, because later passes reuse them. Nothing here is deleted without your yes at that moment; the list is what was known
on 2026-12-04, so look again at what exists then.

- **Two extra vaults called "Notes" on your account** (seen on 2026-12-07): `1ad27bd0-…`, the old copy that is your desktop's `Notes2`
  (made 2026-12-02, 15 notes), and `9fdff6c9-…`, made from the phone on 2026-12-07 with one note that you deleted on the phone but not on the
  server. Your real one is `b8e153f8-…` (16 notes). Delete the other two with **Delete synced copy…**; the desktop's `Notes2` folder stays
  on disk, so remove it from the vault list too if you do not want it.
- **The `V15test` vault** (a folder "Box" and a few test notes) on the OnePlus and on your account: delete it in the app (Settings,
  Vaults, Delete), which also removes the server copy; then check `sync.scopes` for your account (`8050c7b1-…`) shows only your own
  `Notes` vaults and `sync.profiles.used_bytes` matches (`sync.recount`).
- **The test account `delivered@resend.dev`:** delete the vaults it still owns, and decide whether the account itself stays as the test
  identity (it is paid, by hand) or goes too (the account delete of C5 does it, and is a good last test of C5). The same goes for the
  throwaway `delivered+<name>@resend.dev` accounts of the passes, among them `delivered+c2spike@resend.dev` (made 2026-12-04 for the
  device-list spike: no profile, no vault, only its row in `neon_auth.user` and its sessions). `delivered+v26@resend.dev` (the two-device
  checks) was deleted through the app's own account delete on 2026-12-04, which was V24 (its `neon_auth.user` row, profile and vault are gone;
  only `delivered+c2spike@resend.dev` is left among the `delivered+` users).
- **The emulator** (`Medium_Phone_API_37.0`): the app's data was cleared and the forward removed on 2026-12-04; uninstall the debug build,
  `adb emu kill`, and reset `wm size`, `wm density` and `font_scale` if a pass left them changed.
- **The OnePlus:** only your own things remain on it (the release app, the `Notes` vault, the hotmail sign-in if you want to keep it);
  nothing of mine should be in `/data/local/tmp` or in `adb forward --list`.
- **The PC:** your config and your sign-in were put back after the two-device checks (the config's hash matched; the Credential Manager
  entry is the 424-byte one that was backed up, and the backup file is deleted). What stays is `C:\gv` (the test vaults, `wv2profile-v1`, `config.backup-v1.*`, a copy of your
  config, no secrets): delete it, and old `target\debug` builds if you want the disk back.
- **Neon:** no test branches or snapshots left (the branches `scratch-c3-list-revs`, where migration 006 was tried, and
  `scratch-p3-collect`, 007, are still there and go with your yes), the free plan kept, and `history_retention_seconds` still what the
  privacy policy says. The test profiles left in `sync.profiles` (`spike-1@graphene.test`, `spike-3@graphene.test` and
  `android-check@graphene.test`, with their users in `neon_auth.user`) are from the first tests with made-up addresses: remove them too. The
  rows of `sync.deleted_users` (one per deleted account) are forgotten by the next account delete after a day; nothing to do.
- **Release page:** only real releases and their tags; no draft left over.
- **Vercel and Resend:** no test key or test address remains in either dashboard; the website's GitHub repository and its Vercel
  deployments are the real ones.
