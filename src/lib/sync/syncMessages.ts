import { VaultMissingError } from "../vault/vaultRoot";
import { SyncIncomplete } from "./engine";
import { ApiError } from "./neonApi";
import { AuthError, Unreachable } from "./neonAuth";
import { MountMissing } from "./partition";
import { type ShareRecord, shareKind } from "./shares";
import type { SyncProgress } from "./types";
import { NoteUnreadable, VaultLooksWiped } from "./vaultStore";

/** What a finished sync says when it left pictures out (see MAX_IMAGE in engine.ts). */
export const tooBigImages = (n: number) =>
  n === 1
    ? "One picture is over 6 MB and is not synced; the notes that use it are."
    : `${n} pictures are over 6 MB and are not synced; the notes that use them are.`;

/** What a long sync says while it runs (see `SyncProgress`). */
export const progressText = ({ phase, done, total }: SyncProgress) =>
  phase === "sending"
    ? `Sending ${done.toLocaleString()} of ${total.toLocaleString()}…`
    : `Receiving ${Math.min(99, Math.round((done / Math.max(total, 1)) * 100))}%…`;

/** What a sync says when a note had the same words changed on two devices: both versions were kept (see `merge.ts`). */
export const conflictCopies = (n: number) =>
  n === 1
    ? 'A note had the same words changed on two devices. Both versions are kept: look for the one ending in "(conflict copy)".'
    : `${n} notes had the same words changed on two devices. Both versions are kept: look for the ones ending in "(conflict copy)".`;

/** A share that cannot be made or set up as asked, with the reason in plain words. */
export class ShareError extends Error {}

/** The sentence for a failure; what the person can do is in it. */
export function explain(err: unknown): string {
  if (err instanceof ApiError) {
    if (err.needsPaidTier)
      return "Sync is a paid feature, and this account is on the free plan.";
    if (err.overQuota)
      return "Your synced notes are over the storage limit, so nothing new was sent. Nothing is lost here: delete what you no longer need and it syncs again.";
    if (err.tooBusy)
      return "A lot of changes were sent in a short time, so syncing is paused for a minute. It goes on by itself.";
    if (err.notInShare) return "You are not in this share any more.";
    if (err.shareClosed)
      return "The owner's plan ended, so this share is closed.";
    if (err.status === 403)
      return "This vault is no longer on the account that is signed in: its synced copy was deleted, or it is from another account. Your notes stay here.";
    return `The sync service refused: ${err.message}`;
  }
  if (
    err instanceof AuthError ||
    err instanceof VaultLooksWiped ||
    err instanceof NoteUnreadable ||
    err instanceof MountMissing ||
    err instanceof ShareError
  )
    return err.message;
  if (err instanceof SyncIncomplete) return `${err.message}.`;
  if (err instanceof VaultMissingError)
    return "The vault's folder is not there, so nothing was synced.";
  if (err instanceof Unreachable)
    return "Could not reach the sync service. Your notes stay as they are here and sync when it is back.";
  console.error("[sync]", err);
  return "Something went wrong on this device (a file may be in use or protected), so not everything was synced. The next sync tries again.";
}

const WHAT = { folder: "folder", list: "task list", note: "note" } as const;

/** The sentence for a failure of one share's run: it says which share, and some refusals mean something else for a member. */
export function explainShare(rec: ShareRecord, err: unknown): string {
  const what = WHAT[shareKind(rec)];
  let text: string;
  if (err instanceof ApiError && err.status === 403)
    text = `You are not in this share any more, or it was ended. Open Sharing… and choose to keep the ${what} as your own copy.`;
  else if (err instanceof ApiError && err.overQuota && rec.role !== "owner")
    text = `${rec.from ?? "The owner"} is over the storage limit, so nothing new was sent to this share. Nothing is lost here.`;
  else text = explain(err);
  return `"${rec.name}": ${text}`;
}

/** What the diagnostics get for a failure: the kind and the server's code, never its message (that can hold a path). */
export function failureCode(err: unknown): string {
  if (err instanceof ApiError)
    return `the server refused (HTTP ${err.status}${err.code ? `, ${err.code}` : ""})`;
  if (err instanceof AuthError) return "sign-in problem";
  if (err instanceof Unreachable) return "not reached";
  if (err instanceof VaultLooksWiped) return "the vault looks wiped";
  if (err instanceof NoteUnreadable) return "a note cannot be read";
  if (err instanceof MountMissing) return "a shared folder is missing";
  if (err instanceof SyncIncomplete)
    return "incomplete (a read or a write failed)";
  if (err instanceof VaultMissingError) return "the vault folder is missing";
  return `unexpected (${err instanceof Error ? err.name : typeof err})`;
}

/** What the person is told when the device lets go of a share (PT410: removed, left or ended; PT411: the owner's plan ended). */
export function letGoNotice(rec: ShareRecord, closed: boolean): string {
  const what = WHAT[shareKind(rec)];
  return closed
    ? `${rec.from ?? "The owner"}'s plan ended. "${rec.name}" is now your own copy and is no longer shared.`
    : `You are not in "${rec.name}" any more. The ${what} is now your own copy and is no longer shared.`;
}

/** The sentence for a failed sign-in or account call. */
export const accountProblem = (err: unknown): string =>
  err instanceof AuthError
    ? err.message
    : err instanceof ApiError
      ? explain(err)
      : "Could not reach the sync service. Check your connection and try again.";
