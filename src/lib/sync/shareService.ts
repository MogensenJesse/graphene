// The shares of a vault: make one of a folder or a task list, accept an invitation, set up a share another device made, let go of one, leave
// or stop it, and read what the server keeps of it (its trash and its activity). The run that syncs the shares is in service.ts.
import { dirOf, fileName, nameKey } from "../paths";
import { changeIndex, changeTasks, readIndex } from "../tasks/taskFiles";
import { addList, DEFAULT_LIST_ID } from "../tasks/taskStore";
import { api, getSession, syncToken } from "./account";
import { ownersOf } from "./folderIds";
import { mailInvitation } from "./inviteMail";
import {
  type ActivityEntry,
  ApiError,
  type DeletedDoc,
  type Invitation,
  type ScopeInfo,
} from "./neonApi";
import { appHttp, SessionExpired } from "./neonAuth";
import {
  checkMount,
  checkNoteMount,
  isFolderMount,
  type Mount,
  mountOf,
  moveMounts,
  noteFolder,
  within,
} from "./partition";
import { META_ID, metaJson, parseMeta } from "./payload";
import { fresh, syncVaultNow } from "./service";
import {
  isNoteShare,
  loadShares,
  mountOfShare,
  type ShareRecord,
  saveShare,
  shareKind,
  turnDown,
  turnedDown,
  turnUp,
  updateShare,
} from "./shares";
import { ShareError } from "./syncMessages";
import { setShareStatus, sharesChanged } from "./syncStatus";
import { shareDiskTauri, vaultIoTauri } from "./vaultIoTauri";
import { loadSyncState, safeFolder } from "./vaultStore";

/** A share of a vault as the screens need it. `at` is the folder's path in the vault (a folder share), the list's id (a list share) or the note's id. */
export interface ShareInfo {
  scope: string;
  kind: "folder" | "list" | "note";
  at: string;
  name: string;
  role: "owner" | "editor";
  from?: string;
}

const infoOf = (r: ShareRecord): ShareInfo => ({
  scope: r.scope,
  kind: shareKind(r),
  at: r.root ?? r.list ?? r.note ?? "",
  name: r.name,
  role: r.role,
  ...(r.from ? { from: r.from } : {}),
});

/** The shares this vault has on this device. */
export async function listShares(vault: string): Promise<ShareInfo[]> {
  try {
    return (await loadShares(shareDiskTauri(vault))).map(infoOf);
  } catch {
    return [];
  }
}

/** The shares of this account on the server (the vault's own are not in it): what a new device can set up. */
export async function remoteShares(): Promise<ScopeInfo[]> {
  return (await api().listScopes()).filter((s) => s.kind === "share");
}

const requireUser = (): string => {
  const user = getSession()?.userId;
  if (!user) throw new SessionExpired();
  return user;
};

/** The ids of the folders of the vault, and the mounts it has. */
async function layout(vault: string) {
  const [scan, shares] = await Promise.all([
    vaultIoTauri(vault).scan(),
    loadShares(shareDiskTauri(vault)),
  ]);
  const own = new Set(shares.filter(isNoteShare).map((r) => r.note));
  return {
    folders: scan.folders.map((f) => f.id),
    notes: scan.notes,
    /** The folders the shared notes are in (null: the top of the vault). */
    noteFolders: scan.notes.filter((n) => own.has(n.id)).map(noteFolder),
    shares,
    mounts: shares.map(mountOfShare),
  };
}

/** Where a share can go in this vault: the folders that are not in a share, and the lists that are not shared (and not the default one). */
export async function placesFor(
  vault: string,
): Promise<{ folders: string[]; lists: { id: string; name: string }[] }> {
  const { folders, mounts, shares } = await layout(vault);
  const lists = (await readIndex(vaultIoTauri(vault).tasks, vault)).lists;
  return {
    folders: folders.filter((f) => !mountOf(f, mounts)).sort(),
    lists: lists.filter(
      (l) => l.id !== DEFAULT_LIST_ID && !shares.some((s) => s.list === l.id),
    ),
  };
}

/** Whether a folder can be made at `path` for a share that is accepted: the place is free and not in another share. */
function checkNewFolder(
  path: string,
  folders: string[],
  mounts: readonly Mount[],
): string | null {
  if (safeFolder(path) !== path)
    return "That is not a name this app can use for a folder.";
  if (folders.some((f) => nameKey(f) === nameKey(path)))
    return "A folder with that name is there already.";
  const parent = dirOf(path);
  if (parent !== null && !folders.includes(parent))
    return "The folder it goes into is not in the vault.";
  if (mountOf(parent, mounts)) return "That place is in a share already.";
  return null;
}

/**
 * Shares a folder of the vault: a share is made on the server (a free account is refused there) and the folder's notes go into it with
 * the next sync, out of the person's own scope. Everything below the folder is part of the share. Gives the share's id.
 */
export async function shareFolder(
  vault: string,
  folder: string,
  name: string,
): Promise<string> {
  const user = requireUser();
  const { folders, mounts, noteFolders } = await layout(vault);
  const why = checkMount(folder, mounts, folders, noteFolders);
  if (why) throw new ShareError(why);
  return makeShare(vault, name, user, { root: folder });
}

/**
 * Shares one note: a share is made on the server with a sign that says it is a note's (a doc of its own kind, so the person who joins can
 * tell it from a folder), and the note goes into it with the next sync, out of the person's own scope. It stays where it is on the disk.
 * Gives the share's id.
 */
async function shareNote(
  vault: string,
  note: string,
  name: string,
): Promise<string> {
  const user = requireUser();
  const { notes, mounts } = await layout(vault);
  const here = notes.find((n) => n.id === note && !n.trashed);
  if (!here) throw new ShareError("That note is not in the vault.");
  const folder = noteFolder(here);
  const why = checkNoteMount(note, folder, mounts);
  if (why) throw new ShareError(why);
  // The folder's id in the person's own list tells their other devices where it was (a device that has no such list says nothing)
  const state = await loadSyncState(vaultIoTauri(vault)).catch(() => null);
  const fid =
    folder !== null && state?.folders
      ? ownersOf(state.folders).get(folder)
      : undefined;
  return makeShare(vault, name, user, { note }, async (scope) => {
    const sent = await api()
      .remote(scope)
      .push([
        {
          id: META_ID,
          kind: "meta",
          base_rev: 0,
          payload: metaJson({
            type: "note",
            note,
            ...(fid ? { folder: fid } : {}),
            ...(state ? { vault: state.scope } : {}),
          }),
          deleted: false,
        },
      ]);
    if (sent.accepted.length !== 1)
      throw new ShareError("The share could not be marked as a note's.");
  });
}

/**
 * Shares a folder or a task list with a person: the first person makes the share (named like the folder or list) and every call
 * invites. A share made here whose invitation is refused (a bad address, the server's limits) is ended again, so asking to share with
 * nobody leaves nothing behind. A mail that cannot be sent is no failure: `mailed` is false and the screen says to tell them.
 */
export async function shareWith(
  vault: string,
  target: { kind: "folder" | "list" | "note"; id: string; name: string },
  email: string,
): Promise<{ scope: string; id: string; mailed: boolean }> {
  const have = (await listShares(vault)).find(
    (s) => s.kind === target.kind && s.at === target.id,
  );
  const name = target.name.trim() || target.id;
  const scope =
    have?.scope ??
    (target.kind === "folder"
      ? await shareFolder(vault, target.id, name)
      : target.kind === "note"
        ? await shareNote(vault, target.id, name)
        : await shareList(vault, target.id, name));
  try {
    return { scope, ...(await inviteByEmail(scope, email)) };
  } catch (err) {
    if (!have) await stopSharing(vault, scope).catch(() => {});
    throw err;
  }
}

/**
 * Ends a share of this account's that nobody but its owner is in or invited to (the last person was removed, left, or said no): a
 * share of nobody is not one. The folder or list stays as it is. Gives whether it ended one.
 */
export async function endShareIfEmpty(
  vault: string,
  scope: string,
): Promise<boolean> {
  const mine = (await listShares(vault)).find((s) => s.scope === scope);
  if (mine?.role !== "owner") return false;
  const { members, invites } = await api().listMembers(scope);
  if (members.some((m) => m.role !== "owner") || invites.length > 0)
    return false;
  await stopSharing(vault, scope);
  return true;
}

/** Shares a task list (not the one every vault has). */
export async function shareList(
  vault: string,
  list: string,
  name: string,
): Promise<string> {
  const user = requireUser();
  if (list === DEFAULT_LIST_ID)
    throw new ShareError(
      'The list called "Tasks" cannot be shared. Make a list of its own and share that.',
    );
  const io = vaultIoTauri(vault);
  const { shares } = await layout(vault);
  if (!(await readIndex(io.tasks, vault)).lists.some((l) => l.id === list))
    throw new ShareError("That list is not in the vault.");
  if (shares.some((s) => s.list === list))
    throw new ShareError("That list is shared already.");
  const scope = await makeShare(vault, name, user, { list }, async () => {
    // The list's file is there, empty or not, so the share has its list from the start: that is how the person who joins can tell a
    // list from a folder
    await changeTasks(io.tasks, vault, list, (t) => [...t]);
  });
  return scope;
}

async function makeShare(
  vault: string,
  name: string,
  user: string,
  at: { root: string } | { list: string } | { note: string },
  prepare?: (scope: string) => Promise<void>,
): Promise<string> {
  const disk = shareDiskTauri(vault);
  const scope = await api().createShare(name);
  try {
    await prepare?.(scope);
    await saveShare(disk, {
      v: 1,
      scope,
      ...at,
      name,
      role: "owner",
      user,
      state: fresh(scope),
    });
  } catch (err) {
    // Not written down here: the share would be on the server with nobody to use it
    await api()
      .stopSharing(scope)
      .catch(() => {});
    throw err;
  }
  sharesChanged();
  void syncVaultNow(vault);
  return scope;
}

/** What a share is of, from what it holds: a task list (its list's doc), a note (its sign), or else a folder (an empty share is one). */
export type ShareContent =
  | { kind: "folder" }
  | { kind: "list"; list: string }
  | { kind: "note"; note: string; folder?: string; vault?: string };

export async function shareContent(scope: string): Promise<ShareContent> {
  const { docs } = await api().remote(scope).pull(0);
  const live = docs.filter((d) => !d.deleted);
  const list = live.find((d) => d.kind === "tasklist");
  if (list) return { kind: "list", list: list.id };
  const meta = live.find((d) => d.kind === "meta");
  const sign = meta ? parseMeta(meta.payload) : null;
  return sign
    ? {
        kind: "note",
        note: sign.note,
        ...(sign.folder ? { folder: sign.folder } : {}),
        ...(sign.vault ? { vault: sign.vault } : {}),
      }
    : { kind: "folder" };
}

/**
 * Accepts an invitation and puts the share into the vault as `folder` (a new folder, which the person named and placed). A share that is
 * a task list becomes a list of the vault named like the last part of `folder` instead, and one that is a note puts that note into `folder`. Everything is checked before the server is asked,
 * so a name that is not allowed does not leave a share accepted and not set up.
 */
export async function acceptInvitation(
  vault: string,
  invite: Invitation,
  folder: string,
): Promise<void> {
  const user = requireUser();
  const { folders, mounts } = await layout(vault);
  const why = checkNewFolder(folder, folders, mounts);
  if (why) throw new ShareError(why);
  const scope = await api().acceptInvite(invite.id);
  await mount(vault, await shareContent(scope), {
    scope,
    name: invite.share,
    role: "editor",
    from: invite.from,
    user,
    at: { folder, listName: fileName(folder) },
  });
}

/**
 * Sets up a share of the account that this device does not have yet (an invitation accepted on another device, or the owner's own
 * share): `folder` is the folder of the vault it goes into, which is the empty one the other device's folder list brought. A list share
 * goes into `list`, the vault's list with the id of the shared one (another one would send its tasks to everyone). A note share is `note`: the note is found by its id if it is on this device, and else goes
 * into `into` (a folder of the vault, null for the top). `name` is a new place, as for an invitation: a new folder at the top of the vault
 * that is called so, or for a list a list of the vault with that name.
 */
export async function setUpShare(
  vault: string,
  share: ScopeInfo,
  at:
    | { name: string }
    | { folder: string }
    | { list: string }
    | { note: string; into: string | null },
): Promise<void> {
  const user = requireUser();
  const { folders, mounts, shares, notes, noteFolders } = await layout(vault);
  if (shares.some((s) => s.scope === share.id)) return;
  await turnUp(shareDiskTauri(vault), share.id); // the person asks for it here: it is not turned down any more
  if ("name" in at) {
    const what = await shareContent(share.id);
    const why =
      what.kind === "list" ? null : checkNewFolder(at.name, folders, mounts);
    if (why) throw new ShareError(why);
    return mount(vault, what, {
      scope: share.id,
      name: share.name,
      role: share.role,
      user,
      at: { folder: at.name, listName: at.name },
    });
  }
  if ("folder" in at) {
    const why = checkMount(at.folder, mounts, folders, noteFolders);
    if (why) throw new ShareError(why);
  } else if ("note" in at) {
    if (at.into !== null && !folders.includes(at.into))
      throw new ShareError("That folder is not in the vault.");
    const here = notes.find((n) => n.id === at.note);
    const why = checkNoteMount(
      at.note,
      here ? noteFolder(here) : at.into,
      mounts,
    );
    if (why) throw new ShareError(why);
  } else if (
    !(await readIndex(vaultIoTauri(vault).tasks, vault)).lists.some(
      (l) => l.id === at.list,
    ) ||
    at.list === DEFAULT_LIST_ID ||
    shares.some((s) => s.list === at.list)
  )
    throw new ShareError("That list cannot be the shared one.");
  else {
    const what = await shareContentKept(vault, share.id);
    if (what.kind !== "list" || what.list !== at.list)
      throw new ShareError("That is not the shared list.");
  }
  await saveShare(shareDiskTauri(vault), {
    v: 1,
    scope: share.id,
    ...("folder" in at
      ? { root: at.folder }
      : "note" in at
        ? { note: at.note, ...(at.into ? { place: at.into } : {}) }
        : { list: at.list }),
    name: share.name,
    role: share.role,
    user,
    state: fresh(share.id),
  });
  sharesChanged();
  void syncVaultNow(vault);
}

// What shareContent found for a share, kept for ten minutes: a share that is not this vault's (it is set up in another vault of the
// account) would otherwise be asked about again after every sync
const CONTENT_KEPT_MS = 10 * 60_000;
const contentKept = new Map<string, { at: number; what: ShareContent }>();
const settingUp = new Set<string>();

/** Forgets what the automatic set-up learned (the tests make a new cloud with the same ids). */
export function resetAutoShares() {
  contentKept.clear();
  settingUp.clear();
}

async function shareContentKept(
  vault: string,
  scope: string,
): Promise<ShareContent> {
  const key = `${vault}|${scope}`;
  const kept = contentKept.get(key);
  if (kept && Date.now() - kept.at < CONTENT_KEPT_MS) return kept.what;
  const what = await shareContent(scope);
  contentKept.set(key, { at: Date.now(), what });
  return what;
}

/**
 * Sets up on this device the shares of the account that it has not got, so a share made or accepted on one device is on all of them
 * without a click: a folder share where the folder list says its folder is (`FolderEntry.share`), when that folder is on the disk, is
 * not in a share and has no notes (they would be added to the share); a task list share where the list is in the vault already; a note
 * share where the note is in this vault, or else in the folder the list says it went into (or the one the owner had it in), when this is the
 * vault it belongs to: the account may have others, and a shared note in each of them would be one note too many. What
 * the person turned down here (`keepAsCopy`) is left alone, and so is anything else, for "Set up here" in the Account panel. Never
 * fails: a share that cannot be placed is not set up. Gives how many were.
 */
export async function autoSetUpShares(vault: string): Promise<number> {
  if (!getSession()?.userId || settingUp.has(vault)) return 0;
  settingUp.add(vault);
  let done = 0;
  try {
    const state = await loadSyncState(vaultIoTauri(vault));
    if (!state) return 0;
    const disk = shareDiskTauri(vault);
    const have = new Set((await loadShares(disk)).map((r) => r.scope));
    const off = await turnedDown(disk);
    const scopes = await api().listScopes();
    const onlyVault = scopes.filter((s) => s.kind === "vault").length === 1;
    const wanted = scopes.filter(
      (s) => s.kind === "share" && !have.has(s.id) && !off.has(s.id),
    );
    // Where the folder list says each share's folder is on this device
    const folderOf = new Map<string, string>();
    for (const [fid, scope] of Object.entries(state.links ?? {})) {
      const path = state.folders?.[fid];
      if (path !== undefined) folderOf.set(scope, path);
    }
    const { folders, notes } = await layout(vault);
    for (const share of wanted) {
      try {
        const what = await shareContentKept(vault, share.id);
        const folder = folderOf.get(share.id);
        if (what.kind === "list")
          await setUpShare(vault, share, { list: what.list });
        else if (what.kind === "note") {
          const belongs =
            onlyVault ||
            folder !== undefined ||
            what.vault === state.scope ||
            notes.some((n) => n.id === what.note);
          if (!belongs) continue;
          const hint =
            what.folder === undefined
              ? undefined
              : state.folders?.[what.folder];
          const into = [folder, hint].find(
            (f) => f !== undefined && folders.includes(f),
          );
          await setUpShare(vault, share, {
            note: what.note,
            into: into ?? null,
          });
        } else {
          if (folder === undefined || (await notesIn(vault, folder)) > 0)
            continue;
          await setUpShare(vault, share, { folder });
        }
        done++;
      } catch {
        // not placeable here (the folder is not on the disk, is in another share, the list is not here yet): left to "Set up here"
      }
    }
  } catch {
    // offline, signed out, a free account: nothing to set up now
  } finally {
    settingUp.delete(vault);
  }
  return done;
}

/** How many notes (live or in the trash) are in a folder of the vault: setting a share up in a folder that has some adds them to it. */
export async function notesIn(vault: string, folder: string): Promise<number> {
  const s = await vaultIoTauri(vault).scan();
  return s.notes.filter((n) =>
    within(folder, n.trashed ? n.folderId : dirOf(n.path)),
  ).length;
}

async function mount(
  vault: string,
  what: ShareContent,
  s: {
    scope: string;
    name: string;
    role: "owner" | "editor";
    from?: string;
    user: string;
    at: { folder: string; listName: string };
  },
): Promise<void> {
  const io = vaultIoTauri(vault);
  let at: { root: string } | { list: string } | { note: string; place: string };
  if (what.kind === "list") {
    const list = what.list;
    await changeIndex(io.tasks, vault, (index) =>
      index.lists.some((l) => l.id === list)
        ? index
        : addList(index, { id: list, name: s.at.listName }),
    );
    at = { list };
  } else if (what.kind === "note") {
    await shareDiskTauri(vault).makeFolder(s.at.folder);
    at = { note: what.note, place: s.at.folder };
  } else {
    await shareDiskTauri(vault).makeFolder(s.at.folder);
    at = { root: s.at.folder };
  }
  await saveShare(shareDiskTauri(vault), {
    v: 1,
    scope: s.scope,
    ...at,
    name: s.name,
    role: s.role,
    ...(s.from ? { from: s.from } : {}),
    user: s.user,
    state: fresh(s.scope),
  });
  sharesChanged();
  void syncVaultNow(vault);
}

/**
 * Lets go of a share on this device only: the folder (or the list) stays as it is, as the person's own, and the next sync puts its notes
 * into their own scope. Nothing is told to the server and the share goes on for the others.
 */
export async function detachShare(vault: string, scope: string) {
  await shareDiskTauri(vault).remove(scope);
  setShareStatus(scope, null);
  sharesChanged();
  void syncVaultNow(vault);
}

/**
 * Lets go of a share on this device only and keeps it so: the account's other devices go on with it, and this one does not set it up
 * again by itself (the person can, with "Set up here").
 */
export async function keepAsCopy(vault: string, scope: string) {
  await turnDown(shareDiskTauri(vault), scope);
  await detachShare(vault, scope);
}

/** A member leaves a share: the server first, then the device. A share the server no longer has them in is let go of all the same. */
export async function leaveShare(vault: string, scope: string) {
  try {
    await api().leaveShare(scope);
  } catch (err) {
    if (!(err instanceof ApiError && err.notInShare)) throw err;
  }
  await detachShare(vault, scope);
}

/** The owner ends a share for everyone; each keeps what is on their own device (and this one keeps the folder). */
export async function stopSharing(vault: string, scope: string) {
  try {
    await api().stopSharing(scope);
  } catch (err) {
    if (!(err instanceof ApiError && err.notInShare)) throw err;
  }
  await detachShare(vault, scope);
}

/**
 * Invites an address to a share and asks the website to mail it. The invitation is made either way: `mailed` false means the person is not
 * told yet, and the screen says to tell them to sign in with that address.
 */
async function inviteByEmail(
  scope: string,
  email: string,
): Promise<{ id: string; mailed: boolean }> {
  const id = await api().invite(scope, email.trim());
  return { id, mailed: await mailInvitation(appHttp, syncToken, id) };
}

/** What was deleted in a share and can be had back, newest first. */
export const shareTrash = (scope: string): Promise<DeletedDoc[]> =>
  api().listDeleted(scope);

/** The newest changes in a share, newest first. */
export const shareActivity = (scope: string): Promise<ActivityEntry[]> =>
  api().activity(scope);

/**
 * Puts a deleted note or list back into its share: its last text is pushed as a new revision on top of the deletion, and every device
 * gets it with its next sync (the next one here too: a restore changes nothing in the vault by itself).
 */
export async function restoreDeleted(scope: string, doc: DeletedDoc) {
  const remote = api().remote(scope);
  const payload = await remote.getRev(doc.id, doc.from_rev);
  if (payload === null || payload === "")
    throw new ShareError("The server no longer has the text of that one.");
  const { conflicts } = await remote.push([
    { id: doc.id, kind: doc.kind, base_rev: doc.rev, payload, deleted: false },
  ]);
  if (conflicts.length > 0)
    throw new ShareError(
      "Someone changed it just now. Look at the list again and try again.",
    );
}

/** The owner empties one item of a share's trash for good. */
export const purgeDeleted = (scope: string, id: string) =>
  api().purgeDeleted(scope, id);

/**
 * The app renamed or moved the folder `from` to `to`: a share's folder follows it. (A rename by another program cannot be told; the
 * share's next sync stops with "the shared folder is not in the vault" instead of sending that every note was deleted.)
 */
export async function folderMoved(vault: string, from: string, to: string) {
  const disk = shareDiskTauri(vault);
  const shares = await loadShares(disk);
  const next = moveMounts(shares.map(mountOfShare), from, to);
  let any = false;
  for (const [i, rec] of shares.entries()) {
    const m = next[i];
    if (isFolderMount(m) && m.root !== rec.root) {
      await updateShare(disk, rec.scope, (r) => ({ ...r, root: m.root }));
      any = true;
    }
  }
  if (any) sharesChanged();
}
