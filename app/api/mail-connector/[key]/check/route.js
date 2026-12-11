// app/api/mail-connector/[key]/check/route.js
// Open in a browser to see whether the mail connector can log into the
// mailbox: which address, which server, how many messages and where Sent
// and Drafts are. Same key as the connector itself (see ../route.js).

import { NextResponse } from 'next/server';
import { keyMatches } from '@/lib/mailConnector';
import { checkMailbox } from '@/lib/mailbox';

export const runtime = 'nodejs';
export const maxDuration = 60;
export const dynamic = 'force-dynamic';

export async function GET(request, { params }) {
  if (!(await keyMatches(params.key, process.env.MAIL_CONNECTOR_KEY))) {
    return new NextResponse('Not found', { status: 404 });
  }
  try {
    return NextResponse.json(await checkMailbox());
  } catch (e) {
    return NextResponse.json({ ok: false, error: e.message, code: e.code || e.responseStatus || undefined }, { status: 502 });
  }
}
