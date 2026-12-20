# Mail connector: Claude and info@epc.vet

Lets Claude search, read, draft and send the clinic's email from any
claude.ai chat (web, desktop, phone). Built 11 Dec 2026, commit de0aaf02.

## The mailbox

- **info@epc.vet**, hosted on 100webspace, server `mbox.100ws.com`
  (IMAP 993). europetshospital@hotmail.com forwards into it, so it covers
  both addresses. Replies always go out as info@epc.vet.
- Same login as the app's existing SMTP settings in Vercel (`SMTP_HOST`,
  `SMTP_USER`, `SMTP_PASSWORD`). `IMAP_*` vars exist as overrides but are
  unset: each falls back to its `SMTP_*` twin.
- On 11 Dec: 5,591 messages in the inbox, **4,703 unread**. Folders are
  `Sent` and `Drafts`.

## How it works

- `app/api/mail-connector/[key]/route.js`: an MCP server (what claude.ai
  custom connectors speak), stateless JSON over POST. Public in
  `middleware.js`; the `[key]` path segment must equal
  `MAIL_CONNECTOR_KEY` (Vercel, production, sensitive), otherwise it 404s.
- `lib/mailConnector.js`: protocol and tool definitions.
  `lib/mailbox.js`: IMAP (imapflow) and sending (the SMTP transport from
  `lib/email.js`).
- Each call logs in, does one thing and logs out. Nothing is polled,
  copied or stored, so it costs nothing on Vercel while unused.
- `GET /api/mail-connector/<key>/check` shows whether it can log in
  (mailbox, server, counts, Sent and Drafts folders).

## Tools

| Tool | What it does |
| --- | --- |
| `mail_search` | Search by words, from, to, subject, dates or unread; newest first |
| `mail_read` | One message in full with its attachment list. Doesn't mark it read |
| `mail_get_attachment` | Opens an attachment: images shown, text as text, PDFs as a file |
| `mail_list_folders` | Folders with message and unread counts |
| `mail_save_draft` | Saves a reply or new email to Drafts, sends nothing |
| `mail_send` | Sends now, keeps a copy in Sent, marks the original answered. Marked destructive so Claude asks first |

Replies keep the conversation thread (In-Reply-To and References) and
quote the original. Attachments can be forwarded from other messages in
the mailbox, 15 MB in total. Long dashes are stripped like every other
outgoing message (`lib/noDashes.js`).

## Status (20 Dec)

- Done: deployed, and the live `/check` logged into info@epc.vet.
- **Not done (Jim):** add it in claude.ai > Settings > Connectors > Add
  custom connector, name it "Europets mail", URL
  `https://portal.epc.vet/api/mail-connector/<MAIL_CONNECTOR_KEY>`. Jim has
  the full URL from the session that built it. Then set "Send an email" to
  **Always ask** and test with a draft (check it shows in webmail Drafts)
  before any real send. Connectors load when a session starts.
- Not verified: claude.ai itself connecting (only Jim can add it), and a
  real send (deliberately not done). Both were tested against a local
  IMAP/SMTP server and the official MCP client SDK.

## If something goes wrong

- **URL lost or leaked:** the URL is the password; anyone holding it can
  read and send clinic mail. Generate a new key (`openssl rand -hex 24`),
  upsert `MAIL_CONNECTOR_KEY` in Vercel, redeploy, and give Jim the new
  URL to swap in. The old one stops working at once.
- **Login errors** come back in plain words (wrong password, unknown
  server, unreachable port). Open `/check` first.
- These cloud sessions can't reach IMAP directly (the proxy only allows
  web traffic), so test the mailbox through the deployed app, e.g. Vercel
  `web_fetch_vercel_url` on `/check`.

## Next steps worth suggesting

- The inbox isn't being worked (4,703 unread). Once connected, go through
  the last 30 days and list client emails that never got a reply.
- Email isn't linked to client records. If Jim wants it in the client
  threads (`client_messages`, channel `email`), add a scheduled import
  using `lib/mailbox.js`; the cost estimate was about 180 runs a day,
  small next to the existing scheduled jobs.
