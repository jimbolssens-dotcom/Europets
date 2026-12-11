// lib/mailbox.js
// Live access to the clinic's own mailbox (info@epc.vet on 100webspace)
// for the Claude mail connector (app/api/mail-connector, lib/
// mailConnector.js). Nothing is copied or stored: every call logs in over
// IMAP, does the one thing asked, and logs out again, so the mailbox
// itself stays the only record.
//
// Reading uses IMAP; sending uses the same SMTP login the app already has
// (lib/email.js), and every sent message is also saved into the Sent
// folder so the mailbox shows it exactly as if staff had sent it from
// Outlook or webmail. Reading never marks a message as read (it fetches
// with BODY.PEEK), so staff still see new mail as new.
//
// The IMAP_* variables are optional: on shared hosting like 100webspace
// the same mailbox login and server work for both, so each falls back to
// its SMTP_* twin. Only the port differs (993 for IMAP over TLS).

import { ImapFlow } from 'imapflow';
import { simpleParser } from 'mailparser';
import MailComposer from 'nodemailer/lib/mail-composer';
import { smtpTransport } from './email.js';
import { withoutDashes } from './noDashes.js';

const MAX_BODY_CHARS = 40000;
const MAX_ATTACHMENT_BYTES = 15 * 1024 * 1024;

export function imapSettings(env = process.env) {
  const port = Number(env.IMAP_PORT) || 993;
  return {
    host: env.IMAP_HOST || env.SMTP_HOST,
    port,
    secure: env.IMAP_SECURE ? env.IMAP_SECURE === 'true' : port === 993,
    user: env.IMAP_USER || env.SMTP_USER,
    pass: env.IMAP_PASSWORD || env.SMTP_PASSWORD,
  };
}

export function mailboxConfigured(env = process.env) {
  const s = imapSettings(env);
  return Boolean(s.host && s.user && s.pass);
}

export function fromAddress(env = process.env) {
  return env.MAIL_FROM || env.SMTP_FROM || imapSettings(env).user;
}

export function connectProblem(e, s) {
  const where = `${s.host}:${s.port}`;
  if (e.authenticationFailed) return `The mail server at ${where} refused the login for ${s.user}: check the mailbox password (IMAP_PASSWORD, or SMTP_PASSWORD) in Vercel.`;
  if (e.code === 'ENOTFOUND') return `There is no mail server called ${s.host}: check IMAP_HOST (or SMTP_HOST) in Vercel.`;
  if (['ECONNREFUSED', 'ETIMEDOUT', 'ECONNRESET'].includes(e.code) || /timeout/i.test(e.message)) {
    return `Could not reach the mail server at ${where} (${e.code || e.message}): check IMAP_HOST and IMAP_PORT (usually 993) in Vercel.`;
  }
  if (/certificate|self.signed|altname/i.test(e.message)) return `The mail server at ${where} has a certificate problem: ${e.message}`;
  return `Could not log into the mailbox at ${where}: ${e.responseText || e.message}`;
}

async function withClient(fn) {
  const s = imapSettings();
  if (!s.host || !s.user || !s.pass) {
    throw new Error('The mailbox is not configured: set IMAP_HOST/IMAP_USER/IMAP_PASSWORD (or the SMTP_* ones) in Vercel.');
  }
  const client = new ImapFlow({
    host: s.host,
    port: s.port,
    secure: s.secure,
    auth: { user: s.user, pass: s.pass },
    logger: false,
    socketTimeout: 45000,
  });
  try {
    await client.connect();
  } catch (e) {
    throw new Error(connectProblem(e, s));
  }
  try {
    return await fn(client);
  } finally {
    await client.logout().catch(() => client.close());
  }
}

// "Sent", "Drafts", "Trash", "Junk" find the server's own folder for that
// job by its special-use flag (cPanel-style servers call it INBOX.Sent,
// others Sent Items), falling back to a name match. Anything else is used
// as a folder path as given; nothing means the inbox.
const SPECIAL = { sent: '\\Sent', drafts: '\\Drafts', trash: '\\Trash', junk: '\\Junk', spam: '\\Junk', archive: '\\Archive' };
const NAME_GUESSES = {
  sent: ['sent', 'sent items', 'sent messages', 'inbox.sent'],
  drafts: ['drafts', 'draft', 'inbox.drafts'],
  trash: ['trash', 'deleted items', 'inbox.trash'],
  junk: ['junk', 'spam', 'junk e-mail', 'inbox.junk', 'inbox.spam'],
  archive: ['archive', 'inbox.archive'],
};

export function pickFolder(folders, wanted) {
  if (!wanted || /^inbox$/i.test(wanted)) return 'INBOX';
  const key = wanted.toLowerCase() === 'spam' ? 'junk' : wanted.toLowerCase();
  if (SPECIAL[key]) {
    const bySpecial = folders.find((f) => f.specialUse === SPECIAL[key]);
    if (bySpecial) return bySpecial.path;
    const guesses = NAME_GUESSES[key];
    const byName = folders.find((f) => guesses.includes(f.path.toLowerCase()) || guesses.includes(f.name.toLowerCase()));
    if (byName) return byName.path;
  }
  const exact = folders.find((f) => f.path.toLowerCase() === wanted.toLowerCase());
  if (exact) return exact.path;
  throw new Error(`No folder called "${wanted}". Use mail_list_folders to see the folders.`);
}

async function resolveFolder(client, wanted) {
  if (!wanted || /^inbox$/i.test(wanted)) return 'INBOX';
  return pickFolder(await client.list(), wanted);
}

export function formatAddresses(list) {
  if (!list?.length) return '';
  return list
    .map((a) => (a.name ? `${a.name} <${a.address}>` : a.address))
    .filter(Boolean)
    .join(', ');
}

function parsedAddresses(field) {
  if (!field) return '';
  const values = (Array.isArray(field) ? field : [field]).flatMap((f) => f.value || []);
  return formatAddresses(values);
}

function summary(msg, folder) {
  const env = msg.envelope || {};
  return {
    uid: msg.uid,
    folder,
    date: (env.date || msg.internalDate)?.toISOString?.() || null,
    from: formatAddresses(env.from),
    to: formatAddresses(env.to),
    cc: formatAddresses(env.cc) || undefined,
    subject: env.subject || '(no subject)',
    unread: !msg.flags?.has('\\Seen'),
    answered: msg.flags?.has('\\Answered') || undefined,
    has_attachments: msg.hasAttachments || undefined,
  };
}

function hasAttachmentParts(node) {
  if (!node) return false;
  if (node.disposition === 'attachment') return true;
  return (node.childNodes || []).some(hasAttachmentParts);
}

export async function listFolders() {
  return withClient(async (client) => {
    const folders = await client.list({ statusQuery: { messages: true, unseen: true } });
    return folders
      .filter((f) => !f.flags?.has('\\Noselect'))
      .map((f) => ({
        path: f.path,
        special: f.specialUse || undefined,
        messages: f.status?.messages,
        unread: f.status?.unseen,
      }));
  });
}

export function searchCriteria({ query, from, to, subject, since, before, unread } = {}) {
  const c = {};
  if (query) c.text = query;
  if (from) c.from = from;
  if (to) c.to = to;
  if (subject) c.subject = subject;
  if (since) c.since = new Date(since);
  if (before) c.before = new Date(before);
  if (unread === true) c.seen = false;
  for (const k of ['since', 'before']) {
    if (c[k] && Number.isNaN(c[k].getTime())) throw new Error(`${k} must be a date like 2026-12-01`);
  }
  return Object.keys(c).length ? c : { all: true };
}

export async function searchMail({ folder, limit = 20, ...filters } = {}) {
  const max = Math.min(Math.max(Number(limit) || 20, 1), 100);
  const criteria = searchCriteria(filters);
  return withClient(async (client) => {
    const path = await resolveFolder(client, folder);
    const lock = await client.getMailboxLock(path, { readOnly: true });
    try {
      const uids = (await client.search(criteria, { uid: true })) || [];
      const newest = uids.sort((a, b) => b - a).slice(0, max);
      const messages = [];
      if (newest.length) {
        for await (const msg of client.fetch(newest, { envelope: true, flags: true, internalDate: true, bodyStructure: true }, { uid: true })) {
          messages.push(summary({ ...msg, hasAttachments: hasAttachmentParts(msg.bodyStructure) }, path));
        }
      }
      messages.sort((a, b) => b.uid - a.uid);
      return { folder: path, total_matches: uids.length, showing: messages.length, messages };
    } finally {
      lock.release();
    }
  });
}

async function fetchParsed(client, path, uid) {
  const lock = await client.getMailboxLock(path, { readOnly: true });
  try {
    const msg = await client.fetchOne(String(uid), { source: true, flags: true }, { uid: true });
    if (!msg?.source) throw new Error(`No message ${uid} in ${path}.`);
    return { parsed: await simpleParser(msg.source), flags: msg.flags };
  } finally {
    lock.release();
  }
}

function bodyText(parsed) {
  let text = parsed.text;
  if (!text && parsed.html) text = parsed.html.replace(/<[^>]+>/g, ' ').replace(/\s+\n/g, '\n');
  text = (text || '').trim();
  return text.length > MAX_BODY_CHARS ? `${text.slice(0, MAX_BODY_CHARS)}\n\n[... cut off, the message is longer]` : text;
}

export async function readMail({ uid, folder }) {
  if (!uid) throw new Error('uid is required (from mail_search).');
  return withClient(async (client) => {
    const path = await resolveFolder(client, folder);
    const { parsed, flags } = await fetchParsed(client, path, uid);
    return {
      uid: Number(uid),
      folder: path,
      date: parsed.date?.toISOString() || null,
      from: parsedAddresses(parsed.from),
      reply_to: parsedAddresses(parsed.replyTo) || undefined,
      to: parsedAddresses(parsed.to),
      cc: parsedAddresses(parsed.cc) || undefined,
      subject: parsed.subject || '(no subject)',
      unread: !flags?.has('\\Seen'),
      text: bodyText(parsed),
      attachments: parsed.attachments
        .filter((a) => a.contentDisposition !== 'inline' || !a.contentId)
        .map((a) => ({ index: parsed.attachments.indexOf(a), filename: a.filename || '(unnamed)', content_type: a.contentType, size: a.size })),
    };
  });
}

export async function getAttachment({ uid, folder, index }) {
  return withClient(async (client) => {
    const path = await resolveFolder(client, folder);
    const { parsed } = await fetchParsed(client, path, uid);
    const att = parsed.attachments[Number(index)];
    if (!att) throw new Error(`Message ${uid} has no attachment ${index}.`);
    if (att.size > MAX_ATTACHMENT_BYTES) throw new Error(`${att.filename} is too large (${Math.round(att.size / 1048576)} MB).`);
    return { filename: att.filename || 'attachment', content_type: att.contentType, content: att.content };
  });
}

function addressList(value) {
  if (!value) return [];
  const list = Array.isArray(value) ? value : String(value).split(/[,;]/);
  return list.map((s) => s.trim()).filter(Boolean);
}

const EMAIL_RE = /^[^\s@<>]+@[^\s@<>]+\.[^\s@<>]+$/;
function bareAddress(a) {
  const m = a.match(/<([^>]+)>/);
  return (m ? m[1] : a).trim();
}

export function checkAddresses(list, field) {
  for (const a of list) {
    if (!EMAIL_RE.test(bareAddress(a))) throw new Error(`"${a}" in ${field} is not an email address.`);
  }
}

export function quoteOriginal(parsed) {
  const when = parsed.date ? parsed.date.toUTCString() : 'an earlier date';
  const who = parsedAddresses(parsed.from) || 'the sender';
  const body = bodyText(parsed).split('\n').slice(0, 200).map((l) => `> ${l}`).join('\n');
  return `On ${when}, ${who} wrote:\n${body}`;
}

// Works out the full message to send or save: addresses, the reply
// headers that keep it in the same conversation, the quoted original, and
// any attachments forwarded from other messages in the mailbox.
async function buildMessage(client, input) {
  const to = addressList(input.to);
  const cc = addressList(input.cc);
  const bcc = addressList(input.bcc);
  let subject = input.subject?.trim() || '';
  let text = input.text || '';
  const headers = {};

  if (input.reply_to_uid) {
    const path = await resolveFolder(client, input.reply_folder);
    const { parsed } = await fetchParsed(client, path, input.reply_to_uid);
    if (!to.length) {
      const back = parsed.replyTo?.value?.length ? parsed.replyTo.value : parsed.from?.value || [];
      to.push(...back.map((a) => a.address).filter(Boolean));
    }
    if (!subject) subject = /^re:/i.test(parsed.subject || '') ? parsed.subject : `Re: ${parsed.subject || ''}`.trim();
    if (parsed.messageId) {
      const refs = [].concat(parsed.references || []);
      headers.inReplyTo = parsed.messageId;
      headers.references = [...refs, parsed.messageId];
    }
    if (input.quote_original !== false) text = `${text}\n\n${quoteOriginal(parsed)}`;
    headers.repliedTo = { path, uid: Number(input.reply_to_uid) };
  }

  if (!to.length) throw new Error('Who is it to? Give "to", or reply_to_uid to answer a message.');
  if (!subject) throw new Error('subject is required for a new email.');
  if (!text.trim()) throw new Error('text (the email body) is required.');
  checkAddresses(to, 'to');
  checkAddresses(cc, 'cc');
  checkAddresses(bcc, 'bcc');

  const attachments = [];
  let total = 0;
  for (const a of input.attachments || []) {
    const path = await resolveFolder(client, a.folder);
    const { parsed } = await fetchParsed(client, path, a.uid);
    const att = parsed.attachments[Number(a.index)];
    if (!att) throw new Error(`Message ${a.uid} has no attachment ${a.index}.`);
    total += att.size;
    if (total > MAX_ATTACHMENT_BYTES) throw new Error('The attachments add up to more than 15 MB.');
    attachments.push({ filename: att.filename || 'attachment', content: att.content, contentType: att.contentType });
  }

  const composer = new MailComposer({
    from: fromAddress(),
    to,
    cc: cc.length ? cc : undefined,
    bcc: bcc.length ? bcc : undefined,
    subject: withoutDashes(subject),
    text: withoutDashes(text),
    inReplyTo: headers.inReplyTo,
    references: headers.references,
    attachments,
  });
  const raw = await composer.compile().build();
  return { raw, to, cc, bcc, subject: withoutDashes(subject), repliedTo: headers.repliedTo, attachments: attachments.map((a) => a.filename) };
}

export async function saveDraft(input) {
  return withClient(async (client) => {
    const msg = await buildMessage(client, input);
    const drafts = await resolveFolder(client, 'drafts');
    await client.append(drafts, msg.raw, ['\\Draft', '\\Seen']);
    return { saved_to: drafts, to: msg.to, cc: msg.cc, subject: msg.subject, attachments: msg.attachments };
  });
}

export async function sendMail(input) {
  return withClient(async (client) => {
    const msg = await buildMessage(client, input);
    await smtpTransport().sendMail({
      envelope: { from: bareAddress(fromAddress()), to: [...msg.to, ...msg.cc, ...msg.bcc].map(bareAddress) },
      raw: msg.raw,
    });
    const result = { sent: true, to: msg.to, cc: msg.cc, bcc: msg.bcc, subject: msg.subject, attachments: msg.attachments };
    // It has gone; the rest is bookkeeping, so a failure here is reported,
    // never thrown (throwing would invite a second, duplicate send).
    try {
      const sent = await resolveFolder(client, 'sent');
      await client.append(sent, msg.raw, ['\\Seen']);
      result.copy_saved_to = sent;
    } catch (e) {
      result.warning = `Sent, but the copy could not be saved in the Sent folder: ${e.message}`;
    }
    if (msg.repliedTo) {
      try {
        const lock = await client.getMailboxLock(msg.repliedTo.path);
        try {
          await client.messageFlagsAdd(String(msg.repliedTo.uid), ['\\Answered'], { uid: true });
        } finally {
          lock.release();
        }
      } catch {
        // Only the "replied" arrow in mail apps; not worth a warning.
      }
    }
    return result;
  });
}

// For the connector's check page: logs in and counts the inbox.
export async function checkMailbox() {
  const s = imapSettings();
  return withClient(async (client) => {
    const status = await client.status('INBOX', { messages: true, unseen: true });
    const folders = await client.list();
    return {
      ok: true,
      mailbox: s.user,
      server: `${s.host}:${s.port}`,
      sends_as: fromAddress(),
      inbox_messages: status.messages,
      inbox_unread: status.unseen,
      sent_folder: (() => { try { return pickFolder(folders, 'sent'); } catch { return null; } })(),
      drafts_folder: (() => { try { return pickFolder(folders, 'drafts'); } catch { return null; } })(),
    };
  });
}
