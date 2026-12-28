import { financeToday, logisticsFinanceCopy, resolveFinancePeriod } from '@transport/shared';
import type { NextRequest } from 'next/server';

import { CSV_MIME } from '@/lib/logistics/csv';
import { financeCsv, financeSheets } from '@/lib/logistics/finance-export';
import { loadFinanceReport } from '@/lib/logistics/finance-report';
import {
  financeCsvTable,
  financeKindFilter,
  firstParam,
  isTodayTable,
} from '@/lib/logistics/finance-url';
import { logisticsContext } from '@/lib/logistics/context';
import { buildXlsx, XLSX_MIME } from '@/lib/logistics/xlsx';
import { paths } from '@/lib/routing';

function attachment(body: BodyInit, type: string, fileName: string): Response {
  return new Response(body, {
    headers: {
      'Content-Type': type,
      'Content-Disposition': `attachment; filename="${fileName}"`,
      'Cache-Control': 'private, no-store',
    },
  });
}

/**
 * The files of Finanzas for a period: the Excel (L11) or, with `tabla`, one of
 * its tables as a CSV for Google Sheets (Y1). For who sees Finanzas
 * (M1b: the principal, or `finance.view`). The access check is the screen's; the
 * figures come from functions that ask for the same, so a request that gets
 * past this route by mistake still reads nothing. Private financial data:
 * never cached.
 */
export async function GET(request: NextRequest) {
  const { supabase } = await logisticsContext(paths.logisticsFinance, ['finance']);
  const params = request.nextUrl.searchParams;
  const tableParam = params.get('tabla');
  const table = tableParam === null ? null : financeCsvTable(tableParam);
  if (tableParam !== null && table === null) {
    return new Response(logisticsFinanceCopy.export.csv.unknown, {
      status: 404,
      headers: {
        'Content-Type': 'text/plain; charset=utf-8',
        'Cache-Control': 'private, no-store',
      },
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
  const names = logisticsFinanceCopy.export;
  if (table) {
    const file = names.csv.fileName(
      names.csv.files[table].fileName,
      isTodayTable(table) ? today : label,
    );
    return attachment(financeCsv(data, table), CSV_MIME, file);
  }
  return attachment(Buffer.from(buildXlsx(financeSheets(data))), XLSX_MIME, names.fileName(label));
}
