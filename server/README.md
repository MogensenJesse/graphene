# server

The hosted side of Graphene's paid tier: one Neon project (`graphene`, `aws-eu-central-1`) with Neon Auth (email code sign-in) and the
Data API. Design and decisions: the sections below and `AGENTS.md` (the plans they came from are in Git: `git log -- docs/plans`);
the product backlog: [docs/backlog.md](../docs/backlog.md).

## Migrations

`migrations/NNN_name.sql`, applied by hand in order. They are history once applied: never edit one, add the next number. Nothing runs them
automatically: try a change on a Neon branch (and run the tests below there), then apply the same file to `main` in one transaction.

| # | Adds |
|---|---|
| 001 | schema `sync` (profiles, scopes, members, docs, doc_revs, blobs), RLS, the first nine functions |
| 002 | the storage limit (`quota_bytes`, `used_bytes`, PT413), `delete_vault` |
| 003 | hardening: row cost, id and size limits, push rate, 20 vaults, `pull` window in bytes |
| 004 | `head` (cheap polling) |
| 005 | `delete_account`, `sync.deleted_users`, the lock-order fix (F9) |
| 006 | `list_revs` (version history) |
| 007 | `collect_blobs`, `blobs.seen_at`, `scopes.collected_at` |
| 008 | sharing: `sync.invites`, `sync.gone_members`, 11 functions, PT410 |
| 009 | an invitation is mailed at most twice (`invites.mail_count`) |
| 010 | shared trash, activity feed, PT411 |
| 011 | a fifth doc kind, `meta` (a share of one note says so), in the `docs` check and in `push` |
| 012 | `rename_vault` |

012 and the ones before are applied to `main` (008 and 009 on 2026-12-07, 010 on 2026-12-08, 011 on 2026-12-14, 012 on 2026-12-22, the last two after `note_share.test.sql` and `rename_vault.test.sql` passed on a branch of `main`). 011 had to be there before an app that shares notes was released: an app that has it, against a database that has not, cannot make a note share (PT400, nothing left behind). 012 had to be there before the app that renames vaults on the account (2.5.0): without it a rename stays on the device and a toast says so.

**Schema cache.** A migration that adds or changes a function leaves the Data API answering 404 ("Could not find the function ... in the schema
cache") until its cache is refreshed: `update_data_api` (Neon MCP) with the settings it already has (`db_schemas: ["public"]`) does it;
`NOTIFY pgrst, 'reload schema'` did not. The first call after a refresh (`ensure_profile`) answered PT401 once, as if signed out; a new
sign-in fixed it, so take that as the Data API warming up. The first call after a long idle can also answer 401: the app retries once.

## Functions

29 functions in `public`, called as `POST /rpc/<name>` with a JWT: 14 from 001 to 007, 11 from 008, 3 from 010 and `rename_vault` from 012. Every one is
`security definer` with an empty `search_path`, and only `authenticated` may execute it (`PUBLIC` may not; the tests check it).

- **Account and vaults:** `ensure_profile`, `create_vault`, `rename_vault`, `delete_vault`, `delete_account`, `list_scopes`.
- **Sync:** `pull`, `push`, `head`, `get_rev`, `list_revs`.
- **Images:** `missing_blobs`, `put_blob`, `get_blob`, `collect_blobs`.
- **Sharing (008):** `create_share`, `invite`, `sent_invite`, `cancel_invite`, `list_invites`, `accept_invite`, `decline_invite`, `list_members`,
  `remove_member`, `leave_share`, `stop_sharing`.
- **Shared trash and activity (010):** `list_deleted`, `purge_deleted`, `activity`.
- **Helpers in `sync` (not callable):** `require_member` (sign-in, membership, plan: every call about a scope makes it first), `doc_bytes`,
  `recount`, `row_overhead` (256), `title_of` (the title of a payload, null when it is not JSON).

The tables are in the `sync` schema, which the Data API does not expose; RLS is on with no policies. `rename_vault`, `delete_vault` and `delete_account` only
need the caller to be the owner, so a free or over-the-limit account can always leave; so can leaving, declining, cancelling, removing and
stopping a share.

## Error codes

PostgREST turns `PTnnn` into HTTP status `nnn`. The app's sentences are in `explain()` / `explainShare` in `src/lib/sync/syncMessages.ts`.

| Code | HTTP | Means |
|---|---|---|
| PT400 | 400 | bad input: a change, an id, an image name, more than 500 changes or 16 MB in a push, over 20 vaults or 20 shares |
| PT401 | 401 | not signed in (also "this account was deleted", from `ensure_profile`) |
| PT402 | 402 | the caller's own plan is not paid |
| PT403 | 403 | no such vault or share for this caller (also: a removed member after 30 days, a vault deleted during a push) |
| PT404 | 404 | no such invitation, deleted item or member (also for someone else's invitation, so an id tells nothing) |
| PT409 | 409 | refused: the owner cannot leave a share (stop it instead), already a member, `delete_account` while others are in the account's vaults |
| PT410 | 410 | removed from the share, left it, or it was stopped (kept 30 days in `sync.gone_members`) |
| PT411 | 411 | the owner of the share is not on the paid plan any more (to every caller but the owner, whose own plan is PT402) |
| PT413 | 413 | storage limit reached; nothing was stored |
| PT429 | 429 | too many pushes (a minute's pause) or too many invitations |

## Limits

| Limit | Value | Refusal |
|---|---|---|
| Storage per account | 250 MB (`quota_bytes` 262,144,000), counted on the owner: docs, kept revisions, images, plus `row_overhead()` (256 bytes) a row | PT413 |
| Doc id | `[A-Za-z0-9_-]{1,64}`, each doc once per push | PT400 |
| One push | at most 500 changes, 16 MB, payload 6 MB | PT400 |
| Pushes per owner | 120 and 100 MB per one-minute window (a member's pushes use the owner's allowance) | PT429 |
| Image | 8 MB (8,000,000 characters), name `[A-Za-z0-9._-]{1,128}`; 5000 names in one `missing_blobs` | PT400 |
| Vaults / shares per account | 20 / 20 | PT400 |
| `pull` | 200 docs by default, at most 500, about 4 MB of text (one doc is always sent) | |
| Kept revisions | the newest 30 per doc, the newest 5 always, the rest only while the newer ones are at most 1 MB; a delete keeps only the last live text | |
| Invitations | 20 a day per owner, 3 a day per address from any owner (cancelled and decided ones count), 30 days open, mailed at most twice | PT429 |

The delete of a doc is never refused for space. A conflict comes back as `{ id, rev, seq }` only. Old revisions are not thinned by age or
merged, because the merge of two devices starts from the revision the other device last saw. `used_bytes` is kept by the functions;
`sync.recount(owner)` counts it from the tables and the tests compare the two. `pull` measures its window with `octet_length`, which does not
unpack a stored text. `delete_vault` and `push` lock the scope row and then the owner's profile row, in that order, so they cannot deadlock.

## Sharing (008 to 010)

A share is a scope of kind `share`. **Who may do what:** only the owner invites (`invite`), takes an invitation back (`cancel_invite`), removes a
member (`remove_member`) and ends the share (`stop_sharing`: docs, kept versions, images and invitations are deleted, the storage goes back to
the owner, and every member, the owner's other devices included, gets PT410). A member can `leave_share`; the owner cannot (PT409). Only the
account whose sign-in address the invitation names (the `email` of the JWT, which a code proved) sees it (`list_invites`), accepts it (as an
editor) or declines it; anyone else gets PT404. `list_members` gives the owner the members with their addresses and the open invitations; an
editor gets the part of each address before the @ and no invitations. Only a paid owner can create a share or invite.

**Both pay.** `require_member` also refuses (PT402) a caller whose own plan is not paid, so a member needs a plan to sync a share and to accept
an invitation. The owner pays for the storage of a share. When the owner's plan ended, every other caller gets PT411 and `accept_invite` says
PT411 too, leaving the invitation open; a member's own plan ending is PT402 and the mount stays.

**PT410 / PT411 in the app:** the device lets go of the share, and the folder or list is the person's own (`detachShare`). After 30 days a
removed member's call says PT403, which the app takes the same way. Accepting again clears the mark.

**Invitation mail.** The website's function `api/invite` (private repository `graphene-website`, deployed) passes the inviter's own token to
`sent_invite(id)`, so the database checks the token. `sent_invite` gives `{ email, share, from }` only to the one who made the invitation, only
while it is open and under 10 minutes old, and counts its answers (`mail_count`): the third ask is PT404, asks that are refused are not
counted. That is at most 6 mails a day to one address. It writes, so the Data API calls it with POST.

**Shared trash (010, D5).** A delete in a share is a tombstone, and `push` keeps the last live revision in `sync.doc_revs`: that is what
`list_deleted` lists (notes and lists, newest deletion first, 1 to 200, with the title, who deleted it as the part of the address before the
@, `rev` of the tombstone and `from_rev`, the revision whose text `get_rev` gives). There is no `restore` function: the app pushes that text
with the tombstone's `rev` as the base, so the quota, the push limits and the seq numbers are the ones every push has.
`purge_deleted(scope, id)` is for the owner only (PT403 for an editor): it drops the kept revision, the tombstone stays, the space goes back
to the owner, doing it twice changes nothing, and a doc that is not deleted is PT404.

**Activity (010, D6).** `activity(scope, limit)`: the newest changes of a share's notes and lists, newest first (1 to 200, 50 by default),
each doc once for its current state (created if revision 1, edited, or deleted) and once for each earlier revision still kept, with the title
and who (the part before the @). The app folds the runs of one person together. Two indexes (`docs_by_time`, `doc_revs_by_time`) keep it from
reading a whole share; the title comes from `sync.title_of` because a payload is not trusted to be JSON.

**Verified in the real app on 2026-12-08** (Windows and a phone, two accounts): the Deleted and Activity tabs answer, the shared trash shows
who deleted a note for good, and a live PT411 (the owner set to free for four minutes) made the phone let go of the share and keep the folder.
Not compared since 010 was applied: the function bodies in the database against `010_share_trash_activity.sql`.

## Unused images (007)

`collect_blobs(scope)` removes pictures nothing uses any more from `sync.blobs`. A picture goes when: it is one of the app's own names (ten
characters of `[A-Za-z0-9_-]`, a dot, an extension: what `saveImage` makes; any other name is never touched); it is older than 30 days (the
later of `created_at` and `seen_at`); no live note's text names it; no kept older version of a live note names it (so Version history can
still show it); and nobody asked for it in the last 30 days. `missing_blobs`, which a device calls just before it sends a note with pictures,
also sets `seen_at` of the names it is asked about (at most once a day each). A deleted note counts for nothing (its pictures go 30 days
after the delete). Names are looked for as bare text, in any capitals, not only in a link, and the extension is not used up (`a.b.png` names
both `a` and `b`).

The app asks after a full sync, never a poll, at most every 12 hours per vault per run; `scopes.collected_at` is the same limit here. The call
takes the owner's row lock first, takes the bytes off `used_bytes` and answers `{ skipped, removed, freed }`; with no picture old enough it
does not read the notes. **Cost:** it reads the text of every live note and kept version once (a test vault of 5,000 notes with 6 kept
versions each, 142 MB of text: 0.8 s warm, 22 s on the first read after a bulk load on a small compute). Checked on a branch of
`main` on 2026-12-22 with a picture made 31 days older: the unused one went, the used one stayed and `used_bytes` dropped by its size (there was
no picture on `main` yet to watch it happen to).

## Version history, polling, deleting an account

- **`list_revs(scope, id)` (006):** the versions the server keeps of one note, newest first: `rev`, `updated_at`, `updated_by` (the local part of
  the email), `size` and `current`. A deleted note lists only its last live revision, never as current. The text of one comes from `get_rev`.
  A version is a push, not a keystroke. The app's **Restore** is an ordinary local edit that syncs as a new version.
- **`head(scope)` (004):** the vault's newest `seq`, after the same checks as `pull`. A window left open asks it instead of `pull` (`quick` in
  `syncVault`, `src/lib/sync/engine.ts`); a full sync runs only when it differs from the cursor or something changed on the device. Neon's
  compute suspends after 5 minutes without a query, so a 10-minute poll keeps it awake about half the time. The app asks every minute only
  while the person is about (the compute is awake then for their own changes anyway) and every 10 or 30 minutes after that.
- **`delete_account()` (005):** removes everything the caller has, in the lock order of a push (vaults by id, then the profile row): the
  vaults they own (docs, revisions, images by cascade), their place in other people's, the profile, and the sign-in account itself
  (`neon_auth."user"`; sessions and linked accounts cascade, unused codes are deleted), so the address can sign up again as a new, empty, free
  account. Neon Auth's own `delete-user` answers 404 and the admin API needs a key the app must not hold, so the database function does it
  (`neondb_owner` may delete from `neon_auth`). A vault that other people are members of stops it with PT409 ("stop sharing your vaults
  first"). The id stays a day in `sync.deleted_users` (cleaned by every delete), and `ensure_profile` answers PT401 "this account was deleted"
  for it, because a 15-minute token that is still valid could otherwise make the profile again; the app takes that as signed out.
- **F9 (005):** a `push` or `put_blob` that waited for the lock of a vault being deleted used to fail on a null (23502) or a foreign key
  (23503); both now answer PT403. `tests/race.mjs` runs that race with two connections.

## Review of the functions (plan 04 A4)

The caller to think about is a signed-in, paying account that sends the worst thing it can.

| Function | What a hostile caller could make it do | Now |
|---|---|---|
| `create_vault` | any number of vaults | 20 per account |
| `pull` | look at 500 docs of 6 MB and unpack all to send 4 MB | bytes, not characters: no unpacking of what is not sent |
| `push` | 500 changes of 6 MB; the same doc twice; ids of 200 characters; free empty rows; whole docs back as conflicts; any number of pushes | all closed (limits above) |
| `missing_blobs` | any number of names | 5000 |
| `put_blob` | an 8 MB image per call, free per row | row cost; an existing name returns before any lock |
| `delete_vault` | delete up to 250 MB in one statement; raced with pushes | the lock order above |

Not changed, and why:

- **Reads have no rate limit** (`pull`, `get_rev`, `get_blob`): a counter on a read path means a write per read and a hot row, and the callers are
  paying, named accounts. A paying account that loops on `pull` costs Neon data transfer (the free plan limits it); the remedy is
  `update sync.profiles set tier = 'free' where email = '...'` and watching consumption in the Neon console. Revisit when payments arrive.
- **A refused push is not counted** (the refusal rolls the counter back); it costs at most one push of work (16 MB).
- **The 256-byte row cost is an estimate** (row header, key, two indexes); check on a big vault with `pg_total_relation_size` (plan 04, B2).
- **The push counters are per owner.** With shares a member's pushes use the owner's allowance (`push` reads the counters of the scope's
  owner); that stays unless one member crowds out the owner in practice.
- The Data API's own cap on a request body is not known; the functions cap a push at 16 MB themselves.

## Neon Auth

- **Email code is the only way in.** Email and password sign-in and sign-up, the shared-credentials Google provider and the organization
  plugin were switched off on 2026-12-02: with password sign-up on and no verification, someone could take an address before its owner
  signed in and later reach the notes (account pre-hijacking). Sharing depends on the email being proven by the code. A new sign-in method
  needs a look at account takeover first.
- **Trusted origin** `http://tauri.localhost` (what the Windows and Android app pages use); without it Neon Auth answers `INVALID_ORIGIN` to a
  request that carries an Origin header. The app's Rust sign-in sets the header itself.
- **Measured on 2026-12-02:** 9 code requests in 11 seconds were accepted and the 10th got 429 with `Retry-After: 50`, for every address (so the
  limit is on the source or the endpoint: anyone could stop new sign-ins for a minute at a time; a signed-in device, session 7 days, is not
  affected). A code gets 3 wrong tries and is then gone (403 `TOO_MANY_ATTEMPTS`): about 27 guesses a minute from one source at a six-digit
  code, about 4% a day against one known address. Fine while a free account holds nothing on the server; before real users, ask Neon whether
  the code length, the tries or the rate can be set.
- **Mail.** Neon sends the codes through Resend's SMTP (Settings > Better Auth > Custom SMTP): `smtp.resend.com` port 465, username `resend`, a
  sending-only Resend key limited to the domain as the password (it lives only in the Neon console), sender
  `Graphene <noreply@graphene-mail.jessemogensen.be>`. The domain is verified at Resend with four records at Versio (a DKIM TXT, and an MX, a
  TXT and a CNAME on the `send` and `rsend` names) plus a DMARC TXT `_dmarc.graphene-mail` = `v=DMARC1; p=none;`. Since 2026-12-08 a Neon Auth
  webhook (event `send.otp`, 5-second timeout) posts each code to `https://graphene.jessemogensen.be/api/auth-mail`, the website's function,
  which mails it through Resend with a key of its own on Vercel (subject "Your Graphene sign-in code"); Neon then sends no mail itself.
  Switching the webhook off brings the SMTP mail back at once.
- **Sign-in tests use Resend's test inbox `delivered@resend.dev`** (nothing is delivered); read the code from `neon_auth.verification` (the value
  is the base64url SHA-256 of the six digits, then `:` and the tries). Made-up addresses bounce and hurt the sending domain's reputation.
- **The paid flag** is `sync.profiles.tier` (`free` or `paid`), set by hand while there are no payments:
  `update sync.profiles set tier = 'paid' where email = '<address>'`. The profile row appears when that person first signs in.

## When someone reports a missing note

Ask for **Copy diagnostics** (Settings, Account): the app version and platform, the account id, the plan and storage, each vault that syncs on
that device (the server's vault id, how many things it tracks) and the last 20 syncs since the app started with their results ("pulled 1,
pushed 0...", `error: the server refused (HTTP 403, PT403)`, "the vault looks wiped", "incomplete", "signed out"; a repeated failure is one
line with a count). No note texts, vault names, paths or email addresses. Then, as the project owner, in the Neon SQL editor (read only;
**never change `main` by hand**):

1. The account: `select user_id, email, tier, used_bytes, quota_bytes from sync.profiles where user_id = '<account id>'` (or `where email = ...`).
   `used_bytes` near `quota_bytes` means pushes are refused with PT413; a free `tier` means PT402.
2. Their vaults: `select s.id, s.name, s.seq, m.role from sync.scopes s join sync.members m on m.scope_id = s.id where m.user_id = '<account id>'`.
3. The note on the server, by its title (the payload is JSON text with a `title`):
   `select id, rev, deleted, updated_at, updated_by, octet_length(payload) as bytes from sync.docs where scope_id = '<vault id>' and kind = 'note' and payload::json ->> 'title' = '<title>'`.
   No row: it never reached the server (look at the device's last syncs). `deleted = true`: it was deleted on some device (`updated_by` did
   it); its last text is the newest row of `sync.doc_revs` for that `id`.
4. Its earlier texts: `select rev, updated_at, octet_length(payload) from sync.doc_revs where scope_id = '<vault id>' and id = '<note id>' order by rev desc`,
   and `select payload from sync.doc_revs where ... and rev = <n>` for one (JSON: `title`, `body`...). The person can do the same from the note's
   "Version history…". A note whose `doc_revs` are gone (more than 30 edits ago) is not on the server any more.
5. A device that stopped syncing: the last syncs say why. PT403 is "no access" (the vault or the account was deleted from another device),
   PT413 the limit, PT429 a pause of a minute, "the vault looks wiped" at least 10 notes and 90% of the synced ones gone from the folder at
   once (an emptied or unplugged vault: the app refuses to send that as deletions; look at the folder on that device).
6. Last resort: Neon keeps **6 hours** of history on this project. Make a branch of `main` at a time inside the window (Neon console >
   Branches > Create branch > a past time), read the row there and give the text back through the app; do not restore `main` over everyone's
   work. Neon's query logs and `list_slow_queries` show what ran and what was slow.

## Tests

Run every file on a **Neon branch** of the project that has the migrations it covers, never by hand on `main`:

`psql "$BRANCH_CONNECTION_STRING" -v ON_ERROR_STOP=1 -f server/tests/<file>`

or, without `psql`, through the Neon tools (`run_sql_transaction` with the three or four helper functions and the `do` block as separate
statements) or the `pg` package. Each makes made-up users (`test-...`, address `<id>@test.invalid`) by setting the `request.jwt.claims` the Data
API sets, removes what it made, stops at the first error that starts with `FAILED` and ends with an "all ... tests passed" notice. (To call
the functions by hand as a test user, make `select set_config('request.jwt.claims', '{"sub":"test-x"}', true)` the first statement of a
`run_sql_transaction`; setting it from inside a function in a single `run_sql` gave PT401.)

| File | Covers |
|---|---|
| `sync.test.sql` (001 to 007) | plan check, conflicts, all-or-nothing pushes, doc ids, non-members, revisions and `list_revs`, `head`, images, the limit and row cost, the push rate, 20 vaults, `delete_vault`, `delete_account` (a refused delete removes nothing, a real one removes vaults, docs, revisions, images, memberships, profile, the Neon Auth user, its session and code, and leaves what belongs to others), the 4 MB `pull` window, `collect_blobs`, the counter against `recount`, and who may call the functions and read the tables |
| `share.test.sql` (008, 009 and the one PT411 assertion 010 changed) | making a share, inviting, what the mail function may ask and its two mails, seeing/declining/accepting, working in a share and who pays, members, limits and expiry, stopping, `delete_account` with and without another member, who may call the functions |
| `share_trash.test.sql` (010) | the shared trash and a restore by push, purge and the owner's count, activity and its limits, PT411 on every call of a share, an invitation to a lapsed owner, a member's own plan, leaving and stopping when the owner lapsed, who may call the three |
| `note_share.test.sql` (011) | a `meta` doc is accepted and pulled like any other, the other four kinds still are, a kind nobody knows and a bad id are refused (PT400), and a sign is in neither the Deleted list nor the activity |
| `rename_vault.test.sql` (012) | the owner renames a vault (no new `seq`), a name of 1 to 200 characters, not a share, not someone else's, also on a free plan, who may call it |
| `race.mjs` (005, F9) | `push` and `put_blob` against `delete_vault` and `delete_account` on two connections (one transaction cannot test it); needs the `pg` package and a branch's direct connection string (no `-pooler`): `node race.mjs <file with the string> [with-account]` |
