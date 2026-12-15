# Product backlog

What could be built or fixed next. None of it blocks anything: take it in this order, or choose another. Bug-sized things first, then the phone gains,
then what waits on the owner. Sizes: S up to a week, M 2 to 4 weeks, L 1 to 3 months (estimates). A finished item is removed, not struck through.
Item ids (K1, A2, ...) are kept so `AGENTS.md` and the audits can still point here; they come from the Android plan, which was removed (it is in Git:
`git log -- docs/plans`), and from the audits in `docs/audits/`.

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
  - the "From your account" rows of the Add vault dialog at 354 px (the old "Add synced vault" button is gone; the dialog was checked only in a
    desktop browser, not on a phone);
  - when the keyboard opens the editor takes its final height at once while the keyboard slides in, so a blank band shows between the toolbar and the
    rising keyboard for about a quarter second (Gboard, OnePlus; nothing is covered; going back is the same in reverse).
- **A2. A search field in the list that filters in place** (it opens the palette now).
- **A3. Swipes:** between the two tabs, from the note edge for Back.
- **A9. The code audit's leftovers:** the recommendations of #21, the one flag shared by the drawer and the list screen when the window rotates across
  600 px, the shell leftovers of #12. Details in `docs/audits/2026-11-27-android-code-audit.md`, "Left alone, and why", "Recommendations" and "To check".
- **A5. Vaults:** order by hand, an icon or colour, moving a note between vaults. [audit Round 8]
- **A7. A monochrome layer** for the themed icons of Android 13 and later. You design the custom logo and icons by hand in the Figma draft
  "Graphene app icons (draft)" (https://www.figma.com/design/d3eILSsuPnQ79HH0jPHEUT), which holds the current icons as editable vectors; the
  monochrome layer is designed there too, then everything is regenerated (see the page's notes).
- **K3. Measure:** 5k and 50k startup after the render and button work (only 20k was measured; the numbers are in `AGENTS.md`);
  the update dialog's unsaved-text hold (no update was available to drive it); a look by eye over the snapped font sizes, gaps, tints, weights and
  scrollbars in both themes (left to you).
- **K4. On a 20k vault:** the search palette finds text in the last batch of bodies about 0.9 s after `bodies-read`, rename and move take 1.3 to 3 s each
  during the load, the task store makes about 22 `exists` and 18 `read_text_file` calls per focus rescan, and the sweep of unused pictures after Empty trash
  lands a few seconds later.
- **K5. Same-named vaults look the same in the Add vault dialog** [S]: the list shows only the server's name, so two vaults called "Notes" cannot be told
  apart (found 2026-12-07). The download itself gets a free name, "Notes 2" (since v2.0.0). `list_scopes` would have to give the date it
  was made and the number of notes (a migration; the next free number is 012); a vault renamed on one device keeps its old name on the server and on
  every other device.
- **M1. A hosted MCP server for synced vaults** [L]: ChatGPT and Claude in a browser or on a phone can only use a remote MCP server (HTTPS with
  OAuth), so with sync they could reach a vault if one ran for it. Researched 2026-12-09, nothing built. Neon Auth (managed Better Auth, beta, on the free
  plan, off on this project) can be the OAuth server: the access token is a JWT only when the client sends `resource`, the scopes are fixed (openid,
  profile, email, offline_access, so there is no read-only scope), and the login and consent pages are ours to host. The MCP server itself would be a
  stateless Streamable HTTP endpoint (`api/mcp.js` in the website on Vercel, or a Neon Function). Three blockers. (1) The OAuth token probably has no
  `role` claim, which the Data API needs (one live token would tell), so the server would hold a database credential and a low-privilege role with
  wrapper functions (a new migration, 012 or later), where today no server holds one. (2) There is no read or search function (`pull` is the only way to list notes), and
  the free plan's 5 GB egress and 100 CU-hours would suspend sync for everyone if an agent loops. (3) The privacy policy says "we do not read your notes"
  and "no cookies", and a shared folder would hand other people's text to the user's AI. Smallest version: read only (list, search, read) first.
- **M2. A Gemini CLI button** [S]: Settings > AI assistants has Add to buttons for the other command-line clients; Gemini's docs page says the CLI was
  replaced by Antigravity CLI on 2026-06-18, so check which command exists now before running one for the person.
- **A4. Quick capture and widgets** (deferred).

## Decided against

Not items: live co-editing, a viewer role, end-to-end encryption, background sync, distributing iOS (no Apple Developer account: it can only run in the simulator), OAuth sign-in, object storage for images,
the Play Store (a new personal account needs a closed test of 12 testers for 14 days), F-Droid, and on the desktop virtualising the tree (the first
render of every row is 480k DOM nodes at 50k notes), a chunked reading view, a Rust-side search index and a file watcher. Deferred: Google's developer
verification for sideloaded apps (the testers can sideload it).
