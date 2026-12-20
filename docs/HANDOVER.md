# Handover: open items (20 Dec 2026)

Moved out of one long working session so a new one (in the Europets
project) can pick up where it left off. Read CLAUDE.md first. No client or
pet names here; thread refs are the first 8 characters of the client id.

## Waiting on Jim's answer

- **Accountant's email** for the monthly app-cost statement (Accounting >
  App Costs, migration 264). Until set it goes to the clinic address on
  the 1st. The "second Supabase Pro plan" was Kitelantis (separate org,
  billed on the 7th), not a Europets duplicate: unticked and relabelled
  in App Costs on 20 Dec. Nothing to cancel on Europets. Also set the
  compute add-on to $5 (net of the $10 credit) and Pro to $26.25 (incl.
  VAT).
- **WhatsApp assistant decisions** (see `docs/concierge-review/2026-12-17.md`):
  booking after a handover; cancelling when the client confirms; consult
  hours (staff say 9:30 to 10:45 and 4:30 to 6:45); invoices Meta blocks
  (#131049); the "no automated replies" switch; branches
  `thank-you-balance-summary`, `concierge-book-with-reason`,
  `concierge-vet-preference`.
- **Mail connector for info@epc.vet** (see `docs/MAIL_CONNECTOR.md`):
  live since 11 Dec, and `/check` logged into the mailbox then. Still
  waiting on Jim to add it in claude.ai Settings > Connectors (he has the
  URL; the key isn't in the repo), set "Send an email" to Always ask, and
  test it with a draft. Then offer to go through the 4,703 unread.
- INV-001748 (14 Dec): the card payment was lowered to the welfare price;
  if the card slip says 472.50, put it back and treat 68.25 as credit.

## Scheduled task

- The twice-weekly concierge review (Mon and Thu, 07:58 UAE) was
  recreated from the project on 20 Dec as a fresh-session task that
  clones this repo each run; the old session's task is paused.
  Playbook: `docs/concierge-review/PLAYBOOK.md`.

## Useful facts

- Production branch `claude/find-europet-program-jbop5w`; merge by
  fast-forward after `node --test tests/*.test.mjs` and `npx next build`.
- Live SQL: POST to api.supabase.com with `SUPABASE_ACCESS_TOKEN` (see
  CLAUDE.md). Vercel keeps only 1 hour of runtime logs.
- Client PDFs (leaflets, consent forms) are made in a scratch folder and
  never committed.
