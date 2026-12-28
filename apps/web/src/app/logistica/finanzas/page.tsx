import {
  filterTripsByClient,
  financeToday,
  logisticsFinanceCopy,
  resolveFinancePeriod,
} from '@transport/shared';
import { Download } from 'lucide-react';
import type { Metadata } from 'next';

import { FinanceCsvFiles } from '@/components/logistics/finance-csv';
import { FinanceFilters, FinanceViewBar } from '@/components/logistics/finance-filters';
import {
  BudgetView,
  ExpensesView,
  PanelView,
  ProfitabilityView,
  ReportsView,
} from '@/components/logistics/finance-views';
import { MovementsView } from '@/components/logistics/movements-view';
import { PaymentsView } from '@/components/logistics/payments-view';
import { buttonVariants } from '@/components/ui/button';
import { PageHeader } from '@/components/ui/page-header';
import { financeAccess } from '@/lib/logistics/access';
import { logisticsContext } from '@/lib/logistics/context';
import { fetchTripMargins } from '@/lib/logistics/finance';
import {
  financeFileHref,
  financeKindFilter,
  financeViewFromParam,
  firstParam,
  validYearParam,
} from '@/lib/logistics/finance-url';
import { parsePage } from '@/lib/pagination';
import { paths } from '@/lib/routing';

const c = logisticsFinanceCopy;

export const metadata: Metadata = { title: c.title };

/**
 * Finanzas (L11, M1b): the principal's, and of the employees he gives
 * `finance.view`. A panel, the collections and payments (M1b), the payments to
 * authorize (M1), the costs, the budget, the profit of each trip and the
 * reports, with a filter by year, month, client and type of expense, and the
 * files of what it shows (the Excel, and its tables as CSV, Y1). Recording,
 * writing costs and authorizing have their own keys. Postgres asks for each
 * one; the checks here only decide what to draw.
 */
export default async function LogisticsFinancePage({
  searchParams,
}: PageProps<'/logistica/finanzas'>) {
  const { supabase, access } = await logisticsContext(paths.logisticsFinance, ['finance']);
  const can = financeAccess(access);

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
  const hasForm = can.expenses && (view === 'expenses' || view === 'budget');
  // Collections, payments and authorizations have no period: no filters and no file.
  const hasPeriod = view !== 'payments' && view !== 'movements';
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
          !hasPeriod ? undefined : (
            <a
              href={financeFileHref(exportQuery)}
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
      {hasPeriod && (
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
      {hasPeriod && <FinanceCsvFiles filters={exportQuery} />}
      {view === 'movements' && (
        <MovementsView
          supabase={supabase}
          canRecord={can.record}
          canReverse={access.principal}
          search={firstParam(query.buscar)?.trim().slice(0, 100)}
          page={parsePage(query.pagina)}
          recordedPage={parsePage(query.hoja)}
          saved={firstParam(query.registrado) === '1'}
        />
      )}
      {view === 'payments' && <PaymentsView supabase={supabase} canAuthorize={can.authorize} />}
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
          canEdit={can.expenses}
        />
      )}
      {view === 'budget' && (
        <BudgetView supabase={supabase} period={period} today={today} canEdit={can.expenses} />
      )}
      {view === 'profitability' && <ProfitabilityView trips={trips} />}
      {view === 'reports' && <ReportsView supabase={supabase} period={period} trips={trips} />}
    </>
  );
}
