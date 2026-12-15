# Graphene

A minimal desktop app for writing markdown notes and keeping reusable code snippets as code blocks inside them — built with Tauri v2, React 19, and TypeScript.

![Graphene screenshot](docs/screenshot.png)

## Features

### Notes
- Markdown notes with a formatting toolbar (hover a button for its shortcut), nested folders and a word count under each note. **Ctrl+E** flips between editing and reading
- **Images**: paste a picture or drop image files onto the open editor. They are copied into an `attachments` folder in your vault and linked as `![](../attachments/xyz.png)`. The name `attachments` is reserved at the vault root, and that folder is not shown in the sidebar

### Checkboxes in notes
- Write `- [ ] item` in a note and click its checkbox in the reading view to tick it. **Enter** on such a line starts the next one, and **Tab** / **Shift+Tab** indent it (or every selected line). Click the arrow at the left of a heading in the reading view to fold the section under it (kept on this device). Pick **Color** in a note's menu (right-click it in the sidebar, or its **…**) to mark it with a coloured dot in the sidebar and by its title; the colour is a `color:` line in the note's file, so it syncs. Drag an item by the grip at its left, in the reading view, to put it elsewhere in its list (its sub-items go with it). Right-click an item (long-press it on a phone, where there is no grip) for **Move up** and **Move down**, and for **Move done items to the bottom**, which puts its list in order

### Tasks
A to-do app of its own, apart from your notes: switch between **Notes** and **Tasks** at the top of the sidebar (**Ctrl+Shift+T**).
- **Lists**, which you can colour and gather in **groups**, plus two smart lists: **My Day** (what you plan for today; it empties itself overnight) and **Important** (starred tasks). Right-click a list to rename, colour, group or delete it; deleting a list or a group asks first and then shows an **Undo** bar (a list comes back with all its tasks, ticked ones too)
- A task has a **due date**, **steps** (smaller things to tick off), a **note**, a star and a list. Click a task to open its details in a pane beside the list and tick its circle to finish it. Finished tasks fold away under **Completed**. Right-click a task for a menu: Rename, Mark as done or important, Add to My Day, a due date (today, tomorrow or **Pick a date…**), Move to list, Copy title and Delete
- Type in **Add a task** and press Enter (**Ctrl+N** puts the cursor there); pick a day with the calendar button first if you like
- Drag tasks to reorder them, or onto a list in the sidebar to move them. Drag lists to reorder them or into a group, and groups to reorder them (a group can sit between lists that are not in a group)
- Deleting a task shows an **Undo** bar (so does deleting a list, a group or a folder; **Ctrl+Z** is the same as clicking Undo while you are not typing). **Ctrl+K** finds tasks as well as notes (a task carries a "Task" tag; `type:task` shows only tasks; a task list is found by its name, `type:list` shows only lists)
- Tasks are stored as plain JSON in a hidden `.tasks` folder of the vault, one file per list, so they follow the vault when you sync or back it up

### Code
- **Ctrl+Shift+N** starts a note with an empty code block; the word after the opening fence is the language (**Ctrl+L** changes it)
- Syntax highlighting (JS, TS, CSS, SCSS, HTML, shell, JSON, Python, SQL and more) and a copy button. **Ctrl+C** with nothing selected copies the code when the note has exactly one block. Code lines wrap and are numbered from 1 in each block; **Alt+Z** (or **Settings**) switches between wrapping and scrolling sideways
- A note that starts with a code block counts as code in the sidebar

### Organization and search
- Drag notes and folders to move or reorder them, or onto Trash to delete. Order by hand, name or recent. A folder is put under another folder with **Move to** in its right-click menu (its notes follow, and their picture links are kept right)
- Deleting a folder moves every note in it up to the folder above and removes its subfolders; an **Undo** bar brings the folders and notes back as they were. Switching between Notes and Tasks keeps the sidebar where you scrolled it, and opening a note from Search opens the folders around it
- Search palette (**Ctrl+K**) finds notes and tasks, with `in:folder` (a task's list too), `type:note`, `code` or `task`, `title:word`, `"an exact phrase"` and `-word`. A note opened from a result has the words you searched for painted until you click or type; a task is lit in its list, with the word painted in its title, until you click or type. **Ctrl+F** finds in the open note
- Right-click works everywhere (**Shift+F10** opens the menu of the selected item); the menu of a note or folder has **Copy path** and **Show in Explorer** (Finder on a Mac). Rename with **F2**

### Trash
- Deleted notes move to a hidden `.trash` folder in the vault, with an Undo bar for a few seconds. Restore or empty the trash from the button at the bottom of the sidebar
- Emptying also deletes pictures in `attachments` that no note mentions any more, but only ones Graphene saved itself

### Import
- Drop `.md` files onto the window to import them into the selected folder, or `.js`, `.ts`, `.css`, `.scss`, `.html` and `.sh` files to import them as code notes. The window says what a drop does while you drag; other files are named in a message, and in the Tasks tab nothing is imported

### Editing, window and updates
- Autosave about a second after you stop typing and before you leave the editor; **Ctrl+S** saves now, **Ctrl+Enter** saves and goes back to reading
- Light, dark or system theme, the note and code fonts and the text sizes (notes, and the interface) are in **Settings** (the gear at the bottom of the sidebar, or **Ctrl+,**). The sidebar hides with the button in the top-left corner and starts hidden in a window narrower than 800px. The window remembers its size and position, and a second launch brings the open one forward
- Updates (Windows): Graphene checks a few seconds after launch. The **Update** pill in the sidebar header appears when one exists and shows the changes of every version you are missing, with an **Install and restart** button. **Settings > About** has the version number and checks again on request

### Keyboard shortcuts

| Shortcut | Action |
|---|---|
| Ctrl+N / Ctrl+Shift+N | New note / code (in the Tasks tab, Ctrl+N goes to Add a task) |
| Ctrl+K | Search palette |
| Ctrl+Shift+T | Switch between Notes and Tasks |
| Ctrl+, | Settings |
| Ctrl+F | Find in the open note (Enter next, Shift+Enter previous) |
| Up / Down | Move through the sidebar list or the search results |
| Ctrl+E | Edit / back to reading |
| Ctrl+S | Save now |
| Ctrl+Enter | Save and go back to reading |
| Escape | Close the editor |
| Ctrl+Z / Ctrl+Shift+Z (or Ctrl+Y) | Undo / redo in the editor |
| Ctrl+B / Ctrl+I | Bold / italic |
| Ctrl+L | Set the language of the code block at the cursor |
| Ctrl+C | Copy the code of the open note (nothing selected, one code block) |
| Alt+Z | Wrap long lines of code, or scroll them sideways |
| F2 | Rename the open item |
| Shift+F10 | Context menu of the selected item |
| Del | Move the item to the trash, or delete the selected folder (asks first) |

### Vaults
- Keep as many vaults as you like (a work vault, a personal one) and switch from the vault name at the top of the sidebar. **Add vault…** (in that menu, and in **Settings > Vaults**) makes a new vault, opens a folder that already has notes, or brings a synced vault from your account to this device; **Settings > Vaults** also renames, reorders and removes them. Removing a vault only takes it off the list; its folder and notes stay on your computer
- Each vault remembers which folders you collapsed. A vault whose folder is missing (a drive that is not connected) says so instead of showing an empty list

### Storage
- A vault is a folder you choose. Every note is a `.md` file with YAML frontmatter, and folders are real folders
- Edit notes elsewhere (another editor, Dropbox, Syncthing, git) and Graphene picks the change up when you switch back to its window. A note you are typing in keeps your text. Windows line endings load fine
- Only `.md` files with an `id` in their frontmatter are notes; anything else in the vault is left alone (snippet files from v0.1.0 are not converted)
- The list of vaults is stored in `%APPDATA%\com.graphene.app\graphene\config.json`. No cloud, no accounts

### Use your notes from AI assistants (MCP)
A small [MCP](https://modelcontextprotocol.io) server lets assistants such as Claude search, read, add to and edit your notes. It reads the vault folder directly, so it works with Graphene closed, and it follows the app's rules (note kinds, search language, to-do lists and tasks).

Open **Settings > AI assistants** to connect one:
- **Claude app:** "Add to Claude" installs the bundled extension (`graphene.mcpb`, also attached to every [release](https://github.com/MogensenJesse/graphene/releases/latest)). No Node.js needed. The Claude app does not update it, so add it again after updating Graphene
- **VS Code and Cursor:** "Add to VS Code" and "Add to Cursor" open the program's own install screen, where you confirm
- **Claude Code, and Codex (which the ChatGPT desktop app shares):** "Add to" runs that program's own `mcp add` command, so it must be on your PATH
- **Gemini CLI and others:** the dialog shows the command or JSON to copy
- Everything but the Claude app needs Node.js 20 or newer. **Test connection** starts the server and says what it found
- ChatGPT and Claude in a web browser cannot reach programs on your computer

What an assistant may do with your notes is set in its own permissions.

| Tool | What it does |
|---|---|
| `list_vaults` | The vaults shared with assistants, and which one is open in Graphene |
| `list_shares` | The folders, to-do lists and notes that other people share, with your role (read only) |
| `list_folders` | The folders, with how many notes each holds and whether other people share them |
| `create_folder` | An empty folder (the folders above it are made too) |
| `rename_folder` | Give a folder a new name; its notes come along |
| `move_folder` | Move a folder with everything in it into another folder; picture links are kept right |
| `search_notes` | Find notes with the app's search language; an empty query lists the newest |
| `read_note` | The whole text of a note |
| `create_note` | A new note, optionally in a folder (created if missing) |
| `append_to_note` | Add text to the end of a note |
| `edit_note` | Replace `old_text` with `new_text` in a note; it must match exactly and appear once, unless `replace_all` is set |
| `rename_note` | Give a note a new title |
| `move_note` | Move a note into a folder or out of its folder; picture links are kept right |
| `read_picture` | Look at a picture of a note (PNG, JPEG, GIF or WebP, up to 5 MB) |
| `add_picture` | Save a picture (as base64) in the vault, optionally linked at the end of a note |
| `list_task_lists` | The to-do lists with their colour, open counts and whether other people share them, and how many tasks are in My Day and Important |
| `list_tasks` | To-do tasks, soonest due first, with steps, note and flags; filter by `list`, `due_by`, `important`, `my_day`, `include_done`, or find them with `query` (the search language of the palette) |
| `add_task` | A new task in a list (the default list without one), with optional due date, note, steps, important, my day |
| `update_task` | Change a task's title, due date, note, important, my day, move it to another list, or add, retitle and remove steps |
| `complete_task` | Tick or untick a task, or one of its steps |
| `create_task_list` | A new empty list, optionally in an existing group |
| `create_task_group` | A new empty group of lists |
| `rename_task_group` | Rename a group; its lists stay in it |
| `update_task_list` | Rename a list, colour it, or move it into a group or out of one |
| `delete_note` | Move a note to Graphene's Trash, where you can restore it (not a note other people share) |
| `delete_folder` | Remove an empty folder (not one other people share) |
| `delete_task` | Delete one task for good (not in a list other people share) |
| `delete_task_list` | Delete a list that has no task in it (not the default list, not a shared one) |
| `delete_task_group` | Delete a group of lists; its lists stay |
| `set_order` | Put notes, folders, tasks, lists or groups first in their order; the others follow as they were (shown when the list is set to Order by hand) |

- What it can delete, it deletes carefully: a note goes to your Trash (restore it there), a task is gone for good, a list or a folder only when it is empty, a group leaves its lists, and nothing that other people share (that is for you to delete in Graphene). It cannot start, change or end a share (that needs your signed-in account, and invites other people): `list_shares` only reads. The tools that only read are marked read-only, so assistants can treat them differently from the ones that write
- It can use all your vaults. A vault is shared unless you switch off **Share with AI assistants** for it in Settings > Vaults. Every tool takes an optional `vault` name (from `list_vaults`): reading defaults to the vault open in Graphene, and with more than one vault shared, an assistant has to name the vault it writes to. Changes you make in Graphene apply without restarting the assistant
- `--vault <folder>` (or `GRAPHENE_VAULT`, or the folder in the Claude extension) limits it to that one folder
- If a note is open in Graphene with unsaved typing and an assistant changes it, Graphene keeps your typing and asks whether to keep it or load the assistant's version. An assistant never writes over a note or task file that changed while it worked: it reads it again once, and says so when that fails
- With sync on, what an assistant writes is synced like your own edits: within about a minute while Graphene is open on that vault, otherwise the next time you open it. `list_vaults` tells an assistant which vaults are synced
- The text of your notes is handed to the assistant, so only connect ones you trust

To set it up from the source instead (here for Claude Code):

```bash
npm run build:mcp
claude mcp add --scope user graphene -- node <path to dist-mcp/graphene-mcp.mjs>
```

`npm run pack:mcpb` builds the Claude extension, `dist-mcp/graphene.mcpb`. `node dist-mcp/graphene-mcp.mjs --check` says which vaults it would serve; see [mcp/README.md](mcp/README.md).

## Install on a Mac

Download `Graphene_macos-universal.dmg` from the [latest release](https://github.com/MogensenJesse/graphene/releases/latest) (Apple silicon and Intel, macOS 13 or newer) and drag Graphene to Applications.

Graphene is not signed with an Apple Developer ID (that costs money a free app does not have yet), so macOS stops it the first time:

1. Open Graphene once and dismiss the warning.
2. System Settings > Privacy & Security > scroll down to the message about Graphene > **Open Anyway** > enter your password.

(Right-click > Open no longer works for this on macOS 15 and later.) Or in Terminal: `xattr -dr com.apple.quarantine /Applications/Graphene.app`, then open it. This is needed once; the app should update itself afterwards (the updater checks its own signature, not Apple's). The sync sign-in is kept in your login keychain: it may ask for your password after an update, and **Always Allow** stops that.

Shortcuts are the same with the Command key in place of Ctrl; the menus show them that way.

## Stack

- [Tauri v2](https://tauri.app) — desktop shell (transparent acrylic window, no decorations; a native title bar with traffic lights and vibrancy on a Mac)
- React 19 + TypeScript — UI
- Vite — build tooling
- SCSS + CSS custom properties — styling
- [Lucide](https://lucide.dev) icons (ISC license), copied as inline SVG in `src/components/ui/Icon.tsx`
- [Biome](https://biomejs.dev) — linting and formatting
- [MCP TypeScript SDK](https://github.com/modelcontextprotocol/typescript-sdk) — the notes server (`mcp/`)

## Development

```bash
npm install
npm run tauri dev
npm test
```

`tauri dev` and `tauri build` first build the MCP server and the Claude extension, because the app ships them.

`tauri dev` serves on port 1420, or on the next free port when another app holds it (the terminal says which). Set `GRAPHENE_DEV_PORT` to start the search elsewhere. `npx tauri dev` skips this and needs 1420 free.

## Build

```bash
npm run tauri build
```

Builds sign the updater files, so set `TAURI_SIGNING_PRIVATE_KEY` (the key file's path or contents) and `TAURI_SIGNING_PRIVATE_KEY_PASSWORD` first; without them the build fails at the end. `tauri dev` needs neither.

## Releases

A GitHub Action builds the Windows installer when a version tag is pushed, adds `graphene.mcpb` to the draft release, and installed copies update themselves from it. Two more jobs add the signed Android app and the Mac app (a universal `.dmg`, ad-hoc signed) to the same draft. "Run workflow" on **macOS check** builds and tests the Mac app without a release.

1. While you work, add short lines under `## Unreleased` in `CHANGELOG.md`, grouped as `### New`, `### Changed`, `### Fixes` and `### Other`. The same text becomes the GitHub release notes and the changelog inside the app.
2. `npm version patch` (or `minor` / `major` / an exact number). It checks the changelog, bumps `package.json` and `src-tauri`, turns `## Unreleased` into `## vX.Y.Z`, commits "Release vX.Y.Z" and tags it. The working tree must be clean.
3. `git push --follow-tags`
4. Review the draft release on GitHub and publish it. Installed apps only see published releases.

One-time setup: generate a signing key with `npx tauri signer generate -w %USERPROFILE%\.tauri\graphene.key`, put the public key in `src-tauri/tauri.conf.json` (`plugins.updater.pubkey`), and add the repository secrets `TAURI_SIGNING_PRIVATE_KEY` (the key file's contents) and `TAURI_SIGNING_PRIVATE_KEY_PASSWORD`. Keep the private key safe: without it, installed copies can no longer update. Copies from before v0.2.0 have to be reinstalled by hand once.
