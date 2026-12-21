import {
  filterTripsByClient,
  financeToday,
  logisticsFinanceCopy,
  resolveFinancePeriod,
} from '@transport/shared';
import { Download } from 'lucide-react';
import type { Metadata } from 'next';
import { notFound } from 'next/navigation';

import { FinanceFilters, FinanceViewBar } from '@/components/logistics/finance-filters';
import {
  BudgetView,
  ExpensesView,
  PanelView,
  ProfitabilityView,
  ReportsView,
} from '@/components/logistics/finance-views';
import { PaymentsView } from '@/components/logistics/payments-view';
import { buttonVariants } from '@/components/ui/button';
import { PageHeader } from '@/components/ui/page-header';
import { logisticsContext } from '@/lib/logistics/context';
import { fetchTripMargins } from '@/lib/logistics/finance';
import {
  financeKindFilter,
  financeViewFromParam,
  firstParam,
  validYearParam,
} from '@/lib/logistics/finance-url';
import { paths } from '@/lib/routing';

const c = logisticsFinanceCopy;

export const metadata: Metadata = { title: c.title };

/**
 * Finanzas (L11, L-D2): the principal's alone. A panel, the payments to authorize (M1), the costs, the budget,
 * the profit of each trip and the reports, with a filter by year, month,
 * client and type of expense, and the Excel file of what it shows. Every
 * figure is a function or a table of L10 that answers only the principal; the
 * access check here only decides what to draw.
 */
export default async function LogisticsFinancePage({
  searchParams,
}: PageProps<'/logistica/finanzas'>) {
  const { supabase, access } = await logisticsContext(paths.logisticsFinance, ['finance']);
  // Not delegable (§1.1): an employee never opens it, whatever key they hold.
  if (!access.principal) notFound();

  const query = await searchParams;
  const today = financeToday();
  const currentYear = Number(today.slice(0, 4));
  const view = financeViewFromParam(firstParam(query.vista));
  const year = validYearParam(firstParam(query.anio), currentYear);
  const month = firstParam(query.mes);
  const client = firstParam(query.cliente);
  const kind = financeKindFilter(firstParam(query.tipo)) ?? undefined;
  const period = resolveFinancePeriod({ anio: year, mes: month }, today);

  const needsTrips = view === 'profitability' || view === 'reports';
  const allTrips = needsTrips ? await fetchTripMargins(supabase, period) : [];
  const clients = [...new Set(allTrips.map((trip) => trip.shipperName))].sort((a, b) =>
    a.localeCompare(b, 'es-MX'),
  );
  const trips = filterTripsByClient(allTrips, client ?? null);

  const exportQuery = new URLSearchParams({
    anio: String(period.year),
    mes: period.month === null ? 'todo' : String(period.month),
  });
  if (client && needsTrips) exportQuery.set('cliente', client);
  if (kind && view === 'expenses') exportQuery.set('tipo', kind);
  // One primary per screen: the cost and budget views have their own (Guardar).
  const hasForm = view === 'expenses' || view === 'budget';
  const context = {
    anio: String(period.year),
    mes: period.month === null ? 'todo' : String(period.month),
    tipo: kind,
  };

  return (
    <>
      <PageHeader
        title={c.title}
        description={c.description}
        action={
          // The payments to authorize have no period to export; their buttons are the screen's primaries.
          view === 'payments' ? undefined : (
            <a
              href={`${paths.logisticsFinance}/exportar?${exportQuery.toString()}`}
              download
              title={c.export.hint}
              className={buttonVariants({ variant: hasForm ? 'secondary' : 'primary' })}
            >
              <Download aria-hidden />
              {c.export.label}
            </a>
          )
        }
      />
      <FinanceViewBar
        view={view}
        link={{
          year: String(period.year),
          month: context.mes,
          client: needsTrips ? client : undefined,
        }}
      />
      {view !== 'payments' && (
        <FinanceFilters
          view={view}
          period={period}
          currentYear={currentYear}
          showClient={needsTrips}
          clients={clients}
          client={client}
          showKind={view === 'expenses'}
          kind={kind}
        />
      )}
      {view === 'payments' && <PaymentsView supabase={supabase} />}
      {view === 'panel' && <PanelView supabase={supabase} period={period} />}
      {view === 'expenses' && (
        <ExpensesView
          supabase={supabase}
          period={period}
          today={today}
          kind={kind}
          context={context}
          editExpense={firstParam(query.gasto)}
          editFixedCost={firstParam(query.costo)}
        />
      )}
      {view === 'budget' && <BudgetView supabase={supabase} period={period} today={today} />}
      {view === 'profitability' && <ProfitabilityView trips={trips} />}
      {view === 'reports' && <ReportsView supabase={supabase} period={period} trips={trips} />}
    </>
  );
}
