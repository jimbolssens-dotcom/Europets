// app/api/accounting/app-costs/pdf/route.js
// GET ?month=YYYY-MM -> the month's app-cost statement as a PDF.
import { statementPdf } from '@/lib/appCostStatementServer';
import { previousMonth } from '@/lib/appCostStatement';

export const dynamic = 'force-dynamic';

export async function GET(request) {
  const month = new URL(request.url).searchParams.get('month') || previousMonth();
  if (!/^\d{4}-\d{2}$/.test(month)) return new Response('month must be YYYY-MM', { status: 400 });
  try {
    const { pdf } = await statementPdf(month);
    return new Response(Buffer.from(pdf), {
      headers: {
        'Content-Type': 'application/pdf',
        'Content-Disposition': `inline; filename="Europets-app-costs-${month}.pdf"`,
      },
    });
  } catch (err) {
    return new Response(err.message, { status: 500 });
  }
}
