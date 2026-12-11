// app/api/mail-connector/[key]/route.js
// The Claude mail connector (lib/mailConnector.js over lib/mailbox.js):
// lets Claude search, read, draft and send the clinic's own email at
// info@epc.vet. Added once at claude.ai > Settings > Connectors as a
// custom connector with this URL, the [key] being MAIL_CONNECTOR_KEY.
//
// Public in middleware.js (claude.ai can't carry a staff cookie); the key
// in the path is the lock instead. A wrong or missing key gets a plain
// 404, the same as a page that doesn't exist, so the address can't be
// probed.

import { NextResponse } from 'next/server';
import { handleMessage, keyMatches } from '@/lib/mailConnector';

export const runtime = 'nodejs';
export const maxDuration = 60;
export const dynamic = 'force-dynamic';

const notFound = () => new NextResponse('Not found', { status: 404 });

export async function POST(request, { params }) {
  if (!(await keyMatches(params.key, process.env.MAIL_CONNECTOR_KEY))) return notFound();

  let body;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ jsonrpc: '2.0', id: null, error: { code: -32700, message: 'Parse error' } }, { status: 400 });
  }

  if (Array.isArray(body)) {
    const replies = (await Promise.all(body.map((m) => handleMessage(m)))).filter(Boolean);
    return replies.length ? NextResponse.json(replies) : new NextResponse(null, { status: 202 });
  }
  const reply = await handleMessage(body);
  return reply ? NextResponse.json(reply) : new NextResponse(null, { status: 202 });
}

// No server-sent event stream: every reply comes back on its own POST.
export async function GET(request, { params }) {
  if (!(await keyMatches(params.key, process.env.MAIL_CONNECTOR_KEY))) return notFound();
  return new NextResponse('Method not allowed', { status: 405, headers: { Allow: 'POST' } });
}

export async function DELETE(request, { params }) {
  if (!(await keyMatches(params.key, process.env.MAIL_CONNECTOR_KEY))) return notFound();
  return new NextResponse('Method not allowed', { status: 405, headers: { Allow: 'POST' } });
}
