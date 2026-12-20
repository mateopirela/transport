import { financeToday, logisticsFinanceCopy, resolveFinancePeriod } from '@transport/shared';
import { notFound } from 'next/navigation';
import type { NextRequest } from 'next/server';

import { financeSheets } from '@/lib/logistics/finance-export';
import { loadFinanceReport } from '@/lib/logistics/finance-report';
import { financeKindFilter, firstParam } from '@/lib/logistics/finance-url';
import { logisticsContext } from '@/lib/logistics/context';
import { buildXlsx, XLSX_MIME } from '@/lib/logistics/xlsx';
import { paths } from '@/lib/routing';

/**
 * The Excel file of Finanzas for a period (L11): the principal's alone. The
 * access check is the screen's; the figures come from the functions of L10,
 * which answer only the principal (and the admin), so a request that gets
 * past this route by mistake still reads nothing. Private financial data:
 * never cached.
 */
export async function GET(request: NextRequest) {
  const { supabase, access } = await logisticsContext(paths.logisticsFinance, ['finance']);
  if (!access.principal) notFound();
  const params = request.nextUrl.searchParams;
  const today = financeToday();
  const period = resolveFinancePeriod(
    {
      anio: firstParam(params.get('anio') ?? undefined),
      mes: firstParam(params.get('mes') ?? undefined),
    },
    today,
  );
  const client = firstParam(params.get('cliente') ?? undefined) ?? null;
  const kind = financeKindFilter(firstParam(params.get('tipo') ?? undefined));
  const data = await loadFinanceReport(supabase, period, today, client, kind);
  const label = period.month === null ? String(period.year) : period.from.slice(0, 7);
  const bytes = buildXlsx(financeSheets(data));
  return new Response(Buffer.from(bytes), {
    headers: {
      'Content-Type': XLSX_MIME,
      'Content-Disposition': `attachment; filename="${logisticsFinanceCopy.export.fileName(label)}"`,
      'Cache-Control': 'private, no-store',
    },
  });
}
