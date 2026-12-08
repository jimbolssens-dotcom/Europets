// app/api/clients/[id]/donations-pdf/route.js
// GET -> the client's Payments & Donations statement: every payment made
// through their personal payment link, with who paid and where it went
// (lib/donationStatementPdf.js). Staff only: it names supporters.
import { NextResponse } from 'next/server';
import { supabaseAdmin } from '@/lib/supabaseAdmin';
import { allocatedByDonation } from '@/lib/donationAllocations';
import { buildDonationStatementPdf } from '@/lib/donationStatementPdf';

export const dynamic = 'force-dynamic';
export const maxDuration = 60;

export async function GET(request, { params }) {
  const [{ data: client }, { data: clinic }, { data: donations, error }] = await Promise.all([
    supabaseAdmin.from('clients').select('id, full_name, client_number').eq('id', params.id).maybeSingle(),
    supabaseAdmin.from('clinic_settings').select('legal_name, phone, email').eq('id', true).maybeSingle(),
    supabaseAdmin.from('donations').select('id, donation_number, donor_name, amount, received_at, created_at').eq('client_id', params.id),
  ]);
  if (!client) return NextResponse.json({ error: 'client not found' }, { status: 404 });
  if (error) return NextResponse.json({ error: error.message }, { status: 500 });
  const { data: allocated, error: allocError } = await allocatedByDonation((donations || []).map((d) => d.id));
  if (allocError) return NextResponse.json({ error: allocError.message }, { status: 500 });
  const bytes = await buildDonationStatementPdf({ client, clinic, donations: donations || [], allocated: allocated || {} });
  const name = `Payments-donations-${client.client_number || 'client'}.pdf`;
  return new NextResponse(Buffer.from(bytes), { headers: { 'Content-Type': 'application/pdf', 'Content-Disposition': `inline; filename="${name}"`, 'Cache-Control': 'no-store' } });
}
