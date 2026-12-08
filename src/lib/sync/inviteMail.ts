// src/lib/sync/inviteMail.ts
// The mail for an invitation is sent by the website's own small function (the Resend key must not be in the app): the app calls it right after
// `invite`, with the person's sync token and the invitation's id, never the address or the text. The function asks the database for them with that
// token, which only answers for the one who made the invitation (migrations 008 and 009), and mails at most twice.
import type { Http } from "./neonAuth";

export const INVITE_MAIL_URL = "https://graphene.jessemogensen.be/api/invite";

/**
 * Asks the website to mail the invitation. True when it answered that it did; false for anything else (the function is not switched on,
 * the network is down, the mail was refused): the invitation is made all the same and the person it is for sees it as soon as they sign in
 * with that address, so the app says the mail did not go and what to tell them.
 */
export async function mailInvitation(
  http: Http,
  token: () => Promise<string>,
  id: string,
): Promise<boolean> {
  try {
    const res = await http(INVITE_MAIL_URL, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${await token()}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({ id }),
    });
    return res.ok;
  } catch {
    return false;
  }
}
