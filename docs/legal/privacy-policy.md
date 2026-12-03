# Graphene privacy policy (draft)

> **Draft, updated 2026-12-03. This is not legal advice.** It was written from what the code and the project's plans say the service does,
> and checked against the live setup on 2026-12-03. Before it goes on the website, fill in what is still in square brackets and have it
> read by someone who knows Belgian data protection law.
>
> **Filled in on 2026-12-03 (the owner's answers and what was checked):**
> - **Controller:** Jesse Mogensen, Jan Furnièrestraat 39, 9050 Gent, Belgium.
> - **Authority:** Belgium; the Gegevensbeschermingsautoriteit (GBA) / Autorité de protection des données (APD), Drukpersstraat 35, 1000 Brussels
>   (contact details as the Flemish government and the authority publish them; look at its own site before the policy goes live).
> - **History:** the database history is **6 hours** (the Neon project's `history_retention_seconds` is 21600, the free plan's window), and
>   there are no snapshots and no snapshot schedule. If the plan or that setting changes, change section 5.
> - **Email provider:** unchanged, Resend, sending from `graphene-mail.jessemogensen.be`.
>
> **Still to fill in or confirm:**
> - **[contact address]** an email address for privacy questions (the owner has not named one yet).
> - **[date]** the date the policy goes live.
> - **[Processors]** that a data processing agreement is in place with Neon, Resend, Vercel and GitHub, and which transfer mechanism each
>   one relies on (section 3).
> - Account deletion inside the app does not exist yet (plan 04, C5). Until it does, section 6 says to ask by email. Change it when it ships.
> - The terms are in `terms.md`; keep the two in step.

*Last updated: [date]*

## 1. Who we are, and the short version

Graphene is a notes and tasks app. **We** are Jesse Mogensen, Jan Furnièrestraat 39, 9050 Gent, Belgium: the person responsible for the
data this policy describes (the "controller" in the General Data Protection Regulation, GDPR).

Your notes and tasks are plain files on your own device. **If you do not make an account, nothing leaves your device.** There is no
tracking, no advertising and no analytics in the app.

If you make an account and switch on sync for a vault, a copy of that vault is stored on a server so that your devices can stay in step.
This policy explains what is stored and who handles it.

## 2. What we handle, and why

**Without an account.** Nothing is sent to us. On Windows the app asks GitHub once at start whether a newer version exists (a request to
the releases page of the project); GitHub sees the usual details of such a request (your IP address and the app's version). The Android
app does not check for updates.

**With an account.**

| What | Why | Where |
|---|---|---|
| Your email address | To sign you in with a one-time code, and to tell your account apart | Neon (sign-in service) |
| A sign-in session | To keep you signed in; on your device it is kept in the system's secure store (Windows Credential Manager, Android Keystore) | Your device; Neon |
| The vaults you choose to sync: notes, tasks, folders, pictures, and their dates | To keep your devices in step and to restore them | Neon (database), Frankfurt, Germany |
| Older versions of each note (the newest 30, and always at least the newest 5) | So that two devices can merge edits, and so that changes are not lost | Neon (database) |
| Your plan (free or paid) and how much storage you use | To apply the plan and its limits | Neon (database) |
| How many changes your devices sent in the last minute | To keep one account from overloading the service | Neon (database) |

**Our legal grounds.** We handle this data because it is needed to provide the service you asked for (GDPR article 6(1)(b): signing you
in and keeping your vaults in step), and, for the limits and the checks that protect the service from abuse and overload, because we have
a legitimate interest in keeping it running safely (article 6(1)(f)). We make no automated decisions about you that have legal effect.

We do not read your notes. The content is stored on the server as text and is **encrypted in transit and at rest by the provider, but it
is not end-to-end encrypted**: the person who runs the service and the provider could technically read it. We do not do so, and we use it
only to run the service for you.

## 3. Who handles it for us (processors)

- **Neon** (database and sign-in), region AWS Frankfurt (EU).
- **Resend** sends the sign-in code email from our sending domain. It sees your email address and the message.
- **Vercel** hosts the website [and, once sharing exists, the function that sends invitation emails; it sees the address that is invited].
- **GitHub** hosts the downloads and the update check.

Each of them has its own privacy policy and acts on our instructions. [Confirm that a data processing agreement is in place with each.]
These are US companies; where data leaves the EU, they rely on the EU-US Data Privacy Framework or on standard contractual clauses
[confirm which, for each provider].

## 4. What we do not do

We do not sell your data, show ads, build profiles, or send you marketing. The only emails are the sign-in codes you ask for [and, later,
an invitation that another user sends to your address].

## 5. How long we keep it

- Your synced vaults and the older versions of notes are kept for as long as the vault is synced, and are deleted when you delete the
  vault from the account.
- A note you delete stays on the server as a deleted note, with its last text, until the vault is deleted, so that your other devices can
  remove it too and so that it can come back from the Trash. At that moment its older versions are removed.
- When you delete your account, your vaults, your email address and your session are deleted. The database provider keeps the history of
  its changes for **6 hours** (its "restore window"), so a copy can remain there for up to 6 hours after you delete something, and then
  it is gone. We keep no other backups of the server.
- Your notes on your own devices are never touched by any of this.

## 6. Your rights

Under the GDPR you can ask us for access to your data, to correct it, to delete it, to restrict or object to its handling, and to receive
it in a usable form. If we handle your data because you agreed, you can withdraw that at any time. You can also complain to the Belgian
supervisory authority, the **Gegevensbeschermingsautoriteit (GBA) / Autorité de protection des données (APD)**, Drukpersstraat 35 / Rue
de la Presse 35, 1000 Brussels, www.gegevensbeschermingsautoriteit.be, contact@apd-gba.be, or to the authority of the country where you live.

- **Access and portability.** Your notes are plain files on your own devices, so you already hold them. A synced copy is the same files.
- **Deleting.** You can stop syncing a vault, and delete its synced copy, in the app. To delete your whole account, write to [contact
  address] [until the app has a "Delete account" button].
- **Questions.** Write to [contact address].

## 7. Security

The connection to the server is encrypted. Access is checked on the server for every request: you can reach only your own vaults, and
only with a valid sign-in. The sign-in code works once, lasts a few minutes, and is limited to a few tries. The session is kept in the
secure store of your device. No system is perfectly safe; if we learn of a breach that affects you, we will tell you as the law requires.

## 8. Children

Graphene is not meant for children under 16 (our own minimum; the digital age of consent in Belgium is lower, 13). We do not knowingly
keep accounts of children.

## 9. Changes

If this policy changes in a way that matters, we will say so in the app or on the website before it applies. The date at the top is the
date of the latest version.

## 10. Contact

Jesse Mogensen, Jan Furnièrestraat 39, 9050 Gent, Belgium, [contact address].
