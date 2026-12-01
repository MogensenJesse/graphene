# server

The hosted side of Graphene's paid tier: one Neon project (`graphene`, `aws-eu-central-1`) with Neon Auth (email code sign-in) and the
Data API. Design and decisions: [docs/plans/03-cloud-sync-and-collaboration.md](../docs/plans/03-cloud-sync-and-collaboration.md).

## Migrations

`migrations/NNN_name.sql`, applied in order to the project's database. Nothing runs them automatically: try a change on a Neon branch,
then apply the same file to `main`. The tables live in the `sync` schema, which the Data API does not expose; the app only calls the
functions in `public` (`ensure_profile`, `create_vault`, `list_scopes`, `pull`, `push`, `get_rev`, `missing_blobs`, `put_blob`,
`get_blob`), each of which checks the caller's sign-in token, the scope's membership and the owner's tier.

## Settings that are not in a file

- Neon Auth: the trusted origin `http://tauri.localhost` (what the Windows and Android app pages use). Without it Neon Auth answers
  `INVALID_ORIGIN` to a request that carries an Origin header.
- Neon Auth sends its codes through Neon's shared sender, which is for development only. Before anyone else signs in, set an email
  provider (Neon console > Auth > Email provider, or `update_auth_email_provider`): it needs a sending domain and a key.
- The paid flag is `sync.profiles.tier`. While there are no payments it is set by hand:
  `update sync.profiles set tier = 'paid' where email = '<address>'`. The profile row appears when that person first signs in.

## Checked on the live project (2026-12-01)

A free account gets 402 from `create_vault`; a paid one can push, pull, get a conflict back for a stale `base_rev`, read an older
revision and store an image; an account that is not a member gets 403 from every function; the tables are not reachable through the Data
API. The first call after a long idle once answered `not signed in` (401) and worked when repeated, so the app retries once on a 401.
