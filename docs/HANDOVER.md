# Handover: open items (20 Dec 2026)

Moved out of one long working session so a new one (in the Europets
project) can pick up where it left off. Read CLAUDE.md first. No client or
pet names here; thread refs are the first 8 characters of the client id.

## Waiting on Jim's answer

- **Accountant's email** for the monthly app-cost statement (Accounting >
  App Costs, migration 264). Until set it goes to the clinic address on
  the 1st. Also: cancel the second Supabase Pro plan, then untick it there.
- **WhatsApp assistant decisions** (see `docs/concierge-review/2026-12-17.md`):
  booking after a handover; cancelling when the client confirms; consult
  hours (staff say 9:30 to 10:45 and 4:30 to 6:45); invoices Meta blocks
  (#131049); the "no automated replies" switch; branches
  `thank-you-balance-summary`, `concierge-book-with-reason`,
  `concierge-vet-preference`.
- **Mail connector** (`/api/mail-connector/<key>`, commit de0aaf02):
  open `/check`, confirm it reads the info@ mailbox, then add it as a
  custom connector in claude.ai Settings > Connectors.
- INV-001748 (14 Dec): the card payment was lowered to the welfare price;
  if the card slip says 472.50, put it back and treat 68.25 as credit.

## Scheduled task

- The twice-weekly concierge review (Mon and Thu, about 08:00 UAE) fires
  into the old session. Once the project session exists, point it there
  (update the scheduled task's target) or recreate it from the project.
  Playbook: `docs/concierge-review/PLAYBOOK.md`.

## Useful facts

- Production branch `claude/find-europet-program-jbop5w`; merge by
  fast-forward after `node --test tests/*.test.mjs` and `npx next build`.
- Live SQL: POST to api.supabase.com with `SUPABASE_ACCESS_TOKEN` (see
  CLAUDE.md). Vercel keeps only 1 hour of runtime logs.
- Client PDFs (leaflets, consent forms) are made in a scratch folder and
  never committed.
