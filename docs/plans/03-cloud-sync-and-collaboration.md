# Paid tier: accounts, sync and collaboration

Status: personal sync is built (2026-12-01) and live; sharing is built and merged (2026-12-08). What was built, in the order it was done, is in
[04-sync-production-and-sharing.md](04-sync-production-and-sharing.md); what is open is in [05-open-items.md](05-open-items.md); the server is in
`server/README.md`; the app side is in the "Sync" and "Neon backend" bullets of `AGENTS.md`. Related: [02-android-app.md](02-android-app.md). This
plan keeps the decisions and the design that still holds. Evidence markers: **[V]** verified against a source on 2026-11-20/21, **[M]** from
memory or an estimate.

## Summary

- **Free:** no account. Notes and tasks work as they always did, on the desktop and the phone. Nothing goes to the cloud, so free users cost
  nothing to host.
- **Paid:** an account that syncs notes and tasks between a person's devices and lets people edit shared folders and task lists together.

The notes stay plain `.md` files on every device (and the MCP server keeps editing them with the app closed). A sync engine on each device
(`src/lib/sync/`) compares its files with Neon, merges and uploads what is new, and runs only while the app is open.

## Decisions

| Topic | Decision |
|---|---|
| Tiers | Free = local only. Paid = account, sync, collaboration. During testing the paid tier is `sync.profiles.tier`, set by hand; payments (provider, price, grace period) come later |
| Hosting | The database, sign-in and API are on Neon (project `graphene`, `aws-eu-central-1`, free plan). The two mail functions are on the website's Vercel project. Devices keep plain files |
| Encryption | Server-side (at rest and in transit). No end-to-end encryption now; the stored format keeps room for it (unknown frontmatter keys survive an older build). Product copy says plainly that the host can technically read notes |
| Collaboration | Editing only. Roles: **owner** (invites, removes people, stops sharing) and **editor**. No viewer role, no live co-editing |
| Conflicts | A delete beats a concurrent edit, but the note goes to a restorable trash (a shared trash for shared items). A clash on the same lines keeps the local text and saves the other as "<title> (conflict copy)" |
| AI assistants | May edit notes in shared folders: the MCP server edits local files, which sync like any edit. Text written by other people is data, not instructions (the MCP server says so) |
| Sync timing | Only while the app is open, on desktop and Android |
| Region | EU: Frankfurt (`aws-eu-central-1`; Neon Auth was reported AWS-only [M]) |
| Naming | `assistantAccess` in `config.json` means "AI assistants may use this vault"; `shared` is still written for older MCP bundles (plan 04 D4) |
| Vault sync | A vault syncs only when switched on for it; another device downloads it into a **new** local vault, never into one that has notes |
| iOS | Later, with the same app-private vault approach |

## How it was built (where it differs from the first design)

- **No Neon Functions and no Object Storage.** All server logic is Postgres functions (`server/migrations/`) called through the Data API as
  `POST /rpc/<name>`, so "push if the revision is X" is one atomic function. Images are base64 rows in `sync.blobs` (8 MB each at most);
  revisit when the free plan's 1 GB is near (plan 05 F7).
- **Order by `seq`, not a clock.** Each scope has a counter and a doc has a `rev`; nothing reads a device's clock. A push is accepted only when
  `base_rev` is the current revision, else it comes back as a conflict and is merged against the stored base.
- **Revisions are kept server-side** (`doc_revs`, newest 30 per doc): the base of the three-way merge and what Version history reads.
- **Sync state is `<vault>/.graphene/sync.json`**, not a field in `config.json`; the vault's identity is the server's scope id.
- **HTTP and sign-in run in Rust** (`tauri-plugin-http`, `src-tauri/src/auth.rs`): no CORS, the session cookie never reaches the page, which holds
  only a 15-minute JWT. Neon Auth needs an `Origin` header and the trusted origin `http://tauri.localhost`.
- **The paid check is in the database** (the owner's `tier`), so a changed client cannot skip it.
- **Left out on purpose:** background sync, deep links, OAuth sign-in, live co-editing, a viewer role, end-to-end encryption, payments.

## Accounts

Only paid users sign in; free users make no network calls. Sign-in is an **email code** (no browser redirect, same on desktop and phone), through
Neon Auth. Each device has its own session (7 days) in the OS credential store (Windows Credential Manager, Android Keystore); the account panel
lists the devices and can sign the others out. Deleting an account removes the server rows and blobs and leaves local files alone. Region and a
data-processing agreement with each processor are legal items (`docs/legal/README.md`).

## How sync works

Each device keeps `.graphene/sync.json` (the scope id, the cursor, and per doc the server revision and the hash of what this device last read
back). Docs are notes (live or trashed, with their folder and attachments), one task file per list, the task index and the folder list. A sync
pulls everything since the cursor, merges what both sides changed, pushes local changes with the expected revision, and records deletes as
tombstones. It runs at start, on focus, 5 seconds after a change, when the network returns, and by a slow poll (`head` first).

Merge rules (`src/lib/sync/merge.ts`):

- **Note text:** line-level three-way merge against the base (`node-diff3`). Non-overlapping changes merge; the same lines keep this device's text
  and save the other as a visible conflict copy; no conflict markers are ever written into a note.
- **Tasks, lists, groups, folders, steps:** merged by id and field by field (`mergeRecord`); a field changed on one side is taken, on both sides the local
  value wins (only `updatedAt` takes the later), a record removed on either side stays removed.
- **Order:** numeric ranks (`order`, steps of 1024, the midpoint between neighbours, renumbered when the gap is under 1e-6, `src/lib/order.ts`).
- **Delete versus edit:** the delete wins and the note goes to the trash. **Attachments** are immutable: uploaded first, then the note.
- **Folders** have ids of their own on the wire (`folderIds.ts`), so a rename is one change and a folder renamed differently on two devices
  stays one folder.

The prerequisites the plan listed (atomic writes, write-new-then-delete-old, vault identity, folder ids, tombstones, unknown frontmatter keys
kept in `Item.extra`, task merge, ranks, a sync-aware image sweep with a server-side collector, the open editor's conflict bar
`editConflict.ts`, the focus rescan, the `assistantAccess` rename) are all built, some in another shape than first written: sync has its own
`LocalStore` and `Remote` interfaces (`src/lib/sync/types.ts`), and the code the app and the MCP server must share is `AtomicFs` and `TaskFs`.

## Collaboration

**What can be shared:** a folder of notes or a task list. **Roles:** owner and editor; invite by email address (the invitee signs in with that
address, which a code proved); only the owner removes people or stops sharing; both people pay (the owner's plan keeps the share alive, a member
needs their own plan to sync it); leaving or being removed keeps a local copy. On a device a share is mounted as a folder or list among the
person's own, with a "Shared" mark; a note moved out of a share leaves it. Built: one engine run per share over a view of the same disk
(`partition.ts`), the Share dialog (people, deleted, activity), invitations in the Account panel, the shared trash, the activity feed, and
detaching a share when the owner's plan ends (PT411). Details and server rules: plan 04 phase D and `server/README.md`.

## Free-plan limits [V, 2026-11-21]

Per project 1 GB Postgres storage, 100 CU-hours of compute a month, 5 GB network transfer; running out suspends compute until the next period,
and going over 1 GB blocks writes. Compute scales to zero when idle, so the first call after a quiet period is slower (1.3 s measured, later
calls 24 to 56 ms). The paid Launch plan is pay-as-you-go ($0.106 per CU-hour, $0.35 per GB-month, 500 GB of transfer included).

## Risks and open questions

- **Merge correctness** is the heart of it: the engine is pure and tested with random multi-device runs (`engine.test.ts`, `partition.test.ts`,
  `serviceShares.test.ts`).
- **Free-plan ceilings** (1 GB, 100 CU-hours): plan the move to Launch before a wider test; kept revisions are the likeliest way to hit 1 GB.
- **Neon Auth is young.** Its general-availability status and whether the code length, tries and rate can be set are unverified [M].
- **No background sync** means a phone only catches up when opened.
- **Payments** and what a lapsed plan does after a grace period are undecided (plan 05, item 4).

## Sources

Neon pages checked on 2026-11-21: https://neon.com/faqs/free-plan-limits-and-quotas, https://neon.com/pricing,
https://neon.com/docs/data-api/access-control, https://neon.com/docs/auth/guides/plugins/email-otp, https://neon.com/docs/auth/production-checklist.
`node-diff3` (MIT): https://github.com/bhousel/node-diff3.
