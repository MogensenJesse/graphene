// The people a share's owner has invited before, offered under the invitation field of the share dialog. They come from two
// places: the members and open invitations of the shares the person owns (the server gives the addresses only to an owner),
// and a short list kept on this device of the addresses invited here, so someone who was removed later is still there.
import { readPref, writePref } from "../prefs";
import type { Members } from "./neonApi";

const KEY = "graphene.shareRecipients";
const REMEMBERED = 20;
export const SHOWN = 6;

/** The addresses invited from this device, newest first. */
export function rememberedRecipients(): string[] {
  try {
    const saved: unknown = JSON.parse(readPref(KEY) ?? "[]");
    return Array.isArray(saved)
      ? saved.filter((a): a is string => typeof a === "string")
      : [];
  } catch {
    return []; // corrupt: start over
  }
}

/** Notes an address that was just invited, first in the list. */
export function rememberRecipient(email: string): void {
  const address = email.trim();
  if (!address) return;
  const rest = rememberedRecipients().filter(
    (a) => a.toLowerCase() !== address.toLowerCase(),
  );
  writePref(KEY, JSON.stringify([address, ...rest].slice(0, REMEMBERED)));
}

/**
 * The addresses to offer for a share: the remembered ones first, then the members and open invitations of `lists` (the
 * person's own shares), each address once whatever its case, none of `exclude` (the people in this share already, and the
 * invited), at most SHOWN.
 */
export function pastRecipients(
  lists: readonly Members[],
  remembered: readonly string[],
  exclude: readonly string[],
): string[] {
  const seen = new Set(exclude.map((a) => a.trim().toLowerCase()));
  const out: string[] = [];
  const add = (address: string | null) => {
    const email = address?.trim();
    if (!email || seen.has(email.toLowerCase())) return;
    seen.add(email.toLowerCase());
    out.push(email);
  };
  for (const address of remembered) add(address);
  for (const list of lists) {
    for (const m of list.members) if (!m.you) add(m.email);
    for (const i of list.invites) add(i.email);
  }
  return out.slice(0, SHOWN);
}
