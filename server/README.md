# server

The hosted side of Graphene's paid tier: one Neon project (`graphene`, `aws-eu-central-1`) with Neon Auth (email code sign-in) and the
Data API. Design and decisions: [docs/plans/03-cloud-sync-and-collaboration.md](../docs/plans/03-cloud-sync-and-collaboration.md).

## Migrations

`migrations/NNN_name.sql`, applied in order to the project's database. Nothing runs them automatically: try a change on a Neon branch,
then apply the same file to `main`. The tables live in the `sync` schema, which the Data API does not expose; the app only calls the
functions in `public` (`ensure_profile`, `create_vault`, `delete_vault`, `list_scopes`, `pull`, `push`, `get_rev`, `missing_blobs`,
`put_blob`, `get_blob`), each of which checks the caller's sign-in token, the scope's membership and the owner's tier. Only `authenticated`
may execute them (`PUBLIC` does not). Applied so far: 001 and 002 (2026-12-01).

## Storage limit (migration 002)

Each account has `profiles.quota_bytes` (250 MB by default) and `profiles.used_bytes`. The owner of a vault pays for it, so a shared folder
later counts for whoever shares it. Everything stored counts: the current text of each doc, its kept old revisions, and the images. A push
or an image that would go over the limit stores nothing and answers PT413; a change that frees space is never refused. `ensure_profile`
returns `used_bytes` and `quota_bytes` for the Account panel. `delete_vault` (owner only, not behind the paid check) removes a vault and
all it holds. Old revisions are kept as the newest 30 of a doc, the newest 5 always, and beyond those only while the revisions newer than
them are at most 1 MB; a delete keeps only the last live revision. They are not thinned by age or merged into one, because the merge of two
devices starts from the revision the other device last saw. `used_bytes` is kept by the functions; `sync.recount(owner)` counts it from the
tables and the tests compare the two.

## Tests

`tests/sync.test.sql` runs the functions as made-up users (it sets the same `request.jwt.claims` the Data API sets) and removes what it made.
Run it on a **branch**, never by hand on `main`: make a branch of the project, apply the migrations to it, then run the file with
`psql "$BRANCH_CONNECTION_STRING" -v ON_ERROR_STOP=1 -f server/tests/sync.test.sql` or, as was done on 2026-12-01, through the Neon tools
(`run_sql_transaction` with the three helper functions and the `do` block as separate statements). It stops at the first error that starts
with `FAILED`. It covers the plan check, conflicts, all-or-nothing pushes, non-members, revisions, images, the limit, `delete_vault`, the
counter against `recount`, and who may call the functions and read the tables.

## Settings that are not in a file

- Neon Auth: the trusted origin `http://tauri.localhost` (what the Windows and Android app pages use). Without it Neon Auth answers
  `INVALID_ORIGIN` to a request that carries an Origin header.
- Neon Auth sends its codes through Resend's SMTP (set 2026-12-01 in the Neon console, Settings > Better Auth, Custom SMTP): host
  `smtp.resend.com`, port 465, username `resend`, the Resend API key as the password (sending access, limited to the domain; it lives
  only in the Neon console), sender `Graphene <noreply@graphene-mail.jessemogensen.be>`. The domain is verified at Resend with four records
  at Versio (a DKIM TXT, and an MX, a TXT and a CNAME on the `send` and `rsend` names), plus a DMARC TXT
  `_dmarc.graphene-mail` = `v=DMARC1; p=none;` (monitoring only). The mail text is Neon's default (a custom SMTP only
  changes the sender); its subject uses the Application Name (Settings > Better Auth > Project Info), and changing the text needs a Neon
  Auth webhook that sends through Resend. **Do not sign in with made-up addresses any more:** they bounce and hurt the domain's sending
  reputation. Use `delivered@resend.dev` (Resend's test inbox, nothing is delivered anywhere) and read the code from
  `neon_auth.verification` (the value is the base64url SHA-256 of the six digits, then `:` and the tries).
- The paid flag is `sync.profiles.tier`. While there are no payments it is set by hand:
  `update sync.profiles set tier = 'paid' where email = '<address>'`. The profile row appears when that person first signs in.

## Checked on the live project (2026-12-01)

A free account gets 402 from `create_vault`; a paid one can push, pull, get a conflict back for a stale `base_rev`, read an older
revision and store an image; an account that is not a member gets 403 from every function; the tables are not reachable through the Data
API. The first call after a long idle once answered `not signed in` (401) and worked when repeated, so the app retries once on a 401.
