# Open items: the ordered plan

Status: rewritten 2026-12-08. **Only what is open is listed, in the order to do it.** A finished item is removed, not struck through (the finished
history is in Git: `git log -- docs/plans`; wave 1's results are in commit `2e4a222`). Item ids (V28, A2, K1...) are kept so the plans and
`AGENTS.md` can still point here. Sources: [02-android-app.md](02-android-app.md), [03-cloud-sync-and-collaboration.md](03-cloud-sync-and-collaboration.md),
[04-sync-production-and-sharing.md](04-sync-production-and-sharing.md), `docs/audits/`, `server/README.md`.

Who: **me** is Claude in a session. **you** is the owner: a decision, something on your own machine, or something only you have. Sizes: S up to a
week, M 2 to 4 weeks, L 1 to 3 months (estimates). An item that sits in several places is listed once. Items the owner skipped are not listed.

**Where things stand:** v1.11.0 is released and live (tagged 2026-12-04, published 2026-12-07; folder ids, unknown frontmatter keys, the device list
and the server's collection of unused pictures). Sharing (plan 04 phase D, migrations 008 to 010 applied to `main`) is built, merged and run in the
real app on Windows and a phone with two accounts; it is **not in a release yet**, nor is the "Notes 2" fix for a downloaded vault whose name is taken
(`CHANGELOG.md`, Unreleased).

| # | What | Who | Needs |
|---|---|---|---|
| 1 | Update both of your devices to v1.11.0 and sync (F12) | you | the release is live |
| 2 | A1 step 3: a look at the first real code and invitation mail of someone else | you and me | someone else signing in |
| 3 | Sharing: what is left of D3 | me | nothing |
| 4 | When payments start: what is left of O2 | you | the decision to charge |
| 5 | The product backlog: K1, K2, A8, A2, A3, A9, A5, A7, K3, K4, K5, A4 | you pick, then me | nothing blocks it |
| dated | V28: a real picture is collected | you and me | on or after 2027-01-03 |
| last | The test leftovers that are still yours | you | |

## 1. F12: update both devices to v1.11.0

v1.11.0 is installed on your phone and your desktop. Neither had been opened since, so neither had synced: the first sync of your real vault with
it is the first step. Every Graphene build on the PC shares one stored sign-in, so the debug builds of the two-device checks never ran against your
real account.

- **F12. Update both devices together, and sync neither in between.** A build with folder ids and one from before cannot share an account: the old
  one makes a directory named after each id and sends the ids back as paths (nothing is lost, but the folders look wrong on that device, and the
  other devices ignore the entries it sends). The first sync with the new build turns the old docs into the new form by itself (every note in a
  folder is sent once more). Do it before anyone else signs in. Afterwards look at your real vault on both devices: the folders and the notes in
  them, and Settings, Account (the devices list shows both only for a sign-in less than a day old; an older one says to sign in again). [S]

## 2. A1 step 3: the sign-in mail and the invitation mail

[S] [04 A1]. Both website functions (`api/auth-mail`, `api/invite`, repository `MogensenJesse/graphene-website`, local folder `D:\graphene-website\`) are deployed
(2026-12-08) with the mail texts you approved; `RESEND_API_KEY` is set on Vercel for Production only. The Neon Auth webhook is on (event `send.otp`,
5-second timeout, `https://graphene.jessemogensen.be/api/auth-mail`); a code for `delivered@resend.dev` left through it with the subject "Your Graphene
sign-in code" and Neon sent no mail of its own. The invitation mail ran in the real-app run of 2026-12-08. **Left:** the first real code of someone
other than you, and the first real invitation mail to someone other than you. **Rollback** is one setting (webhook off): Neon's own mail, through
the SMTP setting that stays in place, is back at once.

## 3. Sharing: what is left of D3

[04 D3] Everything else of phase D is built and was run in the real app (two accounts, an invitation mailed and accepted, notes both ways, the shared
trash and the activity across users, a live PT411: the owner on the free plan, the phone let go of the share, kept the folder as its own and offered
"Set up here" again). **Left, mine:** "Shared with Anna and 2 others" in a folder's own header (not built). The Data API's schema cache is fresh
(the Deleted and Activity tabs answer); the function bodies of 010 in the database were not compared with the file after it was applied
(`server/README.md`).

## 4. When payments start: what is left of O2

[you] The privacy policy and terms are final and live on the website (`/privacy`, `/terms`; the owner notes are in `docs/legal/README.md`). What is open
is everything that payments bring: business registration, VAT, the right to withdraw, the dispute-resolution details, a rewrite of terms 3, 5 and 8,
and two privacy-policy sentences (the legal ground for an invited person's address, and whether the notes of a shared folder are readable by
everyone in the share). [04 decisions; 03 Accounts]

## 5. The product backlog

None of it blocks sync; take it in this order, or choose another. Bug-sized things first, then the phone gains, then what waits on you.

- **K1. Small bugs** [S]: the image cache is keyed by path only (a replaced file keeps its old picture until a restart; `fs:allow-stat` is in the
  capability now, so the key could carry mtime and size at the cost of a stat per picture; the comment at the top of `src/lib/imageCache.ts` still says
  the stat is not allowed); an animated WebP over 2000 px is scaled down to one frame; the 3-second poll cannot see an outside write that keeps the same
  time and size; `useTasks` of a vault that vanished may read as no tasks while the missing-vault bar shows (after Try again on a missing vault the Tasks
  stay empty until the next focus); `.app__sidebar` has the same hidden-visibility transition the task details pane had.
- **K2. Seen once, never confirmed fixed:** a click on a dialog's backdrop leaves the focus on `<body>` (`Modal.tsx` closes on `onMouseDown`); a blue
  focus ring round the whole sidebar tree after the first click on a note while a draft's textarea had the focus (`selectItem` focuses the tree and the
  global `:focus-visible` rule counts it as keyboard focus).
- **A8. Small things from the audits:**
  - the status-bar icons do not follow the app's Theme setting (#33);
  - a tapped toolbar button keeps its hover look until the next tap (#20);
  - the "+" overlaps the Trash drop zone while a note is held;
  - a haptic tick and a lift animation when a row is picked up;
  - moving a task to another list by drag (the menu's "Move to list" does it);
  - a drag with a pen on a tablet, and landscape;
  - the `FORTIFY: pthread_mutex_lock` abort in the crash log when Back leaves the app (in every exit, not investigated);
  - the "Download" rows of "Add synced vault" sit loosely beside the vault name at 354 px;
  - when the keyboard opens the editor takes its final height at once while the keyboard slides in, so a blank band shows between the toolbar and the
    rising keyboard for about a quarter second (Gboard, OnePlus; nothing is covered; going back is the same in reverse).
- **A2. A search field in the list that filters in place** (it opens the palette now). [02]
- **A3. Swipes:** between the two tabs, from the note edge for Back. [02]
- **A9. The code audit's leftovers:** the recommendations of #21, the one flag shared by the drawer and the list screen when the window rotates across
  600 px, the shell leftovers of #12. Details in `docs/audits/2026-11-27-android-code-audit.md`, "Left alone, and why", "Recommendations" and "To check".
- **A5. Vaults:** order by hand, an icon or colour, moving a note between vaults. [audit Round 8]
- **A7. A monochrome layer** for the themed icons of Android 13 and later. [02 App icon] You design the custom logo and icons by hand in the Figma draft
  "Graphene app icons (draft)" (https://www.figma.com/design/d3eILSsuPnQ79HH0jPHEUT), which holds the current icons as editable vectors; the
  monochrome layer is designed there too, then everything is regenerated (see the page's notes).
- **K3. Measure:** 5k and 50k startup after the render and button work (only 20k was measured; the numbers are in `AGENTS.md`);
  the update dialog's unsaved-text hold (no update was available to drive it); a look by eye over the snapped font sizes, gaps, tints, weights and
  scrollbars in both themes (left to you).
- **K4. On a 20k vault:** the search palette finds text in the last batch of bodies about 0.9 s after `bodies-read`, rename and move take 1.3 to 3 s each
  during the load, the task store makes about 22 `exists` and 18 `read_text_file` calls per focus rescan, and the sweep of unused pictures after Empty trash
  lands a few seconds later.
- **K5. Same-named vaults look the same in "Add synced vault"** [S]: the list shows only the server's name, so two vaults called "Notes" cannot be told
  apart (found 2026-12-07). The download itself gets a free name, "Notes 2" (on `main`, not in a release). `list_scopes` would have to give the date it
  was made and the number of notes (a migration; the next free number is 011); a vault renamed on one device keeps its old name on the server and on
  every other device.
- **A4. Quick capture and widgets** (deferred). [02]

## Dated: V28, a real picture is collected

[S] [P3]. On or after 2027-01-03 (30 days after migration 007 was applied; until then no picture on the server is old enough): put a picture in a
note on a synced vault, delete the note for good, wait 30 days, sync (the app asks after a full sync), and see `used_bytes` in Account drop by the
picture's size. The rules themselves passed as SQL tests on a branch.

## Watch from the first real use

**F7, storage.** The server keeps up to 30 older versions of every note (at least the 5 newest; fewer of a big note) and the pictures as text inside the
database; both count against the 250 MB of an account and use the free plan's 1 GB. Watch the Storage line in Settings, Account. If it grows too
fast: a device could keep the text it last synced itself (more local state), the server could keep fewer versions, or pictures could move to file
storage. [04 A3]

## Rules for every step

Small commits that each pass `npx tsc --noEmit`, `npx vitest run` and `npx biome check --line-ending=crlf src mcp`; a GitNexus `detect-changes` before each
commit; `AGENTS.md` and the plans kept in step; a server change is a numbered migration tried on a Neon branch first; sign-in tests use only
`delivered@resend.dev`; nothing is pushed or tagged except what you approve; the Resend key never goes into chat or the repo; and while I use the
Windows debug build your own Graphene must be closed, because every Graphene build on the PC shares one stored sign-in.

Decided against, so not items: live co-editing, a viewer role, end-to-end encryption, background sync, iOS, OAuth sign-in, object storage for images,
the Play Store (a new personal account needs a closed test of 12 testers for 14 days), F-Droid, and on the desktop virtualising the tree (the first
render of every row is 480k DOM nodes at 50k notes), a chunked reading view, a Rust-side search index and a file watcher. Deferred: Google's developer
verification for sideloaded apps (the testers can sideload it).

## Test leftovers: cleaned on 2026-12-08

Neon, Resend, Vercel and git hold no test accounts, scratch branches or worktrees any more. What exists: one Neon account (the owner's) with three
scopes (the real `Notes` vault and the two shares mounted on it), the `main` branch only, no snapshots; Resend has the domain
`graphene-mail.jessemogensen.be` and the key `graphene-vercel` that Vercel uses; Vercel's `RESEND_API_KEY` is set for Production only (old deployments
cannot be deleted with the tools used; they cost nothing and roll back fine); git has one branch, `main`, and the release tags. **Still yours:** the
emulator (uninstall the debug build, `adb emu kill`, and reset `wm size`, `wm density` and `font_scale` if a pass changed them), the OnePlus (only your own
things should be on it), and `C:\gv` on the PC (test vaults and config backups, no secrets) with old `target\debug` builds.
