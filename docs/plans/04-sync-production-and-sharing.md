# Sync: from working to production, and sharing

Status: phases A to D are built and merged (sharing on 2026-12-08); v1.11.0 is the last release, sharing is on `main` and not in a release yet.
This file keeps the decisions, what each step settled and the facts that still hold; **what is open is in [05-open-items.md](05-open-items.md)**.
Base: [03-cloud-sync-and-collaboration.md](03-cloud-sync-and-collaboration.md); the server is in `server/README.md`; the app side is in the "Sync" and
"Neon backend" bullets of `AGENTS.md`. Payments (provider, price, what a lapsed plan does after a grace period) are out of scope: the plan flag
stays `sync.profiles.tier`, set by hand. Old "not run" notes of phases B and C were either run in wave 1 (2026-12-03) or skipped by the owner;
none is listed in plan 05, so none is open.

## Decisions (answered by the owner, 2026-12-01 and later)

| # | Question | Answer |
|---|---|---|
| 1 | Email provider and sending domain | Resend, from `graphene-mail.jessemogensen.be` (a subdomain of the owner's domain at Versio, DNS only; the website is on Vercel) |
| 2 | Storage limit per account | 250 MB, counted as notes, task files, image data and kept revisions |
| 3 | Old revisions | Newest 30 per doc, with a byte cap (the newest 5 always, the rest while the newer ones are at most 1 MB). Merging an edit into the newest revision within 10 minutes was **not built**: it would remove the base a second device needs for a clean merge |
| 4 | Where a shared folder appears | Among the person's other folders, with a clear mark (a share icon and a "Shared" tag in the sidebar). Not a separate section |
| 5 | A note moved out of a shared folder | It leaves the share (the others see it deleted) and stays a personal note; the dialog says so |
| 6 | Invite to an address with no account | Allowed; it waits for that address and the mail has a link to download the app |
| 7 | When the owner's plan lapses | Both people pay. The member keeps the folder as a private local copy: it detaches from the share and can still sync in the member's own account if they are paid (D7) |
| 8 | "Edited via AI" label | Dropped: MCP edits look like any local edit |
| 9 | Privacy policy and terms | Final since 2026-12-03, live on the website; owner notes in `docs/legal/README.md` |

## Phase A: before anyone but the owner signs in (done)

- **A1, real email.** The domain is verified at Resend (four DNS records at Versio, plus a DMARC TXT `p=none`); Neon Auth sent through Resend's SMTP
  at first, and since 2026-12-08 its `send.otp` webhook posts each code to the website's `api/auth-mail`, which sends the app's own text
  ("Your Graphene sign-in code") through Resend; switching the webhook off brings the SMTP mail back. A code lives 5 minutes. A mail once landed in
  Outlook's junk folder; it does not any more. Tests sign in only as `delivered@resend.dev` (made-up addresses bounce). Left: plan 05, item 2.
- **A2, the session.** The 7-day cookie is not in `localStorage`: `src-tauri/src/auth.rs` makes every Neon Auth call in Rust and keeps the session
  in the OS credential store through `session_store.rs` (a `Keeper` trait over `keyring-core`: Windows Credential Manager, Android Keystore, the
  JSON `{cookie, userId, email}`); the page holds only `{userId, email}` and the cached 15-minute JWT, and the http capability does not allow the
  sign-in host. A plugin with a vault of its own (`tauri-plugin-keyring-store`) was rejected as too big and young. A script in the page can still
  call the commands, so this protects the stored copy, not the running page. `loadSession` asks `auth_session` once before the first render.
  A content security policy is set in `tauri.conf.json` (checked on the emulator and a Windows debug build, 2026-12-07; it blocked nothing the app needs).
- **A3, storage limit.** `quota_bytes` 250 MB per owner (the owner of a share pays), PT413, the sentence in `explain()`, the Storage line in Account;
  `ensure_profile` returns the numbers. Not measured: the real row cost (256 bytes is an estimate; check with `pg_total_relation_size`).
- **A4, server tests and review.** `server/tests/` and the review of every function are in `server/README.md`; the fixes are migration 003.
  Neon Auth's password sign-up (on, unverified) was switched off, with Google sign-in and the organization plugin (2026-12-02): email code is the only
  way in, which sharing relies on.
- **A5, Android.** `tauri-plugin-http` (`ring`, rustls) compiles for Android and carries all sync traffic there; Back, resume from the background,
  Wi-Fi and mobile data off then on, 354 px with 1.3x font all checked on the emulator, and the real phone on 2026-12-03 except mobile data off/on and
  other keyboards. Only the open vault syncs (`useSync` takes the open vault), and the Settings text says so.

## Phase B: tested beyond the happy path (done)

Run on the Windows build and the emulator against the real project (2026-12-02 and 2026-12-03), comparing both vault folders file by file after
each step: folders (create, rename, move, delete, reorder, a folder renamed differently on two devices), notes (merged at different lines, a conflict
copy at the same line, delete against edit), tasks, images, trash, a first sync of a big vault. Things that came out of it and are still true:

- A picture over the server's 8,000,000 characters (`MAX_IMAGE` in `engine.ts`) is left out and counted in `SyncReport.skippedImages`; the note
  that uses it still goes up, and the Vaults row says so (`tooBigImages`).
- A pushed batch whose seqs are exactly the ones after the cursor moves the cursor, and `SyncReport.pulled` counts only docs that changed
  something in the vault, so an upload does not come back down and does not rescan the vault.
- A sync that wrote into the vault makes the app read the trash again (`rereadTrash`), since a sync writes into `.trash` behind the view's back.
- Every call to the server stops after 2 minutes (`withTimeout` in `neonAuth.ts`), so a weak signal cannot leave a vault on "Syncing…".
- A folder that a sync renames, moves or deletes leaves an empty `.trash/<old folder>/` directory on the receiving device (known, harmless).
- Failure injection with the fakes (a connection cut between pushes or mid-download, 500 twice, the app closed before the state is saved, a failing
  local write) needed no engine change. A clean editor reopens on the new text; a dirty one shows the "changed outside Graphene" bar and loses nothing.
  A plan set to free stops sync with the "paid feature" sentence and nothing local changes. Not run live: unplugging a vault's drive
  (`VaultLooksWiped` and the missing-folder bar are the answer).
- **Baseline numbers** (a synthetic 5k vault: 5,510 docs, 41 MB of text on the server; `scripts/gen-synthetic-vault.mjs --preset 5k`): first upload
  24 to 33 s (55 batches); first download into an empty vault 72 s on Windows (28 pages of 200 docs, about 75 docs a second, the file writes are the cost,
  one pull is already about 4 MB); about 17 minutes at 1.5 Mbit with 100 to 300 ms delay on the emulator, and the app stayed usable. The Rust process
  used 76 to 93 MB; the page 590 MB at rest with that vault open and 900 MB at its peak. The 1k vault (1,510 docs) uploads in 8 s.
- **Release pipeline (B6):** the tag builds a signed installer, its `.sig`, `latest.json`, the MCP bundle and the signed APK on a draft release
  (`INTERNET` permission only at v1.9.0; `ACCESS_NETWORK_STATE` since). A draft is invisible to the updater, so "the updater from the previous
  version" is checked only once a release is published.

## Phase C: product polish (done)

- **C1, status.** `SyncMark` (`src/components/sidebar/SyncMark.tsx`, labels from the pure `syncMark` in `src/lib/sync/syncMark.ts`) beside the vault
  switcher: idle, syncing, stopped, the sentence as its tooltip and accessible name. Its click opens Settings > Vaults (or Account when signed out).
  **Sync now** is under each synced vault. A merge that kept two versions says so (`conflictCopies`, `reportNotice`).
- **C2, devices.** Account lists the devices the account is signed in on and has **Sign out other devices** (no per-device sign-out). Neon Auth's
  `list-sessions` and `revoke-other-sessions`; a revoked cookie is refused at once at `/token`, a JWT already issued lives out its 15 minutes. A device is
  named by the user agent `Graphene (<OS>)` that `auth.rs` sends; older sign-ins show "Another device". `updatedAt` is not a last-used time, so the
  list shows when each device signed in. A sign-in older than about a day gets 403 "Session is not fresh": the panel says to sign out and in again.
- **C3, version history** (`list_revs`, `VersionHistory.tsx`, `loadVersion` in `src/lib/sync/history.ts`): Restore is an ordinary local edit.
- **C4, diagnostics** (**Copy diagnostics**, `src/lib/sync/diagnostics.ts`, `syncLog.ts`): no note text, titles, paths or addresses; the runbook is in
  `server/README.md`.
- **C5, delete account** (`delete_account`, **Delete synced copy…**, **Delete account…**): the server goes first and when it refuses nothing changes
  here; then every vault of the device loses its state and the device signs out. Neon Auth's own `delete-user` answers 404, so the database does it.
- **C6, cheaper polling** (`head`, `pollDelay.ts`): the poll runs while the window is visible, every 10 minutes and every 30 after an hour without a key,
  click, change or a sync with news; a poll that finds nothing at the server ends after one `head` call. Triggers other than the poll are full syncs.
  Neon's compute suspends after 5 minutes without a query, so an open window keeps it awake about half the time.

## Phase D: sharing (built and merged 2026-12-08)

- **D1, server** (migrations 008 to 010, `server/README.md`): invitations, members, PT410/PT411, abuse limits. The invitation mail is the website's
  `api/invite` (private repository `graphene-website`): the app calls `https://graphene.jessemogensen.be/api/invite` (allowed in
  `src-tauri/capabilities/default.json`) with the sign-in token and the invitation id, the function asks `sent_invite` as that user, then mails the
  address through Resend. When the website does not answer, the invitation exists anyway and the dialog says to tell the person to sign in with that address.
- **D2, mounts.** A share is a second *view of the same disk* (`src/lib/sync/partition.ts`: `personalIo`, `shareFolderIo`, `shareListIo`), so `engine.ts`
  did not change. `once` in `service.ts` runs the personal scope (through `personalIo` only when the vault has shares) and then one `syncVault` per share;
  a device's shares are the records `.graphene/shares/<scope>.json` (`shares.ts`: the mount, the name, the role, who invited, the account's user id, the
  sync state), and a share runs only for the account it belongs to. Rules the tests found, still binding:
  - A note belongs to the share whose mounted folder holds it, else to the personal scope; ids in a share are relative to its root. The mounted folder
    itself stays in the person's folder list; what is under it does not. A shared task list is one `tasklist` doc; the person who accepts names it.
  - The personal run never removes a mounted folder or one that holds it, never creates or renames something into it, never puts a personal note in it.
  - A rename of the mounted folder (or one that holds it) must reach the mount's record by hand (`moveMounts`, `onMoved`); a rename by another program ends in
    `MountMissing`, which stops the share's run (otherwise it would read as every note deleted, for every member).
  - Each view writes back the folder ranks it cannot see (one file, replaced whole). Docs of another kind from a member never reach a file; a path
    that leaves the root becomes the root; a new list share needs `seedListState`.
  - One disk cannot hold two notes with one id: the share's id wins and the person's own copy becomes a new note.
  - The wipe guard (`VaultLooksWiped`) asks the view for notes that are on the disk in another view (`VaultIo.elsewhere`), so sharing most of a vault is
    not taken for a wiped vault. A folder can be shared once and not inside or around another share (`checkMount`).
  - PT410 and PT411 on a share's run remove only the record (`detachShare`); the folder or list is then the person's own and the next personal run
    uploads it, with one notice (`letGoNotice`). A member's own plan ending (PT402) keeps the mount.
  - Known limits: the kind of a share (folder or list) is not stored on the server and is read from what the share holds, so a list share accepted before
    its owner synced the list once reads as a folder share; a shared folder another program renames stops its share's sync and its notes also show up in
    the person's own scope until the folder is put back; a share set up on one device needs "Set up here" on each other device.
  - Tests: `partition.test.ts` (random run, 2,000 seeds), `serviceShares.test.ts` (two accounts and a cloud with the server's rules; the random
    multi-user run, `SERVICE_SEEDS=2000`, about 40 s), `engine.test.ts`.
- **D3, UI:** `ShareDialog.tsx` (People, Deleted, Activity tabs, Stop sharing, Leave, Keep as my own copy), `SharedWithYou.tsx` in the Account panel
  (open invitations, shares this device has not set up), the "Shared" mark (`ShareContext.tsx`), a sentence for every PT code (`explainShare`). The
  repository has no component tests, so the dialog's states are not tested; it was run in the real app on Windows and the phone (2026-12-08).
  **Not built:** "Shared with Anna and 2 others" in the folder's header.
- **D4, rename** `shared` to `assistantAccess`: `parseVaultConfig` takes `assistantAccess` when it is a boolean, else `shared`; `serializeVaultConfig` writes
  both, always equal, forever (an older MCP bundle reads only `shared`). The UI text stays "Share with AI assistants". Not run: an installed old
  bundle against a config the new build wrote.
- **D5, shared trash** (`list_deleted`, `purge_deleted`; no `restore` function: the app pushes the text `get_rev` gives, `restoreDeleted`), **D6, activity**
  (`activity`, folded in `src/lib/sync/activity.ts`, `src/lib/relativeTime.ts`), **D7, a plan ends** (PT411, above): migration 010.

## Risks that remain

- **Sharing multiplies the merge risk:** two scopes, partition rules and moves between them are where a note can be lost or doubled. The tests above
  are the guard; keep them when touching `service.ts`, `partition.ts` or `vaultStore.ts`.
- **Storage growth** from kept revisions and base64 images against the free plan's 1 GB (plan 05 F7).
- **Free-plan compute** (100 CU-hours) and cold starts (the first call after a suspend took 1.3 s, later ones 24 to 56 ms).
- **Invite mail can be abused** to send mail from the owner's domain; the limits are in the server (20 a day per owner, 3 per address, mailed twice, paid owners
  only) and a separate sending subdomain keeps a spam complaint away from the domain's normal mail.
- **First downloads of big vaults** are slow on a weak link and not measured on the phone; the Vaults row shows progress ("Sending 1,200 of 5,510…",
  "Receiving 40%…", `progressText` in `syncMessages.ts`).

## Not in this plan

Payments and the lapsed-plan grace period, live co-editing, a viewer role, end-to-end encryption, background sync, iOS, OAuth sign-in, object storage
for images (move off base64 rows when the storage numbers say it is needed).
