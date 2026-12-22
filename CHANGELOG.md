# Changelog

## Unreleased

## v2.5.1

### Changed
- **Smoother corners:** panels, buttons, menus and fields have softer, more flowing corners. Older systems keep the round ones

## v2.5.0

### New
- **Move text by dragging:** in the reading view, drag a paragraph, heading (with its section), code block, table, quote or list item by the grip in the margin. On a phone, long-press and choose **Move up** or **Move down**
- **Vaults on your account:** Settings > Vaults also lists the ones that are not on this device, with their last change. **Download** one, **Download all** into one folder, or delete it from your account
- **Join a vault:** merge a folder that already has notes with a vault on your account, so a second device needs no empty folder. Nothing is deleted
- **Rename a vault everywhere:** a new name reaches your account and your other devices (update them all). The folder on a computer keeps its name

### Changed
- **Sync starts by itself:** on a paid account every vault syncs, also the ones you have already, from the next start. Switch **Sync** off in Settings > Vaults to keep one on this device only
- **Delete a vault:** **Remove** is now **Delete vault…** and means everywhere: this device and your account, after you type its name. Other files in the folder stay, and **Only take it off the list** does what Remove did
- **Shares:** moving a folder or a task into or out of a share asks first, as it does for a note, and a shared list is no longer deleted for everyone: stop sharing or leave it first
- **Settings:** one card per vault, with a switch for Sync and a **…** menu for the rest, and shorter captions
- **Phone:** the Graphene menu (the logo) is the same in Notes and Tasks and has your account, Settings and **Sign out**
- **Sign in:** the code field is ready to type in, and **Send again** mails a new code

### Fixes
- **Sync:** switching it off during a sync really stops it, your last edit is sent as soon as you leave the window, and its messages say what is wrong
- **Shared notes:** a note you share no longer turns up in your other vaults
- **Notes:** a note you move while you edit it stays where you put it, and undoing a delete brings back your last words
- **Edit keeps your place:** the editor opens at the text you were reading, not at the top or the end
- **Tasks:** a step you typed is kept without Enter, an open task shows what another device changed, and My Day turns over at midnight
- **Pictures:** one you changed in another program shows its new look, and a large animated WebP or PNG keeps moving
- **Phone:** leaving with Back no longer crashes the app, and the **+** makes way for the Trash while you drag a note
- **Assistants:** an AI assistant cannot move anything into or out of a share
- **Small things:** checklist grips line up with their text, shortcuts work with Caps Lock on, and task lists come back together with a missing vault folder

## v2.4.2

### Changed
- **First start:** Graphene asks you to sign in before it makes or asks for a vault, and a vault from your account can be your first one

### Fixes
- **Drag and drop:** dragging a note, folder, task, list or checklist item to the top or bottom edge of the list scrolls it, with the mouse too, so it can be dropped at either end
- **Checklists:** an item can be dragged into the checklist under another title
- **Phone:** the menu of a long press on text closes when you move the selection by its handles

## v2.4.1

### New
- **Assistants:** an AI assistant can now delete, carefully: a note goes to your Trash (restore it there), a task is gone for good, a list or a folder only when it is empty, a group leaves its lists, and nothing that other people share

## v2.4.0

### New
- **Mac app:** Graphene runs on macOS 13 or newer (a universal `.dmg` on the release page): the native window with its traffic lights, Command shortcuts and **Show in Finder**. It is not signed with an Apple ID yet, so open it once with **Open Anyway** (see the README)

### Changed
- **Checklists (phone):** long-press an item and pick **Move up** or **Move down**, instead of the grip at its left, which is gone there (the right-click menu has them too)

## v2.3.0

### New
- **Vaults:** **Add vault…** (in the vault menu and in Settings) makes a new vault, opens a folder, or brings a synced vault from your account to this device, in one dialog, on the phone too
- **Appearance:** an **Interface size** in Settings makes the text of the sidebar, menus, dialogs and task lists smaller or larger (the old **Text size** is now **Note text size**)
- **Tasks (phone):** an open list has the round **+** too: it starts a task in that list

### Changed
- **Sharing:** moving a note into or out of a shared folder asks first, and says who will see it or lose it
- **Vaults:** in Settings the rename is a button, Open, Save as zip and Remove are buttons (Remove in red), and each vault says what sync and sharing with AI assistants do
- **Tasks:** a group can be put between lists that are not in a group, by dragging it (a list goes above a group on the top edge of its header, with a line) or with **Move up** and **Move down** (update every device: an older version shows the groups first again)
- **Sync:** a thin line along the top of the window shows while a vault syncs (red when it stopped; tap it for the details), instead of the ring in the sidebar's header
- **Phone:** Trash and Settings are behind the Graphene logo at the top of the list, which leaves room for the vault name
- **Tasks (phone):** Search, My Day, Important and Tasks scroll away with the lists, so more lists fit the screen
- **Editor:** **Tab** in a note's title moves to the text, not to the folder picker and the buttons

### Other
- **Code:** internal clean-up (the app, sidebar and Share dialog are split into smaller files), no change for you

## v2.2.0

### New
- **Editor:** **Tab** and **Shift+Tab** move every selected line: list items by a level, other lines by two spaces
- **Sharing:** pick **Share…** in a note's menu to share just that note; it stays where it is, and the person who joins puts it in a folder of their own
- **Sharing:** adding a person shares a folder, list or note, and removing the last one ends the share, so there is no start or stop button (a member still has **Leave**)
- **Sharing:** a share you made or accepted is set up on your other devices by itself (a folder that already has notes waits for **Set up here**)
- **Sharing:** the invitation field lists the people you invited before, so one click fills in their address
- **Search:** a note opened from a result has the words you searched for painted until you click or type
- **Search:** a task found by a search is lit in its list, with the searched word painted in its title, until you click or type (its details stay shut)
- **Notes:** click the arrow at the left of a heading to fold the section under it in the reading view (it is kept on this device, and a search or Ctrl+F shows everything)
- **Notes:** pick **Color** in a note's menu to mark it with a coloured dot in the sidebar and by its title (it is part of the note, so it syncs and shows to the people of a shared folder)
- **Checklists:** drag an item by the grip at its left to move it within its list, with its sub-items, in the reading view
- **Checklists:** right-click an item and pick **Move done items to the bottom** to put its list in order, in the reading view and in the editor

### Changed
- **Sharing:** update every device of your account before you share a note: an older version cannot join one

## v2.1.1

### New
- **Crash log:** unexpected errors, freezes and runs that ended without closing are written to a file; **Settings, About, Show crash log** opens it, so you can send it with a bug report
- **Search:** `type:list` finds task lists, and a search that finds nothing says why when the `type:` is empty or misspelled

### Changed
- **Shared notes:** edits to different words of one paragraph both stay, and a change that arrives while you type is merged into your text. **Keep mine** / **Load theirs** only shows when you both changed the same words
- **Labels:** buttons and menu entries in Settings and for vaults no longer end in "…"

### Fixes
- **New note:** the "Start writing…" hint is no longer highlighted when you drag a selection across the empty note

## v2.1.0

### New
- **Assistants:** can retitle notes, move folders, edit and remove task steps, colour lists, search tasks, put notes, folders, tasks and lists first in their order, look at and add pictures, and see which folders and lists are shared (read only)
- **Assistants:** **Add to** buttons for VS Code, Cursor, Claude Code and Codex (which ChatGPT desktop shares), and a **Test connection** button
- **Assistants:** know which vaults sync, and say so when their connection is older than Graphene

### Changed
- **Sync:** a change made on another device shows up within a minute while you are using the app, and at once when you come back to a window you left open
- **Assistants:** need Node.js 20 or newer (the Claude app brings its own); the commands use the Node found on your PC

### Fixes
- **Assistants:** moving a note keeps its picture links right and drops its old rank, as in the app
- **Assistants:** a note or task file you or sync changed while an assistant worked on it is no longer written over; a big vault no longer makes an assistant wait to start; VS Code's setup uses the right file format

## v2.0.0

### New
- **Sync:** sign in with an email code, turn on **Sync this vault**, then **Add synced vault** on your phone or another computer (paid plan); changes from two devices merge
- **Sharing:** share a folder or to-do list by email and edit it together; a share lists what was deleted or changed, and its owner can stop it any time
- **Version history:** go back to an earlier version of a note from its **…** menu
- **Folders:** rename one on a device and it is renamed on the others
- **Devices:** see where you are signed in, and sign out the others
- **Account:** delete your account, or just a vault's synced copy; your notes stay on your devices
- **Save as zip:** keep a vault's notes, tasks and pictures in one .zip file
- **First launch:** a new install offers to sign in or make an account once

### Changed
- **Sync:** update every device that syncs a vault before syncing again; versions before 1.11 cannot share a vault with this one
- **Storage:** pictures no note uses are removed from the server 30 days after the note is gone

### Fixes
- **Phone:** a downloaded vault whose name is taken gets a number ("Notes 2")

## v1.11.0

### New
- **Folders:** renaming a folder on one device renames it on your other devices too, with the notes in it
- **Notes:** extra lines in a note's header, such as a tags list from another notes app, are kept when Graphene saves the note and when it syncs
- **Account:** Settings, Account lists the devices you are signed in on, and **Sign out other devices** ends their sign-in

### Changed
- **Sync:** update every device that syncs a vault before syncing again; this version and an older one cannot share a synced vault
- **Storage:** pictures no note uses any more are removed from the server 30 days after the note is gone, which frees space in your account

## v1.10.0

### New
- **Account:** Settings, Account, **Delete account…** removes your account and everything it has on the server, and the address can sign up again. A synced vault has **Delete synced copy…** for its copy on the server alone. Your notes stay in your vaults either way
- **Vaults:** **Save as zip…** keeps a vault's notes, tasks and pictures in a .zip, and on a phone **Delete** offers it first
- **History:** the **…** menu of a note in a synced vault has **Version history…**: look through the versions the server kept and **Restore this version** (the text it replaces stays in the list)
- **Account:** **Copy diagnostics** puts a few lines about syncing on this device on the clipboard, to paste into a message when something is missing; no notes, names or email address in it

### Fixes
- **Sync:** a change that reached the server just as its vault was deleted from another device is turned away with the usual "no access" message, not an unclear error
- **Trash:** Delete forever and Empty trash reach your other devices within seconds, not at the next focus
- **Sync:** after the network was off, the vault syncs again by itself when it comes back (on Android the app now also asks for the network-state permission, which has no prompt)

## v1.9.0

### New
- **Accounts and sync** (paid plan): sign in with an email code under Settings, Account, then turn on **Sync this vault**. Another device downloads it with **Add synced vault**; clashes merge by line, or keep both as a "(conflict copy)"

### Changed
- **Desktop:** rows have no "..." button any more, right-click opens the menu
- **Phone:** Edit opens the keyboard with the cursor in the note

## v1.8.0

### New
- **Android app**: your notes and tasks on your phone, kept inside the app (APK on the release page). No sync yet, so uninstalling deletes them
- **Tasks list** under My Day and Important, for tasks you add without picking a list. On a phone, the round **+** adds there
- **AI assistants** can create folders, move notes and manage task lists

### Changed
- **One folder-plus button** for new folders and new lists
- **Tidier Settings**, and the vault name no longer looks like a button
- On a phone, **Move to** uses your own folder order

### Fixes
- **Phone:** one back arrow in a task's details, no keyboard popping up on Tasks, a navigation bar in the app's colour
- **Phone:** menus stay on screen and buttons are easier to hit
- **Wide tables** scroll sideways, and a note's folder list fits a narrow window
- **Phone notes** are no longer copied to Google's backup

## v1.7.0

### New
- A task's details open in a side pane next to the list, and right-clicking a task gives a full menu: details, rename, due date, move to a list and more
- Dates are picked in Graphene's own calendar, which opens as wide as the button you pressed
- Drag the edge of a note's text to make it wider or narrower (double-click an edge to reset it)
- Code blocks show line numbers and wrap long lines; Alt+Z switches wrapping on and off
- Enter continues a bulleted or numbered list, and Tab and Shift+Tab move an item in and out
- Deleting a folder, a list or a group shows an Undo bar (or press Ctrl+Z), and Escape cancels a drag
- Right-click menus show keyboard shortcuts and have Move up, Move down and Move to, and the arrow keys walk through the sidebar
- Pick any font installed on your computer for notes and code
- If another program changes the note you are typing in, Graphene asks whether to keep yours or load theirs

### Changed
- Big vaults open much faster, and typing in large notes and dragging things stay smooth
- Settings has its sections down the left, and the AI assistant picker is a dropdown
- Things ease in and out, the text is a little bigger, scrollbars are thinner, and buttons and menus look the same everywhere
- Search is the first item in the Notes sidebar, and the window buttons sit in a notch in the top right corner instead of floating over the note

### Fixes
- A button's tip no longer stays on screen after you click it
- Saving is safer: a note can no longer be lost halfway, a failed save shows a Retry button, and closing, updating or switching vaults waits for saves to finish
- If a vault's folder is renamed, deleted or unplugged, Graphene says so instead of quietly creating it again empty
- Dialogs take the keyboard properly, and Del and F2 act on the right thing

## v1.6.0

### New
- Several vaults. Add as many as you like and switch between them from the vault name at the top of the sidebar. Rename, reorder and remove them in Settings; removing one only takes it off the list, its folder stays
- Settings, from the gear at the bottom of the sidebar or Ctrl+,. It has the theme, a note font, a code font and a text size for notes and code, plus your vaults and the AI assistant setup
- AI assistants can use all your vaults. Each vault has a "Share with AI assistants" switch, and the assistant picks a vault by name
- Tasks, a to-do app of its own next to your notes. Switch with Notes | Tasks at the top of the sidebar (Ctrl+Shift+T). Lists with colours and groups, My Day and Important, due dates, steps and a note on each task, and a Completed section. Drag tasks and lists to reorder them, and tasks onto a list to move them
- Ctrl+K finds tasks as well as notes, marked with a Task tag. `type:task` shows only tasks
- AI assistants can use your tasks: look at them, add them, change them and tick them off, but never delete or rename them

### Changed
- The to-do note type is gone. A note that starts with a task is an ordinary note now, and its checkboxes still work in the reading view. Ctrl+Alt+N is gone, the filter is All / Notes / Code, and `type:todo` in search finds nothing (use `type:task` for tasks)
- The assistant tool `list_tasks` now lists the tasks of the Tasks tab instead of the checkboxes in notes, and `set_task_done` is replaced by `complete_task`. To change a checkbox in a note, an assistant uses `edit_note`
- The theme button and the plug button are now in Settings
- The version number and "Check for updates" moved to Settings, in a new About tab. The sidebar header shows the Update pill only when an update is waiting
- Trash is now a small button with its count at the bottom of the sidebar. While you drag a note, it grows into a wide "Drop to move to Trash" target
- The list heading in the sidebar now counts what the filter shows ("12 notes", "3 code notes") instead of saying "Folders"

### Fixes
- A vault on another drive no longer stops working after Graphene restarts
- A vault whose folder is missing, such as a drive that is not connected, says so instead of showing an empty list

## v1.5.0

### New
- Connect an AI assistant such as Claude to your notes. The plug button at the bottom of the sidebar has a one-click setup for the Claude app and copy-and-paste steps for Claude Code, Cursor, ChatGPT, VS Code and Gemini. Assistants can search, read, add to and edit your notes, but never delete, rename or move one
- The Claude app does not update its Graphene add-on by itself, so after you update Graphene, the same dialog reminds you to add it again

## v1.4.0

### New
- Ctrl+Enter in the editor saves the note and goes back to the reading view
- A button in the top-left corner hides and shows the sidebar, and Graphene remembers your choice. In a window narrower than 800px the sidebar starts hidden and opens over the note; it closes when you pick a note, press Esc or click outside it
- Moving a note to Trash takes one click and shows an Undo button for a few seconds. The "…" menu in the title bar has Duplicate, Reveal in Explorer and Move to trash
- Every button shows Graphene's own tooltip with its shortcut, instead of the Windows one
- Under each note: when it was last edited and its word count, or its line count for code

### Changed
- The window can be as narrow as 575px (it was 800px)
- The title bar lines up with the note: the title starts where the text does, the folder picker sits at the left on wide windows and next to Copy on narrow ones, and Edit/Done always stays in the same place
- The progress chip ("3/5 done") is now the button that hides finished tasks, and finished tasks are struck through
- The theme button moved to the top of the sidebar, the All/Notes/To-dos/Code filter sits above the folders, and deleting a folder asks right under that folder
- The Trash list lines up with the note column
- Keyboard focus is easier to see
- Button and menu labels use sentence case, and "No folder" is called that everywhere
- Dates count calendar days, so a note edited late last night no longer says "today" the next morning

### Fixes
- The word count no longer counts Markdown symbols, task boxes or code fences as words
- The formatting toolbar, Ctrl+B and Ctrl+I do nothing inside a code block instead of adding Markdown to the code

### Other
- Starting a development build while the installed Graphene is open no longer just brings the installed window forward

## v1.3.0

### New
- Task lists: tick a task in the reading view and it is saved. A toolbar button writes the list, and Enter on a task starts the next one
- To-do notes: a note that starts with a task gets its own icon and sidebar filter, a done count, and a button to hide finished tasks. Start one with Ctrl+Alt+N, reorder tasks by dragging, and add a due date by writing due:2026-12-01
- Ctrl+F finds text in the open note, in the reading view and in the editor
- Search shows where the words were found, matches titles by letters in order, and understands in:folder, type:todo, "exact phrase" and -word
- A light theme. The button next to Trash switches between System (follows Windows), Light and Dark
- Images: paste a picture into the editor, or drop image files onto it. They are saved in an attachments folder in your vault and show in the reading view
- Emptying the trash also deletes pasted images that no note uses any more
- Notes changed outside Graphene (another editor, Dropbox, git) show up when you switch back to the window
- A word count under every note
- Graphene remembers its window size and position, and opening it a second time brings the first window forward
- Put notes and folders in the order you want by dragging them in the sidebar. The order button now offers Manual, Name and Recent, and dragging in Name or Recent switches to Manual

### Changed
- Ctrl+F no longer opens the search palette while a note is open; Ctrl+K still does
- Switching back to the window no longer re-reads the trash, and large vaults refresh faster. Changes made to the trash outside Graphene show after a restart

### Fixes
- Notes saved with Windows line endings (CRLF) by another editor no longer vanish from the app
- Reordering the tasks of a to-do works anywhere over the note, not only over a task's text, and shows the dragged task and where it lands
- The sidebar's drop zone has rounded corners like the rest of the sidebar

### Other
- Snippet files from version 0.1.0 are no longer converted to notes when a vault opens. They stay where they are
- Internal cleanup: the code is grouped into folders, repeated code was merged, and unit tests were added (`npm test`)
- Removed unused code, styles and settings left over from earlier versions

## v1.2.0

### Changed
- The formatting buttons are now clear icons, with a tooltip that shows the shortcut and the markdown each one writes
- Buttons light up for the format at your cursor (bold, lists, headings and so on)

### Fixes
- Pressing Bold with the cursor inside bold text now removes it instead of adding empty markers

## v1.1.0

### New
- Undo and redo (Ctrl+Z, Ctrl+Shift+Z) keep working after you use the formatting buttons
- Right-click works everywhere in the app, including the editor
- Copy a whole note with one click
- Drag a note onto Trash to delete it

### Changed
- The formatting buttons now work on highlighted text: code block wraps it, pressing bold again removes it, numbered lists count up
- The copy button on code blocks is now an icon

### Fixes
- Deleting the note you are editing no longer stops the next new note from saving
- A dialog no longer closes when you right-click outside it

## v1.0.0

### New
- Notes and code snippets are now one thing: a note. Start one with a code block and it counts as code
- Right-click anything in the sidebar to rename, duplicate, move, reveal in Explorer or delete it
- Press Ctrl+K to search from anywhere
- A trash, so deleted notes can be brought back
- Code is colored and has a copy button and a language picker (Ctrl+L)
- Graphene tells you when an update is out and shows what changed since your version

### Changed
- The title, folder, date and buttons now share one bar, leaving more room for your notes
- New hexagon app icon
- Notes save themselves a moment after you stop typing

### Other
- Snippets from version 0.1.0 turn into notes the first time you open this version. The originals go to the trash folder

## v0.1.0 — Initial release

Graphene is a minimal desktop app for writing markdown notes and storing reusable code snippets. Everything lives in a vault folder on your machine — no cloud, no accounts, no telemetry.

### Notes
- Write in plain text with a live markdown preview toggle
- Markdown formatting toolbar (bold, italic, inline code, links, headings, and more)

### Snippets
- Store code with language labels: JS, TS, CSS, SCSS, HTML, Shell
- One-click copy to clipboard with a running copy counter

### Organization
- Hierarchical folders (nested as deep as you need)
- Drag-and-drop items between folders
- Text search across all notes and snippets
- Filter by type (all / notes / snippets)

### File import
- Drop `.md`, `.js`, `.ts`, `.css`, `.scss`, `.html`, or `.sh` files directly onto the window to import them into your vault

### Keyboard shortcuts
- `Ctrl+N` — new item
- `Ctrl+E` — edit selected item
- `Ctrl+S` — auto-save (keeps the editor open)
- `Escape` — cancel
- `Del` — delete item or folder (with confirmation)

### Storage
Notes are saved as `.md` files with YAML frontmatter. Snippets are saved with their native extension (`.js`, `.css`, etc.). Folders are real OS directories. The vault lives wherever you point it.

---

**Platform:** Windows (acrylic window effect)
