import test from 'node:test';
import assert from 'node:assert/strict';
import { handleMessage, keyMatches, TOOLS } from '../lib/mailConnector.js';
import { pickFolder, searchCriteria, imapSettings, fromAddress, checkAddresses } from '../lib/mailbox.js';

const rpc = (method, params, id = 1) => ({ jsonrpc: '2.0', id, method, params });

test('claude.ai gets the version it asked for, and the tools', async () => {
  const init = await handleMessage(rpc('initialize', { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'claude-ai' } }));
  assert.equal(init.result.protocolVersion, '2025-06-18');
  assert.ok(init.result.capabilities.tools);
  assert.match(init.result.instructions, /info@epc\.vet/);
  const unknown = await handleMessage(rpc('initialize', { protocolVersion: '1999-01-01' }));
  assert.equal(unknown.result.protocolVersion, '2025-11-25');

  assert.equal(await handleMessage({ jsonrpc: '2.0', method: 'notifications/initialized' }), null);
  const list = await handleMessage(rpc('tools/list'));
  assert.deepEqual(list.result.tools.map((t) => t.name), TOOLS.map((t) => t.name));
});

test('only sending is marked as needing care; reading is read-only', () => {
  const by = Object.fromEntries(TOOLS.map((t) => [t.name, t.annotations]));
  assert.equal(by.mail_send.destructiveHint, true);
  assert.equal(by.mail_save_draft.destructiveHint, false);
  for (const n of ['mail_search', 'mail_read', 'mail_get_attachment', 'mail_list_folders']) assert.equal(by[n].readOnlyHint, true);
});

test('a tool that fails tells Claude why instead of breaking the call', async () => {
  const mailbox = { searchMail: async () => { throw new Error('Login failed'); } };
  const r = await handleMessage(rpc('tools/call', { name: 'mail_search', arguments: {} }), mailbox);
  assert.equal(r.result.isError, true);
  assert.match(r.result.content[0].text, /Login failed/);
  const nope = await handleMessage(rpc('tools/call', { name: 'mail_delete_everything', arguments: {} }), mailbox);
  assert.equal(nope.error.code, -32602);
  assert.equal((await handleMessage(rpc('bogus'))).error.code, -32601);
});

test('tool calls reach the mailbox with their arguments', async () => {
  let got;
  const mailbox = { readMail: async (a) => { got = a; return { uid: 7, subject: 'Luna bloods' }; } };
  const r = await handleMessage(rpc('tools/call', { name: 'mail_read', arguments: { uid: 7, folder: 'sent' } }), mailbox);
  assert.deepEqual(got, { uid: 7, folder: 'sent' });
  assert.match(r.result.content[0].text, /Luna bloods/);
});

test('attachments come back as an image, text or a file', async () => {
  const att = (content_type, content) => ({ getAttachment: async () => ({ filename: 'f', content_type, content: Buffer.from(content) }) });
  const call = (mb) => handleMessage(rpc('tools/call', { name: 'mail_get_attachment', arguments: { uid: 1, index: 0 } }), mb);
  assert.equal((await call(att('image/jpeg', 'x'))).result.content[1].type, 'image');
  assert.match((await call(att('text/plain', 'hello'))).result.content[0].text, /hello/);
  assert.equal((await call(att('application/pdf', '%PDF'))).result.content[1].resource.mimeType, 'application/pdf');
});

test('only the exact key opens the connector', async () => {
  assert.equal(await keyMatches('abc123', 'abc123'), true);
  assert.equal(await keyMatches('abc12', 'abc123'), false);
  assert.equal(await keyMatches('anything', undefined), false);
  assert.equal(await keyMatches(undefined, 'abc123'), false);
});

test('Sent and Drafts are found however the server names them', () => {
  const cpanel = [
    { path: 'INBOX', name: 'INBOX' },
    { path: 'INBOX.Sent', name: 'Sent' },
    { path: 'INBOX.Drafts', name: 'Drafts' },
  ];
  assert.equal(pickFolder(cpanel, 'sent'), 'INBOX.Sent');
  assert.equal(pickFolder(cpanel, 'Drafts'), 'INBOX.Drafts');
  assert.equal(pickFolder([{ path: 'Sent Items', name: 'Sent Items', specialUse: '\\Sent' }], 'sent'), 'Sent Items');
  assert.equal(pickFolder(cpanel, undefined), 'INBOX');
  assert.equal(pickFolder(cpanel, 'inbox.sent'), 'INBOX.Sent');
  assert.throws(() => pickFolder(cpanel, 'Clients 2025'), /No folder called/);
});

test('search filters turn into one IMAP search', () => {
  assert.deepEqual(searchCriteria({}), { all: true });
  const c = searchCriteria({ from: 'smith', since: '2026-12-01', unread: true, query: 'vaccination' });
  assert.equal(c.from, 'smith');
  assert.equal(c.text, 'vaccination');
  assert.equal(c.seen, false);
  assert.equal(c.since.toISOString().slice(0, 10), '2026-12-01');
  assert.throws(() => searchCriteria({ since: 'last week' }), /date like/);
});

test('IMAP uses the SMTP login unless told otherwise', () => {
  const env = { SMTP_HOST: 'mail.epc.vet', SMTP_USER: 'info@epc.vet', SMTP_PASSWORD: 'p' };
  assert.deepEqual(imapSettings(env), { host: 'mail.epc.vet', port: 993, secure: true, user: 'info@epc.vet', pass: 'p' });
  assert.equal(imapSettings({ ...env, IMAP_HOST: 'imap.x', IMAP_PORT: '143' }).secure, false);
  assert.equal(fromAddress(env), 'info@epc.vet');
  assert.equal(fromAddress({ ...env, SMTP_FROM: 'Europets <info@epc.vet>' }), 'Europets <info@epc.vet>');
});

test('a typo in an address is caught before anything is sent', () => {
  checkAddresses(['owner@gmail.com', 'Sara Ali <sara@hotmail.com>'], 'to');
  assert.throws(() => checkAddresses(['owner@gmail'], 'to'), /not an email address/);
  assert.throws(() => checkAddresses(['owner gmail.com'], 'cc'), /in cc/);
});
