# Limiting liability in Belgium: what I found (2026-12-03)

> **Research notes, not legal advice.** Made by searching the web on 2026-12-03, mostly from law-firm summaries; I did not read the
> official consolidated texts. Every point below says how sure it is. A read of `terms.md` section 9 by a Belgian lawyer who knows
> consumer and contract law is planned for later (the owner's decision of 2026-12-03: it does not hold up publishing).

The question: how far may Graphene's terms limit liability (for lost notes, an outage, a bug) toward the people who use the app and the
sync service? Who uses it today: consumers (private people) and possibly a few small businesses.

## Short answer

1. **You may limit liability, but not everything, and less toward consumers than toward businesses.** A total "we are not liable for
   anything" is not safe. A limit to direct damage, with a cap, an exclusion of indirect damage, and an "as is" for a free test phase is
   the usual shape, and it has to leave the carve-outs below untouched.
2. **What can never be limited (high confidence):** liability for fraud or wilful misconduct (*bedrog*, *opzet*), and, toward consumers, for
   death or bodily injury (black list, art. VI.83, 25° of the Code of Economic Law, WER).
3. **Gross negligence (*zware fout*, *grove schuld*):** toward consumers a business cannot exclude liability for its own gross negligence,
   or that of its staff, in a standard contract (medium confidence: one firm's summary). Toward other businesses the exclusion is allowed
   in the new Civil Code (art. 5.89 §1 BW) but presumed unlawful under the B2B unfair-terms rules (art. VI.91/2 and following WER), so the
   safe draft excludes it for everyone.
4. **A clause that empties the contract** (a limit so low that the service has no value) is deemed unwritten (art. 5.89 §1 BW, medium
   confidence), and a consumer term that creates a significant imbalance is unfair (art. VI.82 WER) and void (art. VI.84: the rest of
   the contract stays). That is why the draft has a cap with a floor (EUR 100) instead of "0 for free users".
5. **Digital services have rules of their own.** The EU Digital Content Directive (2019/770) is in force in Belgium since 1 June 2022
   (Civil Code art. 1701/1 and following). It applies to a consumer who pays with money **or personal data**, so it can reach a free account;
   the service must conform to what was promised and to objective expectations, and the consumer has remedies. Whether a trader may
   contract out of this toward consumers I could **not** confirm from these sources; the EU directive makes these rights mandatory in
   general, so the draft states that consumer rights are not taken away.
6. **"As is" for the free test phase is allowed as information, not as a waiver.** It sets the expectation (so conformity is judged against
   it) but cannot remove what the law gives a consumer.
7. **Consumers in other EU countries** keep their own country's mandatory protection and may sue where they live, whatever the
   governing-law clause says (EU conflict-of-law rules; general knowledge, not looked up here). Section 11 of the terms says so.

## What `terms.md` section 9 does with it

- A first paragraph that lists what nothing limits (death and injury, fraud and wilful misconduct, gross negligence, anything mandatory,
  consumer rights for digital services).
- The app: Apache 2.0 with its own disclaimer (the license text is the standard one).
- The sync service: as is during the testing phase; for any other fault, liability for direct damage only, capped (proposal: what the
  person paid in the last 12 months, at least EUR 100), no liability for indirect damage (lost income, profit); a reminder that the notes
  are files on the user's own devices.

## Decisions that are the owner's

- The cap amount (EUR 100 floor, or another figure). Decided 2026-12-03: the greater of what was paid in 12 months and EUR 100.
- Whether to offer the service to businesses at all in the testing phase (the B2B rules differ a little, and the terms are written to
  stay inside both).
- When payments start, the whole commercial side (business registration, VAT, the right to withdraw, out-of-court dispute resolution
  details): not covered here.

## Points to check with a lawyer

- The exact text of art. VI.83 WER (the black list) and of art. VI.82 (the general test) in the current consolidated version.
- Art. 5.89 BW (exoneration clauses) and how Book 6 (non-contractual liability, in force since 1 January 2025) interacts with a clause
  that limits liability for a fault outside the contract.
- Whether the Digital Content rules (Civil Code art. 1701/1 and following) can be contracted away toward a consumer, and whether a free
  account with only an email address counts as "paying with personal data" (the directive leaves out data used only to supply the service).
- Whether a one-person provider counts as a business ("onderneming") in the sense of the Code today (it does once money is taken).

## Sources

- Art. VI.83 WER, the black list: [fiscosearch.be](https://fiscosearch.be/collecties/wetboek-economisch-recht/artikel-vi-83) and a
  summary by [Gevaco Advocaten](https://legalnews.be/handel-consument/onrechtmatige-bedingen-in-consumentenovereenkomsten-gevaco-advocaten/)
- Unfair clauses in B2C and B2B contracts, and their sanctions: [Crowell](https://www.crowell.com/en/insights/client-alerts/unfair-clauses-in-b2c-and-b2b-contracts-be-aware-of-different-sanctions),
  [Mondaq](https://www.mondaq.com/consumer-law/1607352/unfair-clauses-in-b2c-and-b2b-contracts-be-aware-of-different-sanctions),
  [PwC Legal on the B2B rules](https://www.pwclegal.be/en/news/impact-of-the-new-rules-on-unfair-terms-in-b2b-agreements-on-gen.html)
- Exoneration clauses and gross negligence: [De Langhe Advocaten](https://legalnews.be/handel-consument/nut-en-grenzen-van-een-exoneratiebeding-de-langhe-advocaten/),
  [Forum Advocaten on the new law of obligations](https://legalnews.be/verbintenissen-goederen/beperking-van-aansprakelijkheid-in-het-nieuwe-verbintenissenrecht-forum-advocaten/)
- Digital content and services, from 1 June 2022: [FPS Economy](https://economie.fgov.be/en/themes/consumer-protection/guarantee/guarantee-rules-digital),
  [CMS](https://cms.law/en/bel/legal-updates/new-consumer-guarantees-and-digital-content-rules-as-from-1-june-2022)
- The Belgian data protection authority: [contact details (Flemish government)](https://www.vlaanderen.be/Organisation/OVO027230),
  [www.gegevensbeschermingsautoriteit.be](https://www.gegevensbeschermingsautoriteit.be)
- Digital age of consent (13) in Belgium: [Bird & Bird, Children in the digital world](https://childreninthedigitalworld.twobirds.com/home/belgium)
- Neon's history window (6 hours on the free plan): [neon.com/docs/introduction/history-window](https://neon.com/docs/introduction/history-window)
