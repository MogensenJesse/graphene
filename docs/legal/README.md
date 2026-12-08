# Legal texts: notes for the owner (not published)

`privacy-policy.md` and `terms.md` are the public texts. **This repository is the source.** The website (`D:\graphene-website`, private repo
`MogensenJesse/graphene-website`) holds hand-made snapshots in `src/legal/` that `/privacy` and `/terms` render as they are: change the
wording here, copy the two files over (they are CRLF), set the date and the two hashes in the website's README, and push the website to
deploy it. The hash is the first 16 hex of `tr -d '\r' < file | sha256sum`; the snapshots were identical to these files on 2026-12-08:
policy `fc81e3bd414f14a2`, terms `d93605b91c7e3414`. `liability-research-be.md` is the research behind section 9 of the terms. This file
and the research are not published.

## Decided

- **Contact address** (2026-12-03): `hello@jessemogensen.be`, in both texts. It must be an address you read: the texts promise an answer to
  deletion requests and questions.
- **Liability cap** (terms, section 9; 2026-12-03): for a fault that nothing in section 9 takes out of the limit, liability is for direct
  damage only and at most **the greater of what the person paid in the last 12 months and EUR 100**; no liability for indirect damage. A cap
  tied to the price with a floor is the usual shape and the one the research found defensible; a cap that is too low risks being struck out
  as unfair toward consumers, which would leave no cap at all. With no payments yet, the floor of EUR 100 is the cap. Revisit it when
  payments start.
- **Dates:** the policy says "Last updated: 8 December 2026" (invitation mail and sharing added), the terms "3 December 2026". Change the date
  with every change of the text, and tell the users (in the app or by email) before a change that matters applies (terms 10, policy 9).
- **Lawyer's read:** planned for later; not a condition for publishing (your call, 2026-12-03).
- **Account delete:** the policy says "in version 1.10.0 and later" for the **Delete account…** button (that release is out). Keep the number in
  step with the release that ships it.
- **Processors** (2026-12-04): the policy's wording stays (the processors must rely on a lawful transfer mechanism); their data terms are not
  chased. If a mechanism is named later: Resend's DPA is pre-signed for every account (EU standard clauses and the Data Privacy Framework),
  Neon's DPA is part of its terms by reference, Vercel's DPA covers the Pro and Enterprise plans (check which plan the website is on), GitHub
  has a data protection agreement for accounts that are not an enterprise. These came from search results, not the full texts.

## What the texts rely on (keep it true)

The history window of the database is 6 hours (`history_retention_seconds` 21600 on the free plan); the server keeps the newest 30 versions
of a note (at least 5) and a deleted note keeps only its last text; the region is Frankfurt; the session is kept in the system's secure
store; mail is sent through Resend from `graphene-mail.jessemogensen.be`; the website sets no cookies and has no analytics, no third-party
scripts, fonts or embeds; the minimum age is 16. If one of these changes, change the text first. (The 6-hour window is the owner's note and
was not re-checked in the console when this file was condensed.)

## Still open

- **Sharing:** the policy covers the invitation email (address and its state kept until the invitation is 30 days old, swept when anyone
  makes the next invitation), the part of an address before the @ that other members see, that the owner of a share sees each member's full
  address, Resend, and Vercel's two functions (`api/auth-mail`, `api/invite`). **Not in it yet:** a sentence on the legal ground for the address
  of an invited person who has no account (article 6(1)(f), a legitimate interest, is the likely one; check it), and whether the policy
  should say that the notes of a shared folder or list are readable by everyone in the share.
- **When payments start:** rewrite terms sections 3, 5 and 8 (price, renewal, cancelling, refunds, notice, what happens to the synced copy
  when a plan ends: plan 04, D7); and, in Belgium, a business registration (an enterprise number, VAT), the identification of the business in
  the terms, the consumer's right to withdraw from a digital service and the out-of-court dispute resolution details. Check each with an
  accountant or lawyer first. Also revisit the cap and whether to insure the liability.
