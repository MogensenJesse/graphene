# Legal texts: notes for the owner (not published)

`privacy-policy.md` and `terms.md` are the public texts, exactly as they appear on the website (the website has its own copy of them;
change both). `liability-research-be.md` is the research behind section 9 of the terms. This file and the research are not published.

## Decided on 2026-12-03

- **Contact address:** `hello@jessemogensen.be`, in both texts. It must be an address you read: the texts promise an answer to
  deletion requests and questions.
- **Liability cap** (terms, section 9): for a fault that nothing in section 9 takes out of the limit, liability is for direct damage only
  and at most **the greater of what the person paid in the last 12 months and EUR 100**; no liability for indirect damage. Why this
  number: a cap tied to the price, with a floor, is the usual shape and the one the research found defensible; a cap that is too low
  risks being struck out as unfair toward consumers, which would leave no cap at all, so a higher floor protects the users more and a
  lower one protects you less. With no payments yet, the floor of EUR 100 is the cap. Revisit it when payments start.
- **Date:** both texts say "Last updated: 3 December 2026". Change the date with every change of the text, and tell the users (in the
  app or by email) before a change that matters applies (terms 10, policy 9).
- **Lawyer's read:** planned for later; not a condition for publishing (your call, 2026-12-03).
- **Account delete:** the policy says "in version 1.10.0 and later" for the **Delete account…** button. Keep that number in step with
  the release that ships it.

## What the texts rely on (keep it true)

The history window of the database is 6 hours (`history_retention_seconds` 21600 on the free plan); the server keeps the newest 30
versions of a note (at least 5) and a deleted note keeps only its last text; the region is Frankfurt; the session is kept in the
system's secure store; mail is sent through Resend from `graphene-mail.jessemogensen.be`; the website sets no cookies and has no
analytics, no third-party scripts, fonts or embeds; the minimum age is 16. If one of these changes, change the text first.

## Still open

- **Processors:** decided 2026-12-04 to leave the policy's wording as it is (the processors must rely on a lawful transfer mechanism) and
  not to chase their data terms. If a mechanism should be named later: Resend's DPA is pre-signed for every account (EU standard clauses and
  the Data Privacy Framework); Neon's DPA is part of its terms by reference; Vercel's DPA covers the Pro and Enterprise plans (check which
  plan the website is on); GitHub has a data protection agreement for accounts that are not an enterprise. These came from search results,
  not the full texts.
- **When payments start:** rewrite terms sections 3, 5 and 8 (price, renewal, cancelling, refunds, notice, what happens to the synced
  copy when a plan ends: plan 04, D7); and, in Belgium, a business registration (an enterprise number, VAT), the identification of the
  business in the terms, the consumer's right to withdraw from a digital service and the out-of-court dispute resolution details. Check
  each with an accountant or lawyer first. Also revisit the cap and whether to insure the liability.
- **When sharing arrives:** the policy must mention the invitation email (Vercel function, Resend) and what an invited person's address
  is used for. What the sharing code (merged into `main` on 2026-12-08, not released) keeps, for the wording: the address typed into an invitation is kept in the server's invitation table with its state
  (open, accepted, declined or cancelled) until the invitation is 30 days old (older ones are swept when anyone makes the next invitation), and the owner of the share sees the open ones in the members list;
  a member sees the others of a share by the part of their address before the @ (members list, activity); the website function gets the sign-in token and the invitation's id, and the mail goes through Resend.
  The text was written and applied on 2026-12-08: the website's policy (dated 8 December 2026) now covers the invitation email, the address and its state, the part before the @ (and that the owner of a share sees each member's full address, added 2026-12-08 after a real run showed it), Resend, and Vercel's two functions. **Left for you, not in the policy yet:** a sentence on the legal ground for the address of an invited person who has no account (article 6(1)(f), a legitimate interest, is the likely one; check it), and whether the policy should say that the notes of a shared folder or list are readable by everyone in the share.
