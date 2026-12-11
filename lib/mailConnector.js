// lib/mailConnector.js
// The Claude mail connector: a small MCP server (Model Context Protocol,
// what claude.ai custom connectors speak) over the clinic mailbox in
// lib/mailbox.js. Served by app/api/mail-connector/[key]/route.js.
//
// Stateless "Streamable HTTP": each POST carries one JSON-RPC message and
// gets one JSON reply, so it runs as an ordinary Vercel function and costs
// nothing while nobody is asking it anything.
//
// Sending is its own tool (mail_send), marked destructive so Claude asks
// before every send; drafting (mail_save_draft) only puts the email in the
// Drafts folder for a person to look at.

import * as realMailbox from './mailbox.js';

export const SERVER_INFO = { name: 'europets-mail', title: 'Europets clinic mail (info@epc.vet)', version: '1.0.0' };
const SUPPORTED_VERSIONS = ['2025-11-25', '2025-06-18', '2025-03-26', '2024-11-05'];

const INSTRUCTIONS = [
  "The Europets Pet Clinic mailbox, info@epc.vet (mail to europetshospital@hotmail.com is forwarded into it).",
  'Find messages with mail_search, then open one with mail_read using its uid and folder.',
  'To answer someone, save a draft with mail_save_draft unless the user has clearly asked for it to be sent; mail_send sends immediately from info@epc.vet and cannot be undone.',
  'Never use long dashes in an email; write as the clinic, plainly and warmly.',
].join(' ');

const folderProp = {
  type: 'string',
  description: 'Folder to look in: "inbox" (default), "sent", "drafts", "trash", "junk", or an exact path from mail_list_folders.',
};
const composeProps = {
  to: { type: 'string', description: 'Recipient address(es), comma separated. Can be left out when replying (goes back to the sender).' },
  cc: { type: 'string', description: 'Cc address(es), comma separated.' },
  subject: { type: 'string', description: 'Subject. Left out when replying, it becomes "Re: <original subject>".' },
  text: { type: 'string', description: 'The email body as plain text, written as the clinic.' },
  reply_to_uid: { type: 'integer', description: 'uid of the message being answered, so the reply stays in the same conversation.' },
  reply_folder: { type: 'string', description: 'Folder of the message being answered (default inbox).' },
  quote_original: { type: 'boolean', description: 'Quote the original message under the reply (default true).' },
  attachments: {
    type: 'array',
    description: 'Attachments to include, taken from messages already in the mailbox (see mail_read).',
    items: {
      type: 'object',
      properties: { uid: { type: 'integer' }, folder: { type: 'string' }, index: { type: 'integer' } },
      required: ['uid', 'index'],
    },
  },
};

export const TOOLS = [
  {
    name: 'mail_search',
    title: 'Search clinic email',
    description:
      'Search the clinic mailbox, newest first. All filters are optional and combine; with none it lists the latest messages. Returns uid, folder, date, from, to, subject and whether each is unread.',
    inputSchema: {
      type: 'object',
      properties: {
        query: { type: 'string', description: 'Words anywhere in the message (headers or body).' },
        from: { type: 'string', description: 'Sender address or name contains this.' },
        to: { type: 'string', description: 'Recipient address or name contains this.' },
        subject: { type: 'string', description: 'Subject contains this.' },
        since: { type: 'string', description: 'On or after this date, YYYY-MM-DD.' },
        before: { type: 'string', description: 'Before this date, YYYY-MM-DD.' },
        unread: { type: 'boolean', description: 'Only unread messages.' },
        folder: folderProp,
        limit: { type: 'integer', description: 'How many to return, 1 to 100 (default 20).' },
      },
    },
    annotations: { readOnlyHint: true, openWorldHint: false },
  },
  {
    name: 'mail_read',
    title: 'Read an email',
    description: 'Open one message in full: headers, body text and its list of attachments. Does not mark it as read.',
    inputSchema: {
      type: 'object',
      properties: { uid: { type: 'integer', description: 'From mail_search.' }, folder: folderProp },
      required: ['uid'],
    },
    annotations: { readOnlyHint: true, openWorldHint: false },
  },
  {
    name: 'mail_get_attachment',
    title: 'Open an attachment',
    description: 'Open one attachment of a message (index from mail_read): images are shown, text is returned as text, PDFs and other files as a file.',
    inputSchema: {
      type: 'object',
      properties: { uid: { type: 'integer' }, folder: folderProp, index: { type: 'integer' } },
      required: ['uid', 'index'],
    },
    annotations: { readOnlyHint: true, openWorldHint: false },
  },
  {
    name: 'mail_list_folders',
    title: 'List mail folders',
    description: 'Every folder in the mailbox with its message and unread counts.',
    inputSchema: { type: 'object', properties: {} },
    annotations: { readOnlyHint: true, openWorldHint: false },
  },
  {
    name: 'mail_save_draft',
    title: 'Save an email as a draft',
    description:
      'Write an email or a reply and save it in the Drafts folder of info@epc.vet, without sending it. Staff see it in their mail app and can send it from there.',
    inputSchema: { type: 'object', properties: composeProps, required: ['text'] },
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false },
  },
  {
    name: 'mail_send',
    title: 'Send an email',
    description:
      'Send an email or a reply from info@epc.vet right now, and keep a copy in the Sent folder. This cannot be undone: only use it when the user has asked for this email to be sent.',
    inputSchema: {
      type: 'object',
      properties: { ...composeProps, bcc: { type: 'string', description: 'Bcc address(es), comma separated.' } },
      required: ['text'],
    },
    annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: false, openWorldHint: true },
  },
];

function json(value) {
  return { content: [{ type: 'text', text: JSON.stringify(value, null, 2) }] };
}

async function attachmentContent(att) {
  const b64 = Buffer.from(att.content).toString('base64');
  const type = att.content_type || 'application/octet-stream';
  if (type.startsWith('image/')) {
    return { content: [{ type: 'text', text: att.filename }, { type: 'image', data: b64, mimeType: type }] };
  }
  if (type.startsWith('text/') || type === 'application/json') {
    return { content: [{ type: 'text', text: `${att.filename}\n\n${Buffer.from(att.content).toString('utf8').slice(0, 100000)}` }] };
  }
  return {
    content: [
      { type: 'text', text: att.filename },
      { type: 'resource', resource: { uri: `mail-attachment:///${encodeURIComponent(att.filename)}`, mimeType: type, blob: b64 } },
    ],
  };
}

export async function callTool(name, args = {}, mailbox = realMailbox) {
  switch (name) {
    case 'mail_search':
      return json(await mailbox.searchMail(args));
    case 'mail_read':
      return json(await mailbox.readMail(args));
    case 'mail_get_attachment':
      return attachmentContent(await mailbox.getAttachment(args));
    case 'mail_list_folders':
      return json(await mailbox.listFolders());
    case 'mail_save_draft':
      return json(await mailbox.saveDraft(args));
    case 'mail_send':
      return json(await mailbox.sendMail(args));
    default:
      return null;
  }
}

function rpcError(id, code, message) {
  return { jsonrpc: '2.0', id: id ?? null, error: { code, message } };
}

// One JSON-RPC message in, one reply out (null for a notification, which
// gets no reply).
export async function handleMessage(msg, mailbox = realMailbox) {
  if (!msg || msg.jsonrpc !== '2.0' || typeof msg.method !== 'string') {
    return rpcError(msg?.id, -32600, 'Invalid request');
  }
  const isNotification = msg.id === undefined || msg.id === null;
  if (isNotification) return null;
  const { id, method, params = {} } = msg;

  switch (method) {
    case 'initialize': {
      const asked = params.protocolVersion;
      return {
        jsonrpc: '2.0',
        id,
        result: {
          protocolVersion: SUPPORTED_VERSIONS.includes(asked) ? asked : SUPPORTED_VERSIONS[0],
          capabilities: { tools: { listChanged: false } },
          serverInfo: SERVER_INFO,
          instructions: INSTRUCTIONS,
        },
      };
    }
    case 'ping':
      return { jsonrpc: '2.0', id, result: {} };
    case 'tools/list':
      return { jsonrpc: '2.0', id, result: { tools: TOOLS } };
    case 'tools/call': {
      try {
        const result = await callTool(params.name, params.arguments || {}, mailbox);
        if (!result) return rpcError(id, -32602, `Unknown tool: ${params.name}`);
        return { jsonrpc: '2.0', id, result };
      } catch (e) {
        // A tool that fails tells Claude why, so it can fix the call or
        // tell the user, instead of a protocol error it can't read.
        return { jsonrpc: '2.0', id, result: { content: [{ type: 'text', text: `Error: ${e.message}` }], isError: true } };
      }
    }
    case 'resources/list':
      return { jsonrpc: '2.0', id, result: { resources: [] } };
    case 'prompts/list':
      return { jsonrpc: '2.0', id, result: { prompts: [] } };
    default:
      return rpcError(id, -32601, `Method not found: ${method}`);
  }
}

// The connector's address carries its own secret key (claude.ai custom
// connectors take a URL). Compared as hashes so the check takes the same
// time however much of the key is right.
export async function keyMatches(given, expected) {
  if (!given || !expected) return false;
  const { createHash, timingSafeEqual } = await import('node:crypto');
  const a = createHash('sha256').update(String(given)).digest();
  const b = createHash('sha256').update(String(expected)).digest();
  return timingSafeEqual(a, b);
}
