# Europets — standing instructions

## Connected services — use these IDs

- **Supabase (live database): project ref `bqypjwnnusyrrqktcrlc`**
  (`https://bqypjwnnusyrrqktcrlc.supabase.co`, the value of
  `NEXT_PUBLIC_SUPABASE_APP_URL`). The Supabase connector's
  `list_projects` does NOT show it, but `execute_sql` / `apply_migration`
  with this ref work. Ignore `supabase-cyclamen-nest`
  (`ukvjfhnnjimfhuauzsuc`): it's the empty project Vercel's Supabase
  integration created, behind the unused `SUPABASE_URL` /
  `NEXT_PUBLIC_SUPABASE_URL` vars. The app reads only the `*_APP_*` vars
  (see `lib/supabaseClient.js`, `lib/supabaseAdmin.js`).
- **Vercel: project `europets` (`prj_Jp0xnSW5nCmS0iY7iAgUBILFyIYo`)** on
  the personal Hobby account `jimbolssens-dotcom`. Call the Vercel tools
  WITHOUT `teamId` — passing `team_5sYq4rnyb3ApDF8MlYUJyHJv` returns 403.
  The marketing site is the separate `website` project.
- **Clinic email: info@epc.vet** (100webspace, `mbox.100ws.com`; the
  Hotmail address forwards into it). Claude reaches it through the
  "Europets mail" custom connector (`/api/mail-connector/<key>`), not
  Gmail: the Gmail connector is Jim's personal account. Details, status
  and key rotation: `docs/MAIL_CONNECTOR.md`. Draft by default; send only
  when Jim asks for that email to be sent.

## Merge without asking

Jim (31 Oct): "No need to ask for merging, just merge." Once a change is
built, tested and checked (screenshots for layout), merge it to the
production branch straight away and say it's live; don't wait for
"merge it". Destructive data changes still need his OK first.

## Look things up without asking

Jim: read-only lookups (SELECT queries, logs, the catalog) never need his
OK, so run them straight away. Only ask before changing something:
deleting or rewriting data, or anything destructive (see below). Never
ask him to run a lookup query himself.

## Every new migration: paste the SQL, then run it yourself

There's no automatic migration runner, but Claude is authorised to apply
migrations to the live database. Whenever a change needs a new migration:

1. Create the file in `migrations/NNN_*.sql` as normal.
2. **Paste the full SQL as a copy-pasteable block in the chat reply**, so
   the user can see exactly what's being run.
3. Run it on project `bqypjwnnusyrrqktcrlc` with the Supabase
   `apply_migration` tool (name it after the file, e.g.
   `166_client_messages_email_channel`).
4. Verify it took (query the catalog for the new columns / constraints /
   policies) and say plainly in the reply that it has been run and
   verified — or, if it failed, show the error and say what won't work
   until it's fixed.

Write migrations to be safe to re-run (`if not exists`, `drop ... if
exists`). Ask before running anything destructive (dropping tables or
columns, deleting or rewriting data).

**When the Supabase connector hangs:** its `execute_sql` /
`apply_migration` stop for a confirmation on anything with `delete` or
`drop` (most migrations too), and that prompt never reaches Jim in the
app: it times out after 60 s. Sessions on the `europets` environment have
`SUPABASE_ACCESS_TOKEN` (a personal access token limited to this project,
added 11 Nov) and `api.supabase.com` allowed, so run that SQL directly
instead of asking Jim to paste it in the SQL Editor:

```bash
curl -sS -X POST "https://api.supabase.com/v1/projects/bqypjwnnusyrrqktcrlc/database/query" \
  -H "Authorization: Bearer $SUPABASE_ACCESS_TOKEN" -H "Content-Type: application/json" \
  --data @body.json   # {"query": "..."} built with python/jq, never by hand-quoting
```

Never print the token. The same rules apply: paste the SQL in the reply,
and ask Jim first before anything destructive. If the variable is missing
or the token has expired (401), say so and fall back to the SQL Editor.

## Side by side, not stacked (especially on mobile)

Wherever there's room, put things next to each other instead of stacking
them one per line, so more of the actual list shows on screen. That means
page titles with their links or buttons, small buttons, and short fields.
Let a row wrap only when it genuinely doesn't fit.

- A page title and its actions go in `.page-header` (title left), with
  the actions grouped in `.page-header-actions` (right). Both compact
  automatically on phones (see globals.css).
- Never give a short link or button its own `<p>` or line under a title.
- Keep mobile minimal. Check every layout change at phone width (390px)
  and show Jim the screenshot with the result.

## Squeeze to the top

Header rows are packed, not stacked. Right-hand buttons go at the end of
the first line they fit on (the title line, else the owner/meta line),
never on a line of their own. Anything that's one short phrase (a reason,
a status, a collapsed section like History or Consent) is a chip or small
tab on an existing line, never a full-width row. Before showing a layout,
check it with real-length data (long names, every chip present) so
nothing wraps onto an empty line.

On case pages (consult, day procedure, hospitalization) Invoice / Consult
/ Day Procedure always sit together in the one oval `CrossRecordLinks`
group, in the same place, so it reads the same on every page.
