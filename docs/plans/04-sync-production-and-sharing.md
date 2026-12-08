# Sync: from working to production, and sharing

Status: in progress, checked 2026-12-02. Text struck through is done; text left plain is open or done only in part (the headings say
which). Open: A1 step 3 and the sign-in check on the Windows release app and the phone, A3's measurement, A5's mobile-data and keyboard checks,
what B1 to B3 list as not run (wave 1 of 2026-12-03 ran most of it, see plan 05), B6's updater step, C2 to C5, and all of phase D. Written 2026-12-01, after personal sync was built and checked in the Windows release app against the
live Neon project (see "What was built" in [03-cloud-sync-and-collaboration.md](03-cloud-sync-and-collaboration.md)).

Out of scope on purpose: **payments** (provider, price, webhooks, what a lapsed plan does after a grace period). The plan flag stays
`sync.profiles.tier`, set by hand. Every place below that a payment decision would plug in says so.

Evidence markers: **[C]** read in this repository, **[L]** seen working live in this build, **[M]** my estimate or not verified yet.

## How to work through it

- Phases A to C make personal sync safe to give to people. Phase D is sharing. Phase D does not start before A is done: sharing adds
  more users and more data to a server that has no quota and no real mail yet.
- Same rules as the build so far: small commits, each passing `npx tsc --noEmit`, `npx vitest run` and
  `npx biome check --line-ending=crlf src mcp`, a GitNexus `detect-changes` before each commit, `AGENTS.md` and the changelog kept in
  step, nothing pushed or tagged unless the owner says so.
- Anything that touches the server is a numbered file in `server/migrations/`, tried on a Neon branch first, then applied to `main`
  (`server/README.md`).
- Where a step says **Spike**, it answers one unverified fact first and may change the steps after it.

## Decisions

Answered by the owner on 2026-12-01.

| # | Question | Answer |
|---|---|---|
| 1 | Email provider and sending domain | Resend. The owner has a domain at Versio (DNS only, no hosting) and will build the commercial website on Vercel. Mail is sent from a subdomain of it (A1) |
| 2 | Storage limit per account | 250 MB, counted as notes, task files, image data and kept revisions |
| 3 | How long old revisions are kept | Newest 30, with a byte cap per doc (the newest 5 always, the rest while the newer ones are at most 1 MB). **Changed from the first answer:** merging an edit into the newest revision within 10 minutes would remove the base that a second device needs for a clean merge, so it was not built |
| 4 | Where a shared folder appears for the invited person | Among their other folders, like any folder, with a clear visual mark that it is shared (an icon and a "Shared" tag in the sidebar and in the folder's header). Not a separate section |
| 5 | A note moved out of a shared folder | It leaves the share (the others see it deleted) and stays as a personal note |
| 6 | Invite to an address with no account | Yes. It waits for that address, and the server sends that address a mail with a link to download the app (D1) |
| 7 | What members see when the owner's plan lapses | Both people pay for sync and collaboration. When the owner's plan ends, the member keeps the folder as a private local copy: it detaches from the share, can still sync inside the member's own account (if the member is paid), and nothing is shared with the owner any more (D7) |
| 8 | "Edited via AI" label in the activity feed | Dropped: the MCP server edits local files, which look like any local edit |
| 9 | Privacy policy and terms | Deferred until after the testing phase (B). They must exist before the first people outside the owner use it |

## Phase A: before anyone but the owner signs in

### A1. Real email for the sign-in codes (S) — steps 1 and 2 done, 4 done on the emulator (2026-12-01/02), 3 and the rest of 4 open
Neon Auth's shared sender is for development only [C: `server/README.md`].
1. ~~Owner: make a Resend account and add a **sending subdomain** (for example `mail.<domain>`) in Resend, then copy the DNS records Resend
   shows into the domain's DNS at Versio (an MX and a TXT for SPF on the subdomain, a TXT for DKIM, and optionally a TXT `_dmarc`). Versio
   only holds DNS, so this is the whole job there. The website's own records (for Vercel) are separate and do not clash with these.
   Resend's "Verify" turns green once the records are seen (minutes to a few hours).~~
2. ~~Owner: make a Resend API key. Set it as Neon Auth's email provider with `update_auth_email_provider` as `standard` SMTP: host
   `smtp.resend.com`, port 465, username `resend`, the API key as password, sender `noreply@mail.<domain>` named "Graphene" [M: Resend's
   SMTP settings are from memory, check them on Resend's page]. Send the test mail (`send_auth_test_email`) and check the code's lifetime and
   the sign-in rate limits Neon Auth applies. The key is given to the tool, never written into the repo.~~
3. Rewrite the mail text so it says what the code is for and that it can be ignored.
4. Run the sign-in once from the release app with an address that is not a test account, and from the phone.
Done when: a stranger's address receives a code within seconds and signs in. The `@graphene.test` accounts stop being needed.

Status (2026-12-01): the domain `graphene-mail.jessemogensen.be` is verified at Resend (four records at Versio), Neon Auth sends through
`smtp.resend.com:465` as `Graphene <noreply@graphene-mail.jessemogensen.be>`, the owner's test mail from the Neon console arrived, and a
sign-in code requested through the real endpoint was delivered by Resend (to `delivered@resend.dev`). The code lives 5 minutes. Not done:
- Step 3: with a custom SMTP the text stays Neon's default; only the sender changes. The Application Name was set to "Graphene" on
  2026-12-02, so the subject is now "Your Sign-In Code - Graphene". **Done 2026-12-08:** a Neon Auth webhook (event `send.otp`) posts the code to the Vercel function `api/auth-mail`, which sends the new text through Resend
  itself, which fits with the Vercel `api/` function of D6.
- Step 4, done 2026-12-02 on the Android emulator: the owner typed their own address, the code mail was delivered per Resend (the owner
  first reported it in the inbox, later that it sat in the spam folder of the new Outlook on Windows 11), and the sign-in worked (Account showed the address, 0 MB of 250 MB, plan Free). Not done: the same on the
  Windows release app and on the OnePlus phone (it did not show up on USB on 2026-12-02). A Gmail address (2026-12-02, later): the mail
  landed in the inbox, so the spam finding is Outlook-specific so far.
- ~~Spam: there was no DMARC record on the sending domain or on `jessemogensen.be`, so a `_dmarc.graphene-mail` TXT `v=DMARC1; p=none;`
  was added at Versio on 2026-12-02 (monitoring only). A new domain also has no sending reputation yet. Check again with a few mails
  over some days; if Outlook still files them as junk, look at the message's `Authentication-Results` lines, and the own-text mail
  through Resend (the webhook of step 3) is the next lever.~~ Fixed (owner, 2026-12-02): the mail no longer lands in junk.
- The sign-in rate limits, measured 2026-12-02: 9 code requests are accepted in a minute and the 10th gets 429 with `Retry-After: 50`
  (shared by all addresses, so by source or endpoint); a code gets 3 wrong tries and is then gone. Details and what they mean in
  `server/README.md`. The app already shows the "Too many tries" sentence for a 429.
- From now on tests must not use `@graphene.test` addresses (they bounce and damage the domain's reputation): use `delivered@resend.dev`.

### A2. Session in the OS keychain (M) — done 2026-12-02, and the cookie kept out of the page 2026-12-07
The session cookie lives in `localStorage` under `graphene.syncSession` [C: `src/lib/sync/account.ts`]. A cookie valid for 7 days that
any script in the page can read is the weakest point of the build.
1. ~~**Spike:** pick the storage. Windows Credential Manager and the Android Keystore both need a plugin or a small Rust command.
   `tauri-plugin-keyring-store` was named in plan 03's sources and has to be checked for Android and for Tauri 2.12 [M].~~
2. ~~Put reads and writes of the session behind one small async interface in `account.ts` (today it is synchronous because `getSession`
   is called from `tokenSource`; keep a memory copy, load it once at start, write through).~~
3. ~~Move an existing `localStorage` session into the keychain on first start and remove it from `localStorage`.~~
4. Test: ~~unit test of the interface with a fake;~~ live test that sign-in, restart and sync work on Windows and on the phone.
~~Done when: no cookie is in `localStorage`, and a restart keeps the person signed in on both platforms.~~

Spike result (2026-12-02): `tauri-plugin-keyring-store` 0.3.2 covers both platforms but is a Stronghold-style vault (about 20 commands, BIP39 and
Ed25519, Argon2), one author, six months old, so it was not used. `src-tauri/src/session_store.rs` has three commands (`session_get`,
`session_set`, `session_clear`) over `keyring-core` with `windows-native-keyring-store` (Credential Manager) and
`android-native-keyring-store` (the Keystore wraps an encrypted SharedPreferences file). Those crates come from the keyring-core maintainers;
Tauri already sets up the ndk-context the Android one needs, so there is no Kotlin change. Checked: a unit test on the real Windows store
(`cargo test --lib session_store`, a session of 600 bytes); on the emulator the entry sits as ciphertext in `shared_prefs/keyring-default.xml`,
no file in the app data holds the plain text, it survives a restart and clears. Other platforms answer an error and the page keeps its
copy.

Steps 2 to 4, done 2026-12-02: `loadSession` in `account.ts` reads the store once and `main.tsx` waits for it before the first render; an old
`localStorage` session is moved into the store and the key emptied (and stays in `localStorage` if the store cannot take it); writes go to the
store one at a time in order; without a store the page keeps using `localStorage`. `account.test.ts` has 5 tests (loaded, moved, move
failed, no store, sign-out). Live, with a debug build: on Windows an old session in the profile was moved at the first start and still worked,
sign-out removed the Credential Manager entry, a real sign-in through `delivered@resend.dev` created it with `localStorage` empty, and a
restart stayed signed in; on the Android emulator the same sign-in, restart and a reload-triggered move all worked, with the session only as
ciphertext in `keyring-default.xml`. Not tried: sync itself with the new storage (the sync reads the session through `getSession` as before),
and a locked or broken store on a real device.

What the first version protected (2026-12-02): it kept the 7-day cookie out of the WebView's profile files and out of copies and backups of
them, but a script in the page could still call `session_get`, and any process of the same Windows user can read the Credential Manager.

**The stronger step, done 2026-12-07** (the sign-in and the token exchange in Rust, so the cookie never reaches the page and the page only
holds the 15-minute token; it was the last thing to do before sharing brings other people's notes into the page): `src-tauri/src/auth.rs`
makes every Neon Auth call (send the code, sign in, `/token`, `list-sessions`, `revoke-other-sessions`, `sign-out`) on the `reqwest` that
`tauri-plugin-http` re-exports (no new crate, the same rustls build that already compiled for Android), and keeps the session in the store
through `session_store.rs` (now a `Keeper` trait; the stored JSON `{cookie, userId, email}` and the Credential Manager entry are unchanged, so a
session an earlier build made keeps working). `session_get` and `session_set` are gone and `session_clear` is part of sign-out. The commands
answer `{userId, email}`, a JWT, a device list or a failure with a kind (`auth` with the server's sentence, `expired`, `network`); a 401
clears the session, a renewed cookie is kept, token exchanges go one at a time, and a late answer cannot undo a newer sign-in. The page
(`neonAuth.ts`, `account.ts`) holds `{userId, email}` and the cached JWT; the localStorage fallback and the move into the store are gone (a
`graphene.syncSession` copy a first build left behind is emptied at start). The http capability no longer allows the sign-in host and the
plugin's `unsafe-headers` feature is off, so the page cannot reach the sign-in host at all. Tests: 18 in Rust against a local test server
(send code, wrong code, cookie extraction, renewed cookie, a 401 ending the session, concurrent token calls, device naming and `current`, sign
out others, the 429 sentence, the late-answer guard) and 7 in `account.test.ts` for the `invoke` wiring; `neonClient.test.ts` keeps the token
cache and the Data API wrapper. A content security policy was set in `tauri.conf.json` on the same day (see `AGENTS.md`).

Run on the Android emulator on 2026-12-07 (a debug build of the commit before this change, signed in as `delivered@resend.dev` with a code
read through the Resend tools, then the new build installed over it with `adb install -r`): the session survived the upgrade (the Keystore file
`keyring-default.xml` was byte-identical, nothing asked for a new sign-in) and the plan and storage were fetched through Rust; a wrong code
says "That code is wrong or has expired."; a second sign-in made a second device, the list marked the newer one "this device", and "Sign out
other devices" left one; a restart stayed signed in. From the page: `session_get`, `session_set` and `session_clear` answer "Command not
found", the http plugin answers "url not allowed on the configured scope" for the sign-in host (and still reaches the Data API host), and
`auth_session`, `auth_devices` and `auth_token` give only `{userId, email}`, names and dates, and a JWT; `localStorage`, `sessionStorage`,
`document.cookie`, IndexedDB and the DOM hold no cookie (checked again after the sync below). With the account set to paid by the owner's
word: "Sync this vault" made a server vault and sent two notes and a folder (the token came from Rust), a note edited outside the app went up
as revision 2 at "Sync now", "Delete synced copy…" removed the server copy, and "Sign out" emptied the Keystore entry (the file went from 619 to
238 bytes) and a restart found nobody signed in, with `auth_token` answering `expired`. The same on the Windows debug build (your Graphene closed; the stored sign-in, the vault config and the window state were
backed up and restored, hashes checked, the backup files deleted): your own stored session (written by the earlier build, 424 bytes) was read by
the new code without a sign-in and bought a JWT; the content security policy was live (an inline script, a `fetch` and an iframe to another
host were all blocked) and blocked nothing the app needs (Settings, a note with a web picture and a table, a code block, the Tasks tab: no
violation event, no console line); then, with the entry removed, a sign-in as `delivered@resend.dev` wrote an entry of the same shape as yours
(UTF-16 JSON `{cookie, userId, email}`, same type, persistence and user), a restart stayed signed in, a vault synced (revision 2 after an outside
edit), and the copy delete and Sign out left no entry. Not run: a revoked session refused live (the Rust test covers it), and a locked or broken
store on a real device. Found: your older session got 403 "Session is not fresh" from `list-sessions`, which is not new (Neon Auth wants a sign-in less than a day
old for the device calls); the Account panel now says to sign out and in again, checked on the Windows build with your stored session.

### A3. Storage limit per account (M) — server side done 2026-12-01 (migration 002), app side partly
The schema caps one payload (6 MB) and one image (8 MB) but not an account's total, and `doc_revs` keeps up to 30 old copies of every
doc, so a note can cost 30 times its size [C: `001_sync.sql`]. The free plan has 1 GB for the whole project [V in plan 03].
1. **Measure first:** use `scripts/gen-synthetic-vault.mjs` to make a vault of a realistic size, edit notes many times through the
   app's sync, and read the real bytes per account from `pg_total_relation_size` and `sum(length(payload))`. This sets the default in
   question 2.
2. ~~Migration 002: `sync.profiles.quota_bytes` (default from step 1) and `sync.usage(owner_id, bytes)`. `push` and `put_blob` add the
   size of what they store (payload, each stored revision, image) and refuse with a new code `PT413` when the owner's total would pass
   the quota; deletes and pruned revisions subtract. The owner of a share pays for the share, not the editor.~~
3. Revision coalescing (question 3): in `push`, when the previous revision is by the same user and under 10 minutes old, overwrite it
   instead of inserting a new `doc_revs` row.
4. ~~A function `usage()` for the app: bytes used and the limit.~~
5. ~~App: `explain()` in `service.ts` gets a sentence for `PT413` ("Your synced notes are over the limit. Free some space or…"), and
   the Account panel shows "12 MB of 250 MB used".~~
6. ~~Test: SQL test (A4) that a push over the limit is refused and nothing was partly stored; `neonClient.test.ts` for the new code;
   `fakeServer.ts` follows the same rule so engine tests can cover "quota refused mid-sync" (the sync must stop cleanly and keep its state).~~
Built: the limit and counter, the refusal (PT413, nothing stored), the revision byte cap, `delete_vault`, usage in `ensure_profile` (instead of a separate `usage()`), the sentence in `explain()` and the "Storage" line in Account, the same rule in `fakeServer.ts` and an engine test that a refused push resumes. Later (003, A4): a row also costs 256 bytes in the limit, and the delete of a doc is never refused for space. Not built: revision coalescing (see decision 3), a button for `delete_vault` in the app (it belongs with C5), and measuring a big edited vault (B2).
~~Done when: a test account cannot go past its limit by any route (done in the SQL tests), and the number shown in Account matches the database (done).~~

### A4. Server tests and a review of the functions (M) — done 2026-12-02 (migration 003, and the Neon Auth settings below)
`search_path` is empty on every function [C]. Not yet checked: who may call them, and nothing re-runs these checks when the SQL changes.
1. ~~**Checked live (2026-12-01):** the Data API roles are `anonymous` and `authenticated`, and each of the nine functions is executable by the owner and `authenticated` only. `PUBLIC` does not hold `EXECUTE`, so migration 001 already did what this step asked. Keep it that way in migration 002 and test it.~~
2. ~~Done: `server/tests/sync.test.sql`, run on a Neon branch, that sets `role authenticated` and `request.jwt.claims` for three
   fake users and checks: free is refused (402), non-member is refused (403), no sign-in is refused (401), a stale `base_rev` returns a
   conflict, a push is all or nothing, `pull` pages by size, `get_rev` of a pruned revision gives null, the tables are not readable by
   `authenticated`, and (A3) the quota. `server/README.md` says how to run it.~~
3. ~~A short written review of each function for: size and count limits on every input, loops that grow with data, and what a hostile
   client can make the database do (one push of 500 maximum-size docs, a pull of a huge scope). Fix what it finds in migration 002.~~
4. ~~Rate limits: the Data API has none per user [M]. Decide from the review whether `push` needs a cheap counter per user per minute
   in the database, or whether Neon's own limits are enough for this size.~~
~~Done when: the test file passes on a fresh branch and again after migration 002, and the review is in `server/README.md`.~~

Result (2026-12-02): the review is in `server/README.md` ("Review of the functions") and its fixes are migration `003_hardening.sql`, applied
to a branch (the whole test file passes) and then to `main`: a row costs 256 bytes in the limit, doc ids `[A-Za-z0-9_-]{1,64}`, one change
per doc in a push, conflicts come back as `{ id, rev, seq }`, `pull` counts its window in bytes (210 ms to 9 ms on 59 MB), 20 vaults per
account, 5000 image names per question, and 120 pushes and 100 MB a minute per owner (PT429, with a sentence in `explain()`). It also
found that the delete of a doc would have been refused at the limit once rows cost something, and that `delete_vault` could lose a
concurrent push's bytes from `used_bytes`; both are fixed and the first is tested. Rate limits, decided: pushes yes (per owner, above),
reads no (see the README for why and what to do instead). Not done:
- **Neon Auth settings, done (owner said yes, 2026-12-02).** Email and password sign-up was on, without verification, and the app does not
  use it; that let someone take an address before its owner signs in (account pre-hijacking), and the invites of D1 rely on a proven email.
  Email and password, the shared-credentials Google sign-in and the organization plugin are off, and a code sign-in was checked afterwards
  (details in `server/README.md`).
- The lock order of `delete_vault` against a push at the same time is reasoned, not tested; the 256-byte row cost is an estimate (B2).

### A5. Android build and phone check (M) — build and emulator done 2026-12-01 and 02, CI done 2026-12-03 (draft v1.9.0), the real phone done 2026-12-03 except mobile data off/on and other keyboards
The release workflow already builds the APK in CI (`.github/workflows/release.yml`, job `android`) [C]. `tauri-plugin-http` pulls in
`ring`, which has not been compiled for Android [M].
1. ~~Run the workflow's Android build from a branch without a tag (manual dispatch or a local `npx tauri android build --apk --target
   aarch64`) and fix what fails (NDK, `ring`, TLS roots).~~
2. Install on the emulator and on the OnePlus phone (the recipes are in the project's Android notes) and run the whole sign-in and sync
   path, including **Add synced vault**, which on Android makes a new vault of its own.
3. Check: resume from the background triggers a sync (`onAppFocus` uses `visibilitychange` on Android); the Back key closes the
   sign-in form before it leaves the app; the Account and Vaults parts at 354x792 with large system fonts; mobile data off then on.
Done when: the APK installs, signs in, syncs both ways with the desktop, and the screens fit.

Result of the local check (2026-12-01, debug builds, the x86_64 emulator `Medium_Phone_API_37.0` at 411x914, a made-up account set to paid):
- `npx tauri android build --debug --apk` compiles for `aarch64` (79 s with a warm cache) and for `x86_64`, with `tauri-plugin-http`, `ring` and
  rustls; nothing needed fixing and the build changed no tracked file.
- Everything below went through the HTTP plugin on Android: the code request, the sign-in, the token, the profile call (the Storage line
  and the plan show), and the session survived a restart of the app.
- **Sync this vault** uploaded a note with its title, dates and whole text. A second vault was synced, deleted on the phone and came back
  through **Add synced vault** (a new vault folder, the same note id and text, a `sync.json` with the scope and cursor).
- The Account and Vaults parts fit at 411 px with nothing cut off.
- Not done: the CI release build (`--ci`, the signing), the OnePlus phone (354 px, large system fonts, Back, resume from the background,
  mobile data off and on), a change made on another device arriving on the phone, and the sign-in form at a small size.
- Seen: only the open vault syncs (`useSync` takes the open vault's path), so a second synced vault shows no status and does not sync
  until it is opened. The Settings text now says so ("Syncs while it is the open vault." under a synced vault that is not open).

Result of the phone-sized check on the emulator (2026-12-02: `wm size 1062x2376` and `wm density 480`, which is 354x792 css px at a
pixel ratio of 3, system font scale 1.3, the debug APK, a made-up account set to paid):
- The Account, Vaults and sign-in parts fit at 354 px with the large font and nothing is cut off.
- Back closes Settings, then the editor, then the note, before it leaves the app; only at the list root does it leave the app (by
  design). Back with the sign-in form on its code step closes Settings, and the form starts over the next time.
- Home, then the launcher icon: the app resumes and syncs, and a change made on Windows meanwhile was there without a restart.
- Wi-Fi and mobile data off: the vault says so in a sentence, and syncs by itself when they are back on.
- Still open (needs the real device): the OnePlus at 354 px with its real font size (90%), the real Back and Home presses, real
  mobile data, and the CI release build.

## Phase B: show it works with more than a happy path

### B1. Live test matrix (M) — done 2026-12-02 except the rows listed as not run
Run in the release app and on the phone against the live project, with real files, and record each result in a note in the shared
notes folder. Each row is one scenario, run until the vault and the server agree.
- ~~Folders: create, rename, move a folder with notes, delete a folder, reorder. Folder docs and note `folderId`s must end up equal.~~
- Notes: rename (the file name changes), ~~edit on both devices at different lines, the same line (a conflict copy appears with the right title), delete on one and edit on the other (note stays in Trash with the edit)~~.
- Tasks: ~~add~~, step, due date, move between lists, ~~delete a list~~, edit the same task field on both devices (local wins ties).
- Images: paste on one device, the other shows it; a note with an image that is deleted.
- ~~Trash: delete, restore, empty on one device.~~
- ~~First sync of a vault that already has hundreds of notes, and of one that is empty.~~

Result (2026-12-02, the Windows debug build and the emulator, one test account on both, a 60-note synthetic vault with 3 folders, 8
task lists and 4 trashed notes; after every step both vault folders were compared file by file, folders included):
- First sync of a vault with folders, tasks and trash: the emulator's download equals the Windows folder (73 of 73 files). The first
  sync of a big vault is B2.
- Notes: edited on both devices at different lines (merged), on the same line (a "(conflict copy)" note with the right title), and
  deleted on one and edited on the other (the note stays in `.trash` with the edit).
- Folders: create (an empty one arrives), rename a folder with 15 notes, move a folder into another, reorder (the order arrives), delete
  a folder (its notes move up, as the app says) while the other device edits one of them (both kept), a note edited on the offline phone
  while Windows renamed its folder (the edit lands in the renamed folder, nothing doubled), and the same folder renamed differently on
  both devices (both devices end equal: two empty folders, or the notes split between the two names, 14 and 1, never lost or copied).
- Tasks: add, complete, mark important, new list, rename a list, delete a list; and offline against online: one task completed on
  one device and marked important on the other (both kept), a task added on each (both there). A task added on the offline phone to a
  list that Windows deleted is gone with the list (delete beats edit; unlike a note it has no Trash).
- Images: a picture and its note at the top level and inside a folder (`../attachments/`) go up from Windows and arrive byte for byte
  on the phone, which draws it (64x64); a picture made on the phone arrives on Windows.
- Trash: a note trashed on Windows is in the phone's `.trash`; restored on the phone it is live again on Windows; Empty trash on
  Windows removed the four notes on the phone too and left a live note that the stale list still counted.
- Not run: image paste through the UI (the files were put in place instead), steps and due dates of tasks, a note with a picture
  inside a folder that is then renamed (the relinking), folder drag and drop.
- **Found and fixed:** one picture over 6 MB (a GIF is never shrunk; a big PNG can pass it) made `put_blob` answer "bad image" on every
  sync, so no other change of the vault went up either, with the message "The sync service refused: bad image". The picture is now
  left out, the note that uses it still goes up, and the Vaults row says "One picture is over 6 MB and is not synced; the notes that
  use it are." until a sync does something else (`MAX_IMAGE` in `engine.ts` mirrors the server's 8,000,000 characters). The other
  device has no picture to draw (not looked at there); the original keeps it.
- **Found, then fixed (same day):** the trash was read once when the view opened and a sync writes into `.trash` behind its back, so
  on the other device the Trash button's count, the list and the confirm text of Empty trash ("Delete 5 notes ...") were stale until
  the app was restarted (a restart showed the right 5). Nothing was lost: Empty trash left a restored live note alone. Now a sync that
  wrote into the vault makes the app read the trash again after the rescan of the live notes (`rereadTrash` in `useItems`, called
  from `onApplied`; `mergeTrash` drops a note whose file is gone, a test in `mergeScan.test.ts`). The count is exact from then on
  (the list is loaded, even if the Trash view was never opened). Seen on two devices (the fixed Windows debug build receiving, the emulator
  sending, 6 notes): 3 notes trashed on the phone and the Trash button said "3 notes" after a sync with the Trash view never opened
  (it said 0 before the fix); one restored on the phone and the open Trash view on Windows went to 2 notes while the note came back
  to the list; the other two deleted for good on the phone and the open view went to 1 note and then to "Trash is empty", with the
  files gone from `.trash`. Once the Windows sync ran before the phone's change had gone up and the next round brought it.
- Seen, left: a folder that a sync renames, moves or deletes leaves an empty `.trash/<old folder>/` directory on the receiving device
  (`deleteFolderDir` keeps what is left of a folder in the trash); trashed notes keep the folder name they had when they were trashed.
### B2. Big vault and slow network (M) — done 2026-12-02; the throttled network (1.5 Mbit, 100 to 300 ms) done 2026-12-03 on the emulator: the first download of the 5k vault took about 17 minutes and the app stayed usable
1. ~~Generate a vault of 5,000 notes with `gen-synthetic-vault.mjs`; time the first upload, the first download into an empty vault on
   Windows~~ and on the phone, ~~and watch memory~~.
2. If the first download is slow (many IPC calls per note, one RPC per 200 docs [C]), raise the page size, read notes in larger
   batches, and send images in parallel; ~~show progress in the Account/Vaults row ("Syncing 1,200 of 5,000") through `SyncStatus`~~.
3. Throttle the network (Windows: a network limiter; phone: weak signal) ~~and make sure each call fails or finishes rather than
   hanging: add a timeout to `appHttp` calls in `neonAuth.ts`~~.

Result (Windows debug build, `gen-synthetic-vault.mjs --preset 5k`: 5,000 notes, 500 in the trash, 8 task lists, 38 MB, which is 5,510
docs and 41 MB of text on the server):
- First upload 24 s (55 batches). A 1k vault (1,510 docs, 19 MB) took 8 s.
- First download into an empty vault 72 s: 28 pages of 200 docs, about 3 s a page, so about 75 docs a second. All 5,510 files were
  there and equal to the source (only the key order of `.folder-order.json` differs). The page size was not changed: one pull is
  already about 4 MB, and the time is the file writes, not the server.
- Memory while it ran: the Rust process 76 to 93 MB; the page 590 MB at rest with the 5k vault open and 900 MB at its peak.
- **Found and fixed:** after an upload the next sync pulled everything back down (the cursor stayed where it was, so 41 MB came down
  and was thrown away) and then read the whole vault again, because `pulled` counted a device's own pushes coming back and any
  `pulled` makes the app rescan. Now a pushed batch whose seqs are exactly the ones after the cursor moves the cursor, and `pulled`
  counts only docs that changed something in the vault. Seen live: after the 1k upload the saved cursor equals the server's head and
  the next syncs pull nothing. (Before: cursor 600 and then 4,826 while it came back down.) When another device pushed in between,
  its change and ours are both pulled, ours are known and skipped, so the result is the same as before. Tests in `engine.test.ts`:
  the first upload does not come back, and a change another device got in between is still pulled.
- **Found and fixed:** no call had a time limit, so a weak signal could leave a vault on "Syncing…" until the app was restarted. Every
  call now stops after 2 minutes (`withTimeout` in `neonAuth.ts`, a test with a call that never answers). The push and image sizes
  (3 MB, 8 MB) still pass in that time on a slow mobile link.
- Progress line (done 2026-12-02): a sync with more than one page to receive or more than one batch to send puts "Sending 1,200 of
  5,510…" or "Receiving 40%…" into the Vaults row (`SyncDeps.progress`, `progressText` in `service.ts`). Sending counts changes;
  receiving is the share of the server's `seq` range between the cursor and the head, because the number of docs is not known beforehand
  (and a doc with many revisions leaves gaps in `seq`). Tested with the fakes, not seen on a 5k vault again.
- Not done: a throttled network (a limiter on Windows, weak signal on the phone).
### B3. Failure injection (S) — done 2026-12-02 with the fakes
~~Cut the network mid-push; let the token expire during a long sync; close the app mid-sync; make the server answer 500 twice;~~ unplug a
vault's drive. Expected for each: no note lost or duplicated, state file consistent (`save` runs after each page and batch), the next
sync finishes the job, and the Settings status says something true. ~~Add `engine.test.ts` cases for the ones the fakes can reproduce
(they already cover a lost answer and random runs).~~

Result: five new cases in `engine.test.ts`, and the engine needed no change. A connection cut between two pushes (250 notes: 100 are up,
the next sync sends the other 150); cut in the middle of a download (6 of 10 kept, the next sync finishes it, 10 writes in all); the
server answering 500 twice and then well; the app closed before the state was saved (the next start reads the saved state, no conflict
copy, 250 docs at revision 1); a local write that fails in the middle of a download (4 notes, then the next sync finishes). The
token that expires during a long sync is the 401 retry in `neonClient.test.ts`. Not run live: unplugging a vault's drive
(`VaultLooksWiped` and the missing-folder bar are the existing answer).
### B4. The open editor and a sync (S) — done 2026-12-02
~~Sync writes into the vault while a note is open: clean editor reopens on the new text; dirty editor shows the existing "changed
outside Graphene" bar and loses nothing. Check both, and a sync that deletes the open note.~~

Result (Windows debug build with the editor open, the emulator as the other device; a sync writes the vault like any program, so the
existing `useVaultRefresh` path handles it):
- Clean editor: a change from the phone arrived and the editor showed the new text, with no bar.
- Local typing and a change from the phone at the same time (an autosave in between): merged, both are in the editor and the file.
- Typing that was still unsaved when the phone's change was written (typing kept going for 10 s over a real focus sync): the bar
  "Keep mine / Load theirs" appeared at once, the autosave was held, and the typed text stayed in the editor untouched. Keep mine
  saved it over the file and closed the bar.
- The phone moved the open note to the Trash: after the sync the editor went to the empty state, nothing was written back, and the
  note is in `.trash` with the text last typed.
### B5. Plan changes (S) — done 2026-12-02
~~Set a test account to free and back (`update sync.profiles set tier='free'`): sync stops with the "paid feature" sentence, nothing
local changes, re-enabling resumes with no duplicate notes. This is the only part of "what a lapsed plan does" that is not a payments
decision.~~

Result: set to free, the vault showed the "paid feature" sentence, nothing local changed and nothing was uploaded; set back to
paid, syncing resumed with no duplicate notes.
### B6. Release pipeline (S) — done 2026-12-03 except the updater from the previous version
A signed Windows build and APK from a **draft** release (the tag was approved by the owner on 2026-12-02): the HTTP host scope in
`capabilities/default.json` works in the signed build, the updater still updates from the previous version, and `latest.json` and the
changelog text are right (the project's changelog style).

Done 2026-12-03 (wave 1, V16 and V17 in plan 05): the branch and the tag v1.9.0 are pushed and the workflow made a **draft** release with the
installer, its `.sig`, `latest.json`, the MCP bundle and the signed APK (versionCode 1009000, INTERNET permission only). The signature
verifies against the public key in `tauri.conf.json`, and the changelog text is right. Not checkable on a draft: the updater from the previous
version (a draft is invisible to it); that is the first look after the owner publishes. The draft is not published.

## Phase C: product polish for personal sync

### C1. Status where people look (S) — done 2026-12-02, with two changes (below)
~~Today the state shows only in Settings. Add a small sync mark to the sidebar header (idle, syncing, error with the sentence on hover
and click opening Account), a **Sync now** button in Account and in the vault row, and a notice when a sync made conflict copies
(`SyncReport.copies` is already returned by `onApplied`'s source; pass it through). Reuse `reportNotice` and the toast patterns.~~
Test: component state tests like the other `*.test.ts(x)` in `src/components`.

Result: `SyncMark` (`src/components/sidebar/SyncMark.tsx`) sits in the header beside the vault switcher while the open vault has a status:
a still grey ring with "Synced at 14:54." (idle), a blue arc turning round a grey ring with the sentence or the progress (syncing, the
look of the owner's reference image), a red ring with the error sentence (stopped); the sentence is its tooltip and its accessible name, so colour is never the only message. `syncMark` and `clock`
(`src/lib/sync/syncMark.ts`, pure, `syncMark.test.ts`) decide what it says. The notice for a clash is `conflictCopies` in `service.ts`,
shown with `reportNotice` from `onApplied`, which now passes the `SyncReport` through `useSync` (a sync that merged two versions at the
same lines says: both are kept, look for "(conflict copy)"). **Sync now** is a link under each synced vault in the Vaults section
(for any synced vault, open or not, so a second vault can be synced by hand too).
Two changes from the plan: the mark's click opens the Vaults section (where the sentence and Sync now are), or Account when this device is
signed out, because Account says nothing about a vault's sync; and there is no Sync now in Account, which would have to pick a vault.
Checked: tests for the label logic and the notice; a static render of the three states in both themes (headless Edge, not the app).
Not seen in the running app, on the phone, or with a real conflict.

### C2. Sign out everywhere and a device list (M) — done 2026-12-04
~~Neon Auth is Better Auth, which has session list and revoke endpoints.~~ The spike (a throwaway account, two sign-ins, the cookie from
the same calls `plugin-http` makes): `GET list-sessions` answers each session's `userAgent`, `createdAt`, `updatedAt`, `ipAddress` and
secret `token` (the start of the cookie's value, which is how this device finds itself); `POST revoke-other-sessions` ends the rest and
`POST revoke-session {token}` one; a revoked cookie is refused at once (401 at `/token`, `list-sessions` and the rest, which is a
sign-out here); a JWT already issued lives out its 15 minutes. `updatedAt` is not a last-used time (it moves about once a day), so the list
shows when each device signed in. Built: **Signed in on** (name, "this device", since when) and **Sign out other devices** (only with more
than one device) in the Account panel; no devices table of our own, and no per-device sign-out (the other devices call is the whole of it).
A device is named by the user agent `Graphene (Windows|Android|...)` that the sign-in sends, because the plugin's own agent
(`tauri-plugin-http/2.9.0`) says nothing: a sign-in made before this build shows as "Another device". Tests in `neonClient.test.ts` and
`account.test.ts`; the real client functions were run against the live server with a throwaway session. Not seen in the app.

### C3. Version history and restore (M)
The server already keeps revisions (`get_rev`) [C].
1. Migration: `list_revs(scope, id)` returns `rev`, `updated_at`, `updated_by` (shown as the email's local part) and the size.
2. UI: "Version history…" in a note's menu opens a list; choosing one shows its text next to the current one; **Restore** writes that text
   as a normal local edit, which syncs as a new revision (nothing is rewritten on the server).
3. Needs revisions to exist for a note: a device that edited offline for a week pushes one revision. Say so in the dialog.
4. Tests: `fakeServer.ts` gets `listRevs`; component test for the list.

### C4. Diagnostics (S)
No telemetry without a consent screen. Instead: the Account panel gets "Copy diagnostics" (app version, platform, last 20 sync results
and error codes, vault sizes, no note text) that the person can paste into a support message. On the server: use Neon's query logs
and `list_slow_queries` for the owner, and write down in `server/README.md` what to look at when someone reports a missing note.

### C5. Account export and delete (M)
Needed because the data sits in the EU and the owner will collect email addresses. The privacy policy and terms are deferred (question 9); this step is the technical part only.
1. Export: the notes are plain files on every device, so "export" is what the person already has. The Account panel says so, and offers
   **Download my synced copy** only if a spike shows it is needed (compare server and local after a sync).
2. **Spike:** does Neon Auth allow deleting a user from the signed-in session (`delete-user` in Better Auth), and does it need to be
   switched on in the Auth config (`update_auth_config`) [M]?
3. Migration: `delete_account()` removes the caller's owned scopes (cascade removes docs, revisions, blobs, members) and profile.
   With sharing (phase D) it first has to decide what happens to scopes the person owns that others use: refuse with a clear message
   until the shares are stopped.
4. App: **Delete account and synced copies** with a confirm bar; the local vaults stay. All of `.graphene/sync.json` is removed.
5. Test: SQL test for the cascade; live check that the email can sign up again.

### C6. Cheaper polling (S) — done 2026-12-02
The 2-minute poll runs a full `pull` and keeps the free plan's compute awake [C]. Compute hours are the free plan's second limit.
2. ~~Add `head(scope)`: a function that returns only the scope's newest `seq` (one indexed read). `useSync` calls it first and runs the
   full sync only when `seq` moved or the local files changed.~~
3. ~~Back off: 2 minutes after activity, 10 minutes when the window has been idle for an hour. Stop while the window is hidden (done).~~ Changed 2026-12-02 to 10 and 30 minutes (the owner's yes, plan 05 F6): a 2-minute poll kept the compute awake all the time.
Done when: an idle open window costs about one tiny query per 10 minutes.

Result: migration 004 (`server/migrations/004_head.sql`, `public.head(scope)`, tried on a branch and applied to `main`, see `server/README.md`).
`syncVault(..., { quick: true })` first asks the vault what changed here (the stamp-based scan a full sync does anyway, no server call), and
only when nothing did asks `head`; a cursor equal to it ends the poll there, with a zero report. A change here is sent without asking
`head` at all, and a cursor that is behind makes a full sync, so a failed sync is retried by the next poll too. `useSync` polls with
`syncVaultNow(vault, true)` on `pollDelay` (`src/lib/sync/pollDelay.ts`): 2 minutes, and 10 minutes once an hour has passed (since 2026-12-02: 10 and 30 minutes) without a key,
a click, a change or a sync that brought news. A poll that meets a running sync adds no extra pass. Triggers other than the poll (start,
focus, change, sign-in) stay full syncs. A poll that finds nothing still moves "Synced at" to now. Tests: `engine.test.ts` (head call
only, a moved head, a change here, the cursor after our own push), `service.test.ts`, `pollDelay.test.ts`, `neonClient.test.ts`.
Not done: a live look at a 10-minute idle window; the only live numbers are
the smoke test in `server/README.md`. What stays: Neon's compute suspends after 5 minutes without a query, so a 10-minute poll keeps it
awake about half the time, not never.

## Phase D: sharing

Sharing adds a second kind of scope (`share`) that the schema already has: `scopes.kind`, `members(role owner|editor)` [C]. What it
needs is invites, mounting on the device, a UI, and the rename that makes "shared" mean sharing with people.

### D1. Server: invites and members (M) — the SQL is done and applied to `main` (migration 008, 2026-12-07); the mail function is written but not deployed, the app is open
Built 2026-12-07 as `server/migrations/008_sharing.sql` (the number 005 below is old) with `server/tests/share.test.sql`; what it does and how it was tried is in `server/README.md`, "Sharing". Differences from the list below: `cancel_invite` was added (an invitation to a wrong address must be
takeable back), an open invitation lives 30 days, the limits are 20 a day per owner and 3 a day per address from any owner (PT429), at most 20 shares per owner, `sent_invite(id)` gives
`{ email, share, from }` for the mail function, and `list_members` shows the addresses and the open invitations to the owner only. Applied to `main` the same day and checked through the Data API (`server/README.md`). `api/invite` is written (2026-12-07, website repository, branch `claude/mail-functions`, not pushed, not deployed): it passes the person's own token to `sent_invite` through the Data API, so the database is what checks the token, then mails the address. Migration 009 limits `sent_invite` to two answers per invitation (tried on a branch, applied to `main` on 2026-12-07). Left: the Resend key as a Vercel variable (owner), deploying it, the app's calls (D3).
- Table `sync.invites(id, scope_id, email, role, invited_by, created_at)`; at most one open invite per scope and email.
- Functions (all `security definer`, `search_path = ''`, same error codes):
  `create_share(name)` (owner's plan gates it, as `create_vault` does), `invite(scope, email)`, `list_invites()` (invites for the
  caller's verified email, read from the JWT), `accept_invite(id)`, `decline_invite(id)`, `list_members(scope)`, `remove_member(scope, user)`,
  `leave_share(scope)`, `stop_sharing(scope)`.
- Both pay: a member needs a paid plan of their own to accept an invite and to push to a share, and the owner's plan keeps the share alive.
  `require_member` checks only the owner's plan today [C], so it also checks the caller's.
- Rules: only the owner invites, removes and stops sharing (open question 6 of plan 03, confirmed by the owner on 2026-12-02); an invite is accepted only by the
  email it names, which is verified because sign-in is by code; the owner's tier is checked on writes (already in `require_member`); a
  member who is removed or leaves, or a scope that is stopped, makes the member's next call answer a new code `PT410` so the app can unmount.
- Tests in `server/tests/` for each rule, including an invite to someone else's email and a removed member's next push.
- **Invite mail with a download link (question 6).** Neon Auth only sends its own sign-in mails, and the Resend key must not be in the app,
  so the mail is sent by a small function in the website's Vercel project (`api/invite`), which the website needs anyway:
  1. The app calls it right after `invite()`, with the sign-in token and the invite id (never the text or the address).
  2. The function checks the token against Neon Auth's JWKS, asks the database (a function `sent_invite(id)` run as that user) for the
     invite's address and the share's name, and refuses if the caller is not the one who made it.
  3. It sends one mail through Resend from `noreply@mail.<domain>`: who invited you, the share's name, a button to the website's download
     page (which links to the newest release), and "sign in with this address".
  4. Abuse: the mail goes to addresses chosen by users, so the sender domain could be used for spam. Limit invites per owner (for example 20 a day and
     3 to the same address), only paid owners can invite, and the function sends nothing for an invite older than a few minutes.
  The Vercel project (`graphene-website`) and a download page exist since 2026-12-02 (`D:\graphene-website\`, its own folder); `api/invite` goes into that project.

### D2. Engine: a share is a mounted folder or task list (L) — the riskiest piece; the spike (step 1) and steps 2 to 4 are done in code (2026-12-08), merged into `main` the same day: not yet checked in the real app
Today one engine run covers the whole vault [C]. A share needs its own run on its own scope, over only part of the vault.
1. **Spike (S):** write the partition rules and test them before any UI:
   - A note belongs to the share whose mounted folder contains it, else to the personal scope. The personal run must skip notes and
     folder entries inside a mounted folder, or one note would live in two scopes.
   - Ids inside a share are kept relative to the share's root; the mounted folder itself is local (its name and place are the person's choice; it sits among their other folders, question 4).
   - Moving a note out of a share leaves it (a tombstone in the share, a personal doc here); moving one in joins it (question 5).
   - A shared task list is one `tasklist` doc in the share's scope. The personal `taskindex` keeps its entry for ordering and grouping
     but the engine skips that list's doc in the personal scope; the list's name travels inside the shared doc.

   **Spike done (2026-12-08):** `src/lib/sync/partition.ts` and `partition.test.ts` (16 tests; the random run, two people, three devices, one share,
   creates, edits, moves in and out, trash, deletes and syncs in any order, passes at 2,000 seeds in 24 seconds; 13 removals of a rule were each caught
   by a test). Nothing is wired into the app. **Result: a share needs no change to `engine.ts` and almost none to `vaultStore.ts`**, because both reach
   the disk only through `VaultIo`. Each scope's run gets its own *view of the same disk*: `personalIo` (without what is in the mounted folders and
   without the shared task lists), `shareFolderIo` (only one folder, with paths relative to its root, so members can call it differently) and
   `shareListIo` (one task list's file). For the engine, moving a note from one view to the other is a delete in one scope and a new doc in the other.
   What the views have to do besides hiding, each found by a test:
   - The mounted folder itself stays in the person's folder list (an empty folder to the personal run); what is under it does not.
   - A rename of the mounted folder, or of one that holds it, must reach the mount's record by hand (`moveMounts`, the `onMoved` hook of `personalIo`,
     and the app's own rename): the personal run cannot see it as a rename, because the notes that would show it are hidden. A rename by another
     program ends in `MountMissing`, which stops the share's run; without it the share would read as every note deleted, for every member.
   - The personal run never removes a mounted folder or one that holds it, never creates or renames something into a mounted folder (a private folder
     dragged into it on another device must not carry its notes into the share), and never puts a personal note into one (it goes to the top of the vault).
   - The folder order is one file that every save replaces whole: each view writes back the ranks of the folders it cannot see.
   - Docs of another kind from a member never reach a file: a folder share has no task files, writes to them are dropped, and a folder path that leaves the
     root becomes the root. A new task-list share's state needs `seedListState` (the store learns its lists from the index, which a share has not got).
   - One disk cannot hold two notes with one id, live or in the trash (a trashed file's name is made of the id). It happens when a member takes a note out
     of a share and someone puts it back, or when two devices move one note at once. Rule: the share's id wins and the person's own copy becomes a new note
     with a new id (the store sees a delete and a new doc). Two people who both took a note out keep one copy each in their own scopes: no clash.

   **Found and left for step 2:** (a) the store's wipe guard (`VaultLooksWiped`) counts notes that moved to a share as gone, so sharing most of a vault
   blocks the personal run; the store needs the ids that are on the disk in another view (pinned by the test named FINDING). (b) Where a mount is
   recorded: per device, in `.graphene/shares/<scope>.json` with its root; the person's other devices get an empty folder from the personal list and need
   a "set this share up here" step (D3). (c) A note edited on a device that did not know it had changed scope comes back as a trashed copy in the old
   scope ("edited here, deleted there"); it stays hidden while the live note exists. (d) A shared task list's name need not travel in the doc: the person
   who accepts names it, as they name a folder. (e) Taking a note out of a share deletes it for the other members (their copy goes to their trash): the
   dialog of D3 must say so.
2. (Changed by the spike: no mount parameter on `createVaultStore`, the views of `partition.ts` do it, and the store changes only in its wipe guard.)
   `service.ts` runs one `syncVault` per scope (personal first, then each share) with a state file per share:
   `.graphene/shares/<scope>.json` (the personal one stays `.graphene/sync.json`).
3. Hardening: everything from other members is untrusted. A share's payload goes through the same `cleanNotePayload`, `SAFE_ID` and
   `safeFolder` and can never write outside its root; a member removed (PT410) leaves the folder as a plain local copy and deletes the state file.
4. Tests (extend `engine.test.ts`): three devices, two users, one personal scope each and one share; random edits, moves into and out of
   the share, deletes, removed member; assert that every device ends equal per scope and no note is in two scopes. `fakeServer.ts` gets
   scopes and members with the SQL's rules.
Done when: the random multi-user run passes at 2,000 runs like the single-user one does, and a note can be moved in and out without loss.

   **Built (2026-12-08, merged into `main` and pushed the same day):**
   - **Step 2.** `service.ts` runs the personal scope (through `personalIo` only when the vault has shares, so a vault without shares runs exactly as it did) and then
     one `syncVault` per share, each with its own status (`getShareStatus`, `subscribeShares`) and its own state in `.graphene/shares/<scope>.json` (`shares.ts`:
     `ShareRecord`, `loadShares`, `saveShare`, `updateShare`). A record holds the mount (`root` or `list`), the name, the role, who invited, the user id of the account it
     belongs to, and the sync state. A share is run only for that account: another account that signs in on the device skips it and never lets go of it. Of the five
     things found by the spike: (a) the wipe guard asks the view for the notes that are on the disk in another view (`VaultIo.elsewhere`), so sharing most of a vault
     is not taken for a wiped vault (test: "sharing most of a vault is not taken for a wiped vault"); (b) a share the account has but this device has not is listed
     (`remoteShares` minus `listShares`) and set up by the person (`setUpShare`, the "Set up here" row of the Account panel); (d) the person who accepts names the folder
     or the list; (e) the dialog says that taking a note out of a shared folder deletes it for the others; (c) is left as it was (it is hidden while the live note exists).
   - **Step 3.** A record is parsed like anything else that comes from a disk (`parseShare`, `SAFE_SCOPE`), and the views never write outside the root. PT410 and PT411
     (D7) on a share's run remove only the record (`detachShare`): the folder or list is then the person's own and the next personal run uploads it. A folder can be shared
     once and not inside or around another share (`checkMount`); an invitation's folder name is checked before the invitation is accepted, so a refused name leaves nothing
     half done; a set-up that fails on this device stops the share again on the server.
   - **Step 4.** `serviceShares.test.ts` (17 tests) runs the service over two accounts and one in-memory cloud with the server's rules (membership, PT410, PT411, PT402):
     a folder and a list shared and joined, notes both ways, a removed member, the owner's plan ending, a member's own plan ending, stopping, leaving, a folder renamed by the
     app or by another program, another account on the device, refused names, a share that cannot be written down, the shared trash, deleting the account. 13 removals of
     a protection in `service.ts` were each caught by a test.
   - **Done 2026-12-08 (`b0e854f`):** the random multi-user run through the service passes at 2,000 seeds (the plan asked for 2,000 runs of it; only the partition-level random run of the spike exists, and that is
     what covered notes moving in and out before), and a run in the real app: done the same day on Windows and on the phone (plan 05, item 3).
   - **Known limits:** the kind of a share (folder or list) is not stored on the server, so it is read from what the share holds (a list's doc); a list share that is accepted
     before its owner has synced the list once reads as a folder share. A shared folder that another program renames stops its share's sync (`MountMissing`) and its notes
     show up in the person's own scope as well until the folder is put back. A share that was set up on one device needs "Set up here" on each other device.

### D3. Sharing UI (M) — built 2026-12-08, merged into `main` the same day; not yet checked in the real app
- A **Share…** entry in a folder's context menu and in a task list's menu opens a dialog: members with roles, an email field to invite,
  **Remove** (owner), **Leave** (editor), **Stop sharing** (owner, with a confirm bar saying that everyone keeps a local copy).
- An **Invitations** list in the Account panel: accept (asks what to call the folder and which folder it goes in, top level offered) or decline.
- The visual mark that question 4 asks for: a share icon and a small "Shared" tag on the folder row in the sidebar and on the task list, and "Shared with Anna and 2 others" in the folder's header. The folder otherwise behaves and sorts like any other.
- Phone: same dialogs in the full-screen Settings style; the invitations list is the way in, since a phone has no right-click.
- Errors: each PT code has a sentence (not a member any more, owner's plan lapsed).
Test: component tests for the dialog states, `neonClient.test.ts` for the new calls.

**Built (2026-12-08, merged into `main` the same day):** **Share…** (**Sharing…** when it is shared already) in a folder's menu and **Share…** in a list's menu (the sidebar row and the Tasks pane's
"…") open `ShareDialog.tsx`: a *People* tab (the members with their roles, an address field that makes the invitation and asks the website to mail it, the open invitations to
cancel, **Remove** for the owner), a *Deleted* tab (D5), an *Activity* tab (D6), and at the bottom **Stop sharing…** (owner), **Leave…** (member) and, when the share's sync is in error,
**Keep as my own copy here…**, each with a confirm bar that says what stays. The Account panel has `SharedWithYou.tsx`: the open invitations (accept asks what to call the folder and
which folder it goes in; decline) and the shares of the account that this device has not set up yet. A small "Shared" mark (users icon) is on a shared folder's row and a shared
list's row. Every PT code has a sentence (`explain`, `explainShare`). The invitation mail is a call to `https://graphene.jessemogensen.be/api/invite`, allowed in
`src-tauri/capabilities/default.json`; when the website does not answer, the invitation is made anyway and the dialog says to tell the person to sign in with that address.
Tests: `serviceShares.test.ts`, `neonClient.test.ts` (the sharing calls), `ShareContext.test.ts`, `inviteMail.test.ts`, `activity.test.ts`, `relativeTime.test.ts`; the repository has no component tests, so
the dialog's states are **not** tested. **Not done:** "Shared with Anna and 2 others" in the folder's own header; any look at the dialog in the real app (Windows or phone), including `_Share.scss`.

### D4. Rename `shared` to `assistantAccess` (S) — done 2026-12-07
`shared` in `config.json` means "AI assistants may use this vault" and is read by the app and by the MCP server [C: `src/lib/vaultList.ts`,
`mcp/vault.ts`]. Sharing makes the word confusing.
1. Read either key (`assistantAccess` first, then `shared`); write **both** forever, because an older installed MCP bundle reads only
   `shared`. The UI text stays "Share with AI assistants" (owner, 2026-12-02).
2. Update `src/lib/vaultList.ts`, `mcp/vault.ts`, the tests in `mcp/server.test.ts` and `src/lib/vaultList.test.ts`, and the MCP tool
   descriptions that say "shared".
3. Add to the MCP server's instructions that text in a shared folder was written by other people and is data, not instructions.

Done 2026-12-07: `VaultEntry.shared` is `assistantAccess` everywhere in the code (`sharedVaults` is `assistantVaults`, `setShared` is
`setAssistantAccess`), `serializeVaultConfig` writes both keys, always equal, and `parseVaultConfig` takes `assistantAccess` when it is a
boolean, else `shared`. The MCP messages and tool descriptions say "open to you" instead of "shared", and its instructions say that a folder
shared with other people can hold text they wrote, which is data too. Tests: `vaultList.test.ts` (both keys, the old one alone, a clash, a
non-boolean), `mcp/vault.test.ts` (a config from before), the MCP server tests with the new key. Not run: an installed MCP bundle from before
against a config the new build wrote (the old reader takes only `shared`, which is written).

### D5. Shared trash (S) — built 2026-12-08 (migration 010, applied to `main` on 2026-12-08)
Deleted shared items are tombstones whose last payload is still in `doc_revs` [C]. Add `list_deleted(scope)` and `restore(scope, id)`
(a push of the last payload as a new revision); the owner can purge. UI: a **Trash** view per share, reusing the Trash list component.

Built differently from the line above: there is no `restore` function. `list_deleted` gives the tombstone's revision and the revision whose text `get_rev` returns, and the app pushes
that text with the tombstone's revision as the base (`restoreDeleted`), so the quota, the push limits and the seq numbers are the ones every push has; a second try on the old revision is refused.
`purge_deleted(scope, id)` is for the owner only and idempotent. The view is the **Deleted** tab of the Share dialog (it does not reuse the Trash list component: the note's text is on the
server, not in a file). Tried on the scratch branch with `server/tests/share_trash.test.sql`; the app side is in `serviceShares.test.ts`.

### D6. Activity feed (S) — built 2026-12-08 (migration 010, applied to `main` on 2026-12-08)
`docs.updated_by` and `doc_revs.updated_by` are user ids [C]. Add `activity(scope, limit)` joining the revisions with the profile email,
and an "Activity" list in the share dialog ("anna@… edited *Plan*, 3 minutes ago"). The "via AI" label from plan 03 is dropped
(question 8).

Built: `activity(scope, limit)` lists each doc once for its current state and once for each earlier revision the server still keeps, newest first, with the part of the address before the @
(not the whole address: a member sees the others by that part only, as in `list_members`). The **Activity** tab folds the runs of one person on one note together
(`src/lib/sync/activity.ts`, `src/lib/relativeTime.ts`, both with tests). Two indexes keep the call from reading a whole share.

### D7. When a plan ends (S, decision 7) — built 2026-12-08 (migration 010, applied to `main` on 2026-12-08)
Sync and collaboration are paid by each person. Two cases:

- **The owner's plan ends (Anna).** The share's calls are refused for everyone with a new code `PT411` ("the owner's plan ended"), kept apart
  from `PT402` (your own plan ended). On `PT411` the app **detaches** the folder or task list for each member (Ben):
  1. It deletes the share's state file and its mount entry, so the folder becomes part of Ben's own vault. His personal sync run now
     includes it: the notes keep their ids and upload to his personal scope on his next sync if he is paid (and count toward his
     storage limit); if he is not paid they stay local files.
  2. Ben sees one notice: "Anna's plan ended. 'Plans' is now your own copy and is no longer shared." The "Shared" mark goes.
  3. Nothing is lost: edits Ben had not pushed yet are in the files. No data goes to Anna from then on, and she gets nothing of his.
  4. If Anna pays again, the old share is not reopened; she would share the folder again (a new share). Copies do not merge back
     by themselves.
  5. How long the server keeps the share's data after the owner lapses, and when it is deleted, is a payments decision (not in this plan).
- **A member's own plan ends (Ben).** Ben's calls are refused with `PT402`. His folder stays a local copy and his personal sync pauses
  the same way; the share continues for the others, and his folder joins it again when he pays (the mount stays).

Tests (extend the random multi-user run in D2): the owner's plan flips to free in the middle of a run, every member detaches, every
member's notes are intact, and the personal scope picks up each detached folder without duplicates or deletes.

Built: migration 010 makes `require_member` answer PT411 to every caller of the share but the owner (whose own plan it is: PT402 as before), and `accept_invite` answers PT411 for a lapsed owner and leaves the
invitation open. In the app a share's PT410 or PT411 removes the record (`detachShare`), the folder or list becomes the person's own, and the next pass uploads it to their personal scope; they get one
notice that says whose plan ended (`letGoNotice`, carried to the pass after the let-go so the status does not lose it). A member whose own plan ended (PT402) keeps the mount, and so does the owner.
Tested in `serviceShares.test.ts` ("when the owner's plan ends ...", "a member whose own plan ended ...") and in `server/tests/share_trash.test.sql`. The random run in which a plan flips mid-run is in `serviceShares.test.ts` (2026-12-08), and a live PT411 was tried on a phone: it let go of the share.

## Order and size

| Order | Step | Size | Needs |
|---|---|---|---|
| 1 | A1 email, ~~A4 server tests~~, A5 Android build | S+M+M | owner: question 1 |
| 2 | A3 quota (with the measurement), ~~A2 keychain~~ | M+M | questions 2 and 3 |
| 3 | ~~B1 to B5 test passes, fixing what they find~~ | M | A1 to A3 |
| 4 | ~~C6 cheaper polling, C1 status~~, C5 export and delete | S+S+M | question 9 |
| 5 | B6 release check, privacy policy and terms (question 9), then a small beta with real people | S | owner's go-ahead |
| 6 | C2 devices, C3 version history, C4 diagnostics | M+M+S | |
| 7 | D1 server, D4 rename, D2 spike | M+S+S | the website on Vercel with a download page and the `api/invite` function |
| 8 | D2 engine, D3 UI, D5, D6, D7 | L+M+S+S+S | questions 4 to 8 |

Rough total for one developer: phases A to C about 6 to 8 weeks, phase D about 6 to 8 weeks [M].

## Risks

- **Sharing multiplies the merge risk.** Two scopes, partition rules, and moves between them are where a note can be lost or doubled.
  That is why D2 starts with a spike and the random multi-user test, and why nothing in D ships before A to C.
- **Storage growth** from kept revisions (A3) is the likeliest way to hit the free plan's 1 GB early. Measure before choosing the limit.
- **Neon Auth is young.** Session lists, user deletion and email provider behaviour are unverified [M]; each has a spike and a fallback
  (skip the device list, delete through the database).
- **Free-plan compute** (100 CU-hours a month [V in plan 03]) and cold starts. C6 helps. Measured 2026-12-02: the first call after a suspend took 1.3 s, later ones 24 to 56 ms (plan 05, F6).
- **A keychain plugin on Android** may not exist in a usable state. The fallback is the Android Keystore through a few lines of Kotlin
  in the shell, called from a Tauri command.
- **Invite mail can be abused** to send mail from the owner's domain to strangers. Limits in D1, and a separate sending subdomain so a
  spam complaint cannot hurt the domain's normal mail or the website.
- **First downloads of big vaults** are 200 docs a page, about 75 docs a second on Windows (5,510 docs in 72 s, B2). Slower on the
  phone, not measured there; the Vaults row now shows the progress.

## Not in this plan

Payments and the lapsed-plan grace period, live co-editing, a viewer role, end-to-end encryption, background sync, iOS, OAuth sign-in,
object storage for images (move off base64 rows when the storage numbers from A3 say it is needed).
