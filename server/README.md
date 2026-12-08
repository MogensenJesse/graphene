# server

The hosted side of Graphene's paid tier: one Neon project (`graphene`, `aws-eu-central-1`) with Neon Auth (email code sign-in) and the
Data API. Design and decisions: [docs/plans/03-cloud-sync-and-collaboration.md](../docs/plans/03-cloud-sync-and-collaboration.md).

## Migrations

`migrations/NNN_name.sql`, applied in order to the project's database. Nothing runs them automatically: try a change on a Neon branch,
then apply the same file to `main`. The tables live in the `sync` schema, which the Data API does not expose; the app only calls the
functions in `public` (`ensure_profile`, `create_vault`, `delete_vault`, `delete_account`, `list_scopes`, `pull`, `push`, `get_rev`,
`list_revs`, `missing_blobs`, `put_blob`, `get_blob`, `collect_blobs`, `head`, and since 008 `create_share`, `invite`, `sent_invite`, `cancel_invite`,
`list_invites`, `accept_invite`, `decline_invite`, `list_members`, `remove_member`, `leave_share`, `stop_sharing`, and since 010 `list_deleted`, `purge_deleted`, `activity`), each of which checks the caller's sign-in token, the scope's membership and the owner's tier
(`delete_vault` and `delete_account` only that the caller is the owner, so a free or over-the-limit account can always leave). Only
`authenticated` may execute them (`PUBLIC` does not). Applied so far: 001 and 002 (2026-12-01), 003 (2026-12-02), 004 (2026-12-02), 005
and 006 (2026-12-03), 007 (2026-12-04). 008 (sharing, 2026-12-07). 009 (a limit on invitation mails, 2026-12-07). 010 (shared trash, activity and PT411, 2026-12-08). **After a migration that adds a function the Data API answers 404** ("Could not find the function ... in the schema cache")
until its schema cache is refreshed: `update_data_api` (Neon MCP) with the settings it already has (`db_schemas: ["public"]`) does it;
`NOTIFY pgrst, 'reload schema'` did not.

## Sharing (migration 008, plan 04 D1)

A share is a scope of kind `share` (the table and the kind were there since 001). 008 adds `sync.invites` (an invitation is for an address; its
state is open, accepted, declined or cancelled) and `sync.gone_members`, and eleven functions. **Who may do what:** only the owner invites
(`invite`), takes an invitation back (`cancel_invite`, a wrong address), removes a member (`remove_member`) and ends the share
(`stop_sharing`: the docs, kept versions, images and invitations are deleted, the storage goes back to the owner, and every member, the owner's
other devices included, gets PT410). A member can `leave_share`; the owner cannot (PT409). Only the account whose sign-in address the
invitation names (the `email` of the JWT, which a code proved) sees it (`list_invites`), accepts it (`accept_invite`, as an editor) or declines it
(`decline_invite`); anyone else gets PT404, the same as for an id that is not there, so an id tells nothing. `list_members` gives the owner the
members with their addresses and the open invitations; an editor gets the names (the part before the @) and no invitations.

**Both pay.** `require_member`, which every call about a scope makes, now also refuses (PT402) a caller whose own plan is not paid, so a member
needs a plan to sync a share and to accept an invitation, and the owner's plan keeps it alive. For a vault nothing changes (the caller is
the owner). Leaving, declining, cancelling, removing and stopping need no plan. The owner pays for the storage of a share (the docs count on
the owner's profile, as `push` already did), a member's profile is not charged. A lapsed owner answers PT402 to the members in 008; since 010 it
is PT411 (below).

**PT410.** A member who was removed, who left, or whose share was stopped gets PT410 from every call about the share (`pull`, `push`, `head`,
`list_members`, `leave_share`...), so the app can turn the folder into a plain local copy. `sync.gone_members` keeps the mark for 30 days
(cleaned by `invite`); after that the call says PT403, which the app must take the same way. Accepting again clears the mark.

**Abuse.** An invitation makes the website's function send a mail to an address someone else chose. At most 20 invitations a day per owner and 3
a day per address from any owner (PT429, cancelled and decided ones count, so cancelling does not free the limit), only a paid owner can
invite, at most 20 shares per owner (PT400), an open invitation lives 30 days (older ones are deleted by `invite`), and a second `invite` for an
address that already has an open one gives the same id instead of an error, so a retry after a lost answer is harmless.
`sent_invite(id)` is what the mail function calls with the inviter's token: it gives `{ email, share, from }` only to the one who made the
invitation, only while it is open and under 10 minutes old (PT404 otherwise), so that function cannot be used to mail someone else's or an old
invitation.

**An invitation is mailed at most twice (migration 009).** In 008 `sent_invite` answered every time for 10 minutes, and each answer is one mail to an
address that someone else chose, so one invitation could be turned into many mails by calling the website's `api/invite` again and again. 009 adds
`sync.invites.mail_count` and makes `sent_invite` count its answers: the third ask says PT404 (a retry after a send that failed is allowed, nothing more).
Asks that are refused are not counted. With the limits above that is at most 6 mails a day to one address. Tried on `scratch-p3-collect` with the
extended `tests/share.test.sql` (the whole file passed); a copy of the function loosened to 3 answers failed the new assertion, as it should.
`sent_invite` writes now, so it is no longer `stable`: the Data API calls it with POST, as the website's function does.
**Applied to `main` on 2026-12-07** (the owner said go), in one transaction, when `main` had 6 accounts, 4 vaults and no invitation. Checked there: the function body equals the file
(whitespace aside), it is `security definer` with the same grants (only `authenticated`, not `PUBLIC`), `mail_count` is `integer not null default 0`, every account's `used_bytes` still
equals `recount`. Then `update_data_api` with the settings it had, and through the Data API as `delivered@resend.dev` (signed in by the real flow, signed out again): `sent_invite` with an id that
is not there answered 404 PT404 over POST (a read-only transaction would have refused its UPDATE with another error, so it runs read-write), and `list_invites` 200 `[]`. The first call after
the cache refresh, `ensure_profile`, answered PT401 once again, as after 008, and nothing was written.

**Tried** on the branch `scratch-p3-collect` (the old scratch branch, migrations 001 to 007 plus 008) with `tests/share.test.sql`: every rule above
as made-up users (a stranger, an editor, a free account, a lapsed owner, an address that is someone else's), PT410 against PT403, the limits and
their reset, expiry, a member's push and who pays for it, stopping and the storage given back, `delete_account` with and without another member
in a share, and who may call the functions and read the tables; then the whole of `tests/sync.test.sql` again, which passed with 008. The bodies of
the twelve functions on the branch were compared with the file (whitespace and comments aside).

**Applied to `main` on 2026-12-07** (the owner said go), in one transaction (all or nothing), when `main` had 6 accounts, 4 vaults, no share and no member but an owner. Checked
there: the twelve functions equal the file; only `authenticated` can call the eleven (`require_member` is internal, as before); the two new tables are closed (RLS on, no
grant); every account's `used_bytes` still equals `recount`; the vaults are unchanged. Then `update_data_api` with the settings it had (`db_schemas: ["public"]`), and through
the Data API as the test account `delivered@resend.dev` (signed in by the real flow, read-only calls): `list_invites` 200 `[]`, `list_members`, `invite` and `stop_sharing` on
a scope that is not there PT403, `sent_invite` PT404, and `ensure_profile` and `list_scopes` as before. The very first call after the cache refresh, `ensure_profile`,
answered PT401 once; the same call 4 more times, with a new sign-in, was fine, so it was taken for the Data API warming up; if a sign-in ever shows "signed out" right
after a Data API settings change, that is the likely cause. Not done: the website's mail functions are written (in the website's repository, branch `claude/mail-functions`) but not deployed, and nothing in the app.

## Shared trash, activity, and the owner's plan ending (migration 010, plan 04 D5, D6, D7)

**D7, PT411.** In 008 a member of a share whose owner had gone back to the free plan got PT402, "sync is a paid feature", the same as for a member whose
own plan ended, and the app could not tell them apart. `require_member` now answers PT411 to every caller of the share but the owner, whose own plan it
is (PT402 as before). `accept_invite` says PT411 too when the owner of the share lapsed, and leaves the invitation open. A member's own plan is
still PT402, and the mount stays (the app waits until they pay). Leaving, removing and stopping need no plan, so a lapsed owner can still end the share
and a member can still leave it. The app takes PT411 like PT410: the device lets go of the share, and the folder or list is the member's own.

**D5, shared trash.** A delete in a share is a tombstone, and `push` keeps the last live revision of it in `sync.doc_revs` (005): that is what `list_deleted` lists
(notes and lists, newest deletion first, 1 to 200, with the title, who deleted it as the part of the address before the @, and two numbers: `rev`, the
tombstone's revision, and `from_rev`, the revision whose text `get_rev` gives). There is **no `restore` function**: the app pushes that text with the tombstone's
`rev` as the base, so the quota, the push limits and the seq numbers are the ones every push has. `purge_deleted(scope, id)` is for the owner only (PT403 for an editor): it
drops the kept revision, the tombstone stays (a device that has not synced yet must still find the doc deleted), the space goes back to the owner's count, and doing it twice
changes nothing. A doc that is not deleted is PT404.

**D6, activity.** `activity(scope, limit)` is the newest changes of a share's notes and lists, newest first (1 to 200, 50 when not given): each doc once for its current state
(created if it is revision 1, edited, or deleted) and once for each earlier revision the server still keeps, with the title (a deleted note's is from its last live revision) and
who, as the part of the address before the @. A note that is saved often is in it often; the app folds the runs of one person together. Two indexes (`docs_by_time`,
`doc_revs_by_time`) keep it from reading a whole share. A payload is not trusted to be JSON, so the title comes from `sync.title_of`, which gives null for one that is not.

**Tried** on `scratch-p3-collect` (001 to 009 first) with `tests/share_trash.test.sql` (new: the trash, a restore by push, purge and the owner's count, activity and its limits,
PT411 on every call of a share, the owner's PT402, an invitation to a lapsed owner, a member's own plan, leaving and stopping when the owner lapsed, and who may call the three) and
`tests/share.test.sql` (one assertion changed: the member's call when the owner lapsed is PT411). Both passed. `tests/sync.test.sql` was not run again: 010 changes
`require_member` only for a caller who is not the owner. **Applied to `main` on 2026-12-08** (the owner said go). Checked afterwards with a query of the owner's: the six functions are there (`accept_invite`, `activity`, `list_deleted` and `purge_deleted` in `public`; `require_member` and `title_of` in `sync`), PT411 is in the bodies of `require_member` and `accept_invite`, and none of them can be run by PUBLIC. **Not checked yet:** the bodies against the file, whether the Data API's schema cache has been refreshed (a 404 from `list_deleted` means it has not: `update_data_api` with the same settings), and a live PT411 as HTTP 411 (it needs an accepted invitation, so after the invitation mail is deployed). **Checked in the real app on 2026-12-08** (Windows and a phone, two accounts): the Data API's cache is fresh (the Deleted and Activity tabs answer), the shared trash shows who deleted a note for good, and a live PT411 (the owner set to free for four minutes) made the phone let go of the share and keep the folder as its own; the owner went back to paid.

## Unused images (migration 007, plan 05 P3)

The app's own sweep removes a picture's *file* when no note names it, but the copy in `sync.blobs` used to stay and count against the 250 MB
until the vault was deleted. `collect_blobs(scope)` removes it. A picture goes when all of this holds: it is one of the app's own names (ten
characters of `[A-Za-z0-9_-]`, a dot, an extension: what `saveImage` makes; any other name is never touched); it is older than 30 days (the
later of `created_at` and `seen_at`); no live note's text names it; no kept older version of a live note names it (so Version history can
still show the picture: it is freed when the version rolls off, or when the note is deleted); and nobody asked for it in the last 30 days.
`missing_blobs` is what a device calls just before it sends a note that has pictures, and since 007 it also sets `seen_at` of the names it
is asked about (at most once a day each), so a picture a device is about to use cannot be taken from under it. The 30 days are the grace for
a note on a device that has not synced yet. A deleted note counts for nothing (its pictures go 30 days after the delete, though its kept
last version stays). Names are looked for the way the app's own sweep does: as bare text, in any capitals, not only in a link, and the scan
does not use the extension up (`a.b.png` names both `a` and `b`).

The app asks after a full sync (never a poll), at most every 12 hours per vault per run of the app; `scopes.collected_at` is the same limit
here, so a modified app cannot make the server read the whole vault again and again. The call takes the owner's row lock first, like every
function that changes what is stored, so a push cannot add a reference while it decides; it takes the bytes off `used_bytes` (an image costs its
data and `sync.row_overhead()`) and answers `{ skipped, removed, freed }`. With no picture old enough it does not read the notes at
all. Members only, like the others. **Cost:** it reads the text of every live note and of every kept older version once. On a test vault of
5,000 notes with 6 kept versions each (142 MB of text, more than a real account holds next to its pictures) that took 0.8 s once the data
was in memory and 22 s on the first read after a bulk load on a small compute (the pages are read in); the scan itself runs at about
150 MB/s. Tried on a branch (the new part of `tests/sync.test.sql`: the five reasons to keep a picture, a deleted note, a young one, other
capitals, `K.J.png`, the 12-hour limit, `used_bytes` against `recount`, PT403 for a stranger, PT401 signed out), then applied to
`main` and checked through the Data API as a signed-in stranger (PT403, so the function is there). Not run on a real vault: the first
pictures that are old enough are the ones saved before 2027-01-03.

## Version history (migration 006, plan 05 C3)

`list_revs(scope, id)` lists the versions the server keeps of one note, newest first: `rev`, `updated_at`, `updated_by` (the local part of
the email of whoever pushed it), `size` (bytes of its payload) and `current` (true for the doc row, false for a kept old revision). The
text of one comes from `get_rev`, which is older. A deleted note lists only its last live revision (the one its delete kept), never as
current. Members only, like the others. The app's "Version history…" (a note's menu, only in a vault that syncs) shows the list and the
chosen text beside the note, and **Restore** is an ordinary local edit that the next sync sends as a new version, so nothing is
rewritten on the server. A version is a *push*, not a keystroke: a note edited offline for a week is one version, and the server keeps
the newest 30 old ones (see Storage limit). Tried on a branch (the `list_revs` assertions of `tests/sync.test.sql`, as a cut-down copy
through the Neon tools: order, `current`, size, who, 31 entries after 40 edits, a deleted note, PT403 for a stranger, PT401 signed
out, callable by `authenticated` only), then applied to `main`.

## When someone reports a missing note (plan 05 C4)

Ask for **Copy diagnostics** (Settings, Account): the app's version and platform, the account id, the plan and storage, each vault that
syncs on that device (the server's vault id and how many things it tracks), and the last 20 syncs since the app started with their
results ("pulled 1, pushed 0...", or `error: the server refused (HTTP 403, PT403)`, "the vault looks wiped", "incomplete", "signed out"; a
failure that repeats is one line with a count). There are no note texts, vault names, paths or email addresses in it. Then, as the owner
of the project, in the Neon SQL editor (read only; **never change `main` by hand**, see below):

1. The account: `select user_id, email, tier, used_bytes, quota_bytes from sync.profiles where user_id = '<account id>'` (or `where email = ...`).
   Over the limit (`used_bytes` near `quota_bytes`) means pushes are refused with PT413; a free `tier` means PT402.
2. Their vaults: `select s.id, s.name, s.seq, m.role from sync.scopes s join sync.members m on m.scope_id = s.id where m.user_id = '<account id>'`.
3. The note on the server, by its title (the payload is JSON text with a `title`):
   `select id, rev, deleted, updated_at, updated_by, octet_length(payload) as bytes from sync.docs where scope_id = '<vault id>' and kind = 'note' and payload::json ->> 'title' = '<title>'`.
   No row: it never reached the server (the device that wrote it did not sync, see its last syncs). `deleted = true`: it was deleted on
   some device (`updated_by` is the account that did it); its last text is the newest row of `sync.doc_revs` for that `id`.
4. Its earlier texts: `select rev, updated_at, octet_length(payload) from sync.doc_revs where scope_id = '<vault id>' and id = '<note id>' order by rev desc`,
   and `select payload from sync.doc_revs where ... and rev = <n>` for one (JSON: `title`, `body`...). The person can do the same without
   you from the note's "Version history…". A note whose `doc_revs` are gone (more than 30 edits ago) is not on the server any more.
5. A device that stopped syncing: the last syncs say why. PT403 is "no access" (the vault was deleted from another device, or the
   account was), PT413 the limit, PT429 a pause of a minute, "the vault looks wiped" at least 10 notes and 90% of the synced ones gone from the
   folder at once (an emptied or unplugged vault: the app refuses to send that as deletions; look at the folder on that device).
6. Last resort: Neon keeps **6 hours** of history on this project. Make a branch of `main` at a time inside the window (Neon console >
   Branches > Create branch > a past time), read the row there and give the text back through the
   app; do not restore `main` over everyone's work. Neon's query logs and `list_slow_queries` show what ran and what was slow.

## Leaving: delete account (migration 005, plan 05 C5)

`delete_account()` removes everything the caller has on the server, in the lock order of a push (the vaults by id, then the profile row):
the vaults they own (docs, kept revisions and images go by cascade), their place in other people's vaults, the profile, and the sign-in
account itself, `neon_auth."user"` (its sessions and linked accounts go by cascade; the codes that were asked for and not used are deleted
too). Afterwards the address signs up again as a new, empty, free account. **Neon Auth's own `delete-user` is switched off** (`POST
/delete-user` answers 404 to a signed-in session, 2026-12-03, and the Neon tools have no setting for it), and the admin API needs a key the app
must not hold, so the database function does it; its owner (`neondb_owner`) may delete from `neon_auth`. It does not touch the notes on the
person's devices. A vault that other people are members of stops it with PT409 (`stop sharing your vaults first`; shares exist since 008, and
`tests/share.test.sql` checks it with a real member).

A sign-in token lives 15 minutes, so a device that still holds one could call `ensure_profile` after the delete and make an empty profile
with the address again. The id of a deleted account stays for a day in `sync.deleted_users` (no policies, like the other tables; every delete
removes the ones older than a day), and `ensure_profile` answers PT401 "this account was deleted" for it, which the app takes as a
signed-out session. The other functions already answer PT403 for it (it is a member of nothing).

Checked live on `main` (2026-12-03) with a throwaway address (`delivered+c5spike@resend.dev`, Resend's sink): a paid account with a
vault, a note and an image deleted itself (204); its vault, doc, image and profile were gone, the Neon Auth user, its session and its code
too; the old cookie gave 401 from `/token`; the old JWT gave PT401 "this account was deleted" from `ensure_profile`; the same address
signed in with a new code as a new user (a new id, free, empty) and deleted itself again; the other accounts' `used_bytes` still equalled
`sync.recount`. The throwaway user was created through the app's own flow (send code, read the hash from `neon_auth.verification`).

**F9, fixed in the same migration.** A `push` or `put_blob` that had passed `require_member` and then waited for the lock of a vault that
`delete_vault` or `delete_account` was deleting found the row gone and failed on a null (`push`, 23502 = 400) or on a foreign key
(`put_blob`, 23503 = 409). Now `push` says PT403 when the vault's row is not there after the lock, and `put_blob` looks again after taking the
owner's lock (every delete takes it first). `tests/race.mjs` runs it with two connections on a branch: on a branch with 004 only, the
push gave 23502 and the image 23503; with 005 all four races (push and image against `delete_vault` and `delete_account`) wait for the
delete and then answer PT403.

## Cheaper polling (migration 004)

`head(scope)` returns the vault's newest `seq` (the `seq` column of the scope's own row) after the same sign-in, membership and plan
checks as `pull`. A window left open asks it instead of `pull` (see `syncVault`'s `quick` in `src/lib/sync/engine.ts`), and the app runs
a full sync only when it differs from the cursor or something changed on the device. Tried on a branch (the `head` assertions of
`tests/sync.test.sql`: the same number as `pull`'s `head`, moves with an accepted push, not moved by a refused one, PT401 / PT403 / PT402,
callable by `authenticated` only), then applied to `main`, then checked live as the test account: `head` 25 to 33 ms against 49 ms for a
`pull` that finds nothing, a vault that is not the caller's gives PT403. The compute hours of an idle window were not measured.

## Storage limit (migration 002)

Each account has `profiles.quota_bytes` (250 MB by default) and `profiles.used_bytes`. The owner of a vault pays for it, so a shared folder
later counts for whoever shares it. Everything stored counts: the current text of each doc, its kept old revisions, and the images. A push
or an image that would go over the limit stores nothing and answers PT413; a change that frees space is never refused. `ensure_profile`
returns `used_bytes` and `quota_bytes` for the Account panel. `delete_vault` (owner only, not behind the paid check) removes a vault and
all it holds. Old revisions are kept as the newest 30 of a doc, the newest 5 always, and beyond those only while the revisions newer than
them are at most 1 MB; a delete keeps only the last live revision. They are not thinned by age or merged into one, because the merge of two
devices starts from the revision the other device last saw. `used_bytes` is kept by the functions; `sync.recount(owner)` counts it from the
tables and the tests compare the two. Since 003 every doc, kept revision and image also costs `sync.row_overhead()` (256 bytes) on top of its
text, so empty rows are not free, and the delete of a doc is never refused for space (it keeps the last live text as a revision, one row more,
and an account at its limit must still be able to delete).

## Limits against abuse (migration 003)

| Limit | Value | Refusal |
|---|---|---|
| Doc id | `[A-Za-z0-9_-]{1,64}` (what the app makes) | PT400 |
| One push | at most 500 changes, 16 MB, each doc once, payload 6 MB | PT400 |
| Pushes per owner | 120 and 100 MB per minute (a window of one minute that starts at the first push after the last one ended) | PT429, `explain()` says syncing pauses for a minute |
| Synced vaults per account | 20 (the profile row is locked while they are counted) | PT400 |
| Image names in one `missing_blobs` | 5000 | PT400 |
| `pull` | 200 docs by default, at most 500, and about 4 MB of text (one doc is always sent) | |

A conflict now comes back as `{ id, rev, seq }`: the app pulls the server copy itself (the engine only counts conflicts), and 500
conflicts used to send back up to 3 GB. `pull` counts its 4 MB window with `octet_length`, which does not unpack a stored text:
on 120 docs of 0.5 MB (59 MB stored) it went from 210 ms to 9 ms with the same answer. `delete_vault` takes the same locks as a push, in the
same order (the vault, then the owner's profile row); before, a push to another vault of the same owner could commit between its recount and
its update and its bytes were lost from `used_bytes`. The rate counters (`push_window`, `push_count`, `push_bytes`) are on `profiles`, per owner.

## Review of the functions (plan 04, A4, 2026-12-02)

Who can call them: nobody without a sign-in (PT401), nobody who is not a member of the scope (PT403), and nothing for a scope whose owner is not on
the paid tier (PT402), all before any work. So the caller to think about is a signed-in, paying account that sends the worst thing it can.

| Function | What a hostile caller could make it do | Now |
|---|---|---|
| `ensure_profile` | one upsert on its own row | fine (accounts come from Neon Auth, see below) |
| `create_vault` | any number of vaults | 20 per account |
| `list_scopes` | grows with the vaults | bounded by that |
| `pull` | look at 500 docs of 6 MB (3 GB) and unpack all of them to send 4 MB | bytes, not characters: no unpacking of what is not sent |
| `push` | 500 changes of 6 MB; the same doc twice; ids of 200 characters of anything; free empty rows; whole docs sent back as conflicts; any number of pushes | all of those closed (table above) |
| `get_rev`, `get_blob` | read one row of at most 6 or 8 MB | fine |
| `missing_blobs` | any number of names, one lookup each | 5000 |
| `put_blob` | an 8 MB image per call, free per row | row cost; an existing name returns before any lock |
| `delete_vault` | delete up to 250 MB in one statement; raced with pushes | the lock order above |

Not changed, and why:
- **Reads have no rate limit** (`pull`, `get_rev`, `get_blob`). A paying account that loops on `pull` costs Neon data transfer, which the
  free plan limits [M, check the amount in the console]. A counter on a read path means a write per read and a hot row; the callers are paying,
  named accounts, so the remedy is `update sync.profiles set tier = 'free' where email = '...'` and watching the project's consumption in the
  Neon console. Revisit when real payments arrive.
- **A refused push is not counted**, because the refusal rolls the counter back with the rest. It costs at most one push of work (16 MB).
- **The row cost of 256 bytes is an estimate** (row header, key and the two indexes), to be checked on a big vault with
  `pg_total_relation_size` (plan 04, B2).
- **The counters are per owner.** When sharing comes (D1) a member's pushes use the owner's allowance; decide then whether it should be per caller.
- The `delete_vault` / `delete_account` lock order against a push or an image at the same time cannot be tested in one transaction: `tests/race.mjs`
  does it with two connections (see above). The Data API's own cap
  on a request body is not known [M]; the functions cap a push at 16 MB themselves.

Neon Auth, measured 2026-12-02 with `delivered@resend.dev` (Resend's sink; nothing is delivered):
- **Code requests:** 9 in 11 seconds were accepted, the 10th got 429 with `Retry-After: 50`. Another address was refused straight after, so the
  limit is on the source or on the endpoint as a whole (one source cannot tell which). If it is the endpoint as a whole, anyone can stop new
  sign-ins for a minute at a time; a device that is signed in (7 days) is not affected.
- **Wrong codes:** three wrong tries lock the code (403 `TOO_MANY_ATTEMPTS`, then it is gone and a try says invalid). With about 9 codes
  a minute and 3 tries each, one source makes about 27 guesses a minute at a six-digit code: about 4 % a day against one known address, and
  more with more sources. Fine in the testing phase (a free account has nothing on the server); before real users ask Neon whether the code
  length, the tries or the rate can be set, or sign-in needs another check.
- **Password sign-up was on, and is now off (2026-12-02, with the owner's yes).** `get_neon_auth_config` showed `email_password` enabled with
  sign-up allowed and no email verification, and the app only uses the email code. Someone could have signed up with another person's address
  and their own password; when that person later signed in with a code, Neon Auth would find the account that already had their address, so the
  first person could sign in with the password and reach the notes (not exercised). Turned off with `update_auth_email_and_password`
  (`enabled: false`), and the unused Google sign-in (shared credentials, `delete_auth_oauth_provider`) and the organization plugin
  (`update_auth_plugins_organization`) with it. Checked afterwards: password sign-in answers `EMAIL_PASSWORD_DISABLED`, password sign-up
  `EMAIL_PASSWORD_SIGN_UP_DISABLED`, and a code sign-in (with `delivered@resend.dev`) still gives a session cookie and a token. To undo it,
  set `enabled: true` again. Sharing (D1) depends on the email being proven by the code, which it now is.

## Tests

`tests/share.test.sql` is the same kind of file for sharing (migrations 008 and 009): run it on a branch that has 001 to 010, the same way, with its four helper
functions and the `do` block as separate statements. It was run through the Neon tools on 2026-12-07 and passed; `tests/sync.test.sql` passed on the same
branch afterwards. `tests/share_trash.test.sql` is the same for 010 (the shared trash, activity and PT411; three helper functions and the `do` block).

`tests/sync.test.sql` runs the functions as made-up users (it sets the same `request.jwt.claims` the Data API sets) and removes what it made.
Run it on a **branch**, never by hand on `main`: make a branch of the project, apply the migrations to it, then run the file with
`psql "$BRANCH_CONNECTION_STRING" -v ON_ERROR_STOP=1 -f server/tests/sync.test.sql` or, as was done on 2026-12-01, through the Neon tools
(`run_sql_transaction` with the three helper functions and the `do` block as separate statements; it passed on a branch and again on
2026-12-02 for 003; for 004 only the `head` assertions were run, on a branch, as a cut-down copy of the file; the whole file, with the new
`delete_account` part, passed on a branch for 005 on 2026-12-03, and again with the part for 007 on 2026-12-04, run with the `pg` package: no `psql` on the owner's PC). It stops at the first error that starts with `FAILED`. It covers the plan check, conflicts, all-or-nothing pushes,
doc ids, non-members, revisions, images, the limit and the row cost, the push rate, the 20 vaults, `delete_vault`, `delete_account` (a refused
delete removes nothing, a real one removes the vaults, docs, revisions, images, memberships, profile, the Neon Auth user, its session and its
code, and leaves what belongs to others; a free account can leave; the tombstone and the old-id cleanup), the 4 MB window of
`pull` in bytes, the collection of unused images (007), the counter against `recount`, and who may call the functions and read the tables. To call the functions by hand as a
test user (a timing, say) use `run_sql_transaction` with `select set_config('request.jwt.claims', '{"sub":"test-x"}', true)` as its first
statement; setting it from inside a function in a single `run_sql` call gave PT401.

## Settings that are not in a file

- Neon Auth: the trusted origin `http://tauri.localhost` (what the Windows and Android app pages use). Without it Neon Auth answers
  `INVALID_ORIGIN` to a request that carries an Origin header. Email and password sign-in, the Google provider and the organization plugin are
  switched off (2026-12-02): the email code is the only way in. Keep it that way; a new sign-in method needs a look at account takeover first.
- Neon Auth sends its codes through Resend's SMTP (set 2026-12-01 in the Neon console, Settings > Better Auth, Custom SMTP): host
  `smtp.resend.com`, port 465, username `resend`, the Resend API key as the password (sending access, limited to the domain; it lives
  only in the Neon console), sender `Graphene <noreply@graphene-mail.jessemogensen.be>`. The domain is verified at Resend with four records
  at Versio (a DKIM TXT, and an MX, a TXT and a CNAME on the `send` and `rsend` names), plus a DMARC TXT
  `_dmarc.graphene-mail` = `v=DMARC1; p=none;` (monitoring only). The mail text was Neon's default until 2026-12-08 (a custom SMTP only
  changes the sender); its subject uses the Application Name (Settings > Better Auth > Project Info), and changing the text needs a Neon
  Auth webhook that sends through Resend (**done 2026-12-08**: the webhook is on and posts each code to `https://graphene.jessemogensen.be/api/auth-mail`, the website's function; the SMTP setting stays as the fallback when the webhook is off, and the subject is now "Your Graphene sign-in code"). **Do not sign in with made-up addresses any more:** they bounce and hurt the domain's sending
  reputation. Use `delivered@resend.dev` (Resend's test inbox, nothing is delivered anywhere) and read the code from
  `neon_auth.verification` (the value is the base64url SHA-256 of the six digits, then `:` and the tries).
- The paid flag is `sync.profiles.tier`. While there are no payments it is set by hand:
  `update sync.profiles set tier = 'paid' where email = '<address>'`. The profile row appears when that person first signs in.

## Checked on the live project (2026-12-01)

A free account gets 402 from `create_vault`; a paid one can push, pull, get a conflict back for a stale `base_rev`, read an older
revision and store an image; an account that is not a member gets 403 from every function; the tables are not reachable through the Data
API. The first call after a long idle once answered `not signed in` (401) and worked when repeated, so the app retries once on a 401.
