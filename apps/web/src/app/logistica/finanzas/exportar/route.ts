import { financeToday, logisticsFinanceCopy, resolveFinancePeriod } from '@transport/shared';
import type { NextRequest } from 'next/server';

import { financeCsv, financeSheets } from '@/lib/logistics/finance-export';
import { loadFinanceReport } from '@/lib/logistics/finance-report';
import { financeKindFilter, firstParam } from '@/lib/logistics/finance-url';
import { logisticsContext } from '@/lib/logistics/context';
import { buildXlsx, XLSX_MIME } from '@/lib/logistics/xlsx';
import { paths } from '@/lib/routing';

const EXPORT_FORMATS = ['xlsx', 'csv'] as const;
type ExportFormat = (typeof EXPORT_FORMATS)[number];

function exportFormat(value: string | null): ExportFormat | null {
  if (value === null || value === '') return 'xlsx';
  const lower = value.toLowerCase();
  return (EXPORT_FORMATS as readonly string[]).includes(lower) ? (lower as ExportFormat) : null;
}

/**
 * The export of Finanzas for a period (L11), as Excel (`format=xlsx`, the
 * default) or CSV (`format=csv`, UTF-8 with BOM, which Google Sheets imports
 * directly). For who sees Finanzas (M1b: the principal, or `finance.view`).
 * The access check is the screen's; the figures come from functions that ask
 * for the same, so a request that gets past this route by mistake still reads
 * nothing. The file is always a private download that requires the session:
 * no open URL that Google Sheets could read is published. Private financial
 * data: never cached.
 */
export async function GET(request: NextRequest) {
  const { supabase } = await logisticsContext(paths.logisticsFinance, ['finance']);
  const params = request.nextUrl.searchParams;
  const format = exportFormat(params.get('format'));
  if (format === null) {
    return new Response('Unsupported format', {
      status: 400,
      headers: { 'Cache-Control': 'private, no-store' },
    });
  }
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
  const xlsxName = logisticsFinanceCopy.export.fileName(label);
  if (format === 'csv') {
    const csvName = xlsxName.replace(/\.xlsx$/i, '') + '.csv';
    return new Response(financeCsv(data), {
      headers: {
        'Content-Type': 'text/csv; charset=utf-8',
        'Content-Disposition': `attachment; filename="${csvName}"`,
        'Cache-Control': 'private, no-store',
        'X-Content-Type-Options': 'nosniff',
      },
    });
  }
  const bytes = buildXlsx(financeSheets(data));
  return new Response(Buffer.from(bytes), {
    headers: {
      'Content-Type': XLSX_MIME,
      'Content-Disposition': `attachment; filename="${xlsxName}"`,
      'Cache-Control': 'private, no-store',
      'X-Content-Type-Options': 'nosniff',
    },
  });
}
