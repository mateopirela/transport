import Link from 'next/link';
import { logisticsCopy } from '@transport/shared';

import { requireLogisticsFeature } from '@/lib/logistics/context';
import {
  getMarginOverrideRequests,
  getMarginSettings,
  getPayables,
  getReceivables,
} from '@/lib/logistics/finance';
import { getProfitReport } from '@/lib/logistics/reports';
import {
  MarginsPanel,
  PayablesPanel,
  ReceivablesPanel,
} from '@/components/logistics/finance-panels';
import { ReportsPanel } from '@/components/logistics/reports-panel';

export const dynamic = 'force-dynamic';

const SECTIONS = ['cobranza', 'pagos', 'margenes', 'reportes', 'presupuestos'] as const;
type Section = (typeof SECTIONS)[number];

const STATUS_FILTERS = ['todos', 'pendiente', 'vencido', 'pagado'] as const;
type StatusFilter = (typeof STATUS_FILTERS)[number];

const GROUPINGS = ['cliente', 'transportista', 'ruta', 'viaje'] as const;
type Grouping = (typeof GROUPINGS)[number];

type SearchParams = Record<string, string | string[] | undefined>;

function single(value: string | string[] | undefined): string | undefined {
  return Array.isArray(value) ? value[0] : value;
}

function pick<T extends string>(
  value: string | string[] | undefined,
  allowed: readonly T[],
  fallback: T,
): T {
  const v = single(value);
  return allowed.find((a) => a === v) ?? fallback;
}

function validDate(value: string | string[] | undefined): string | undefined {
  const v = single(value);
  return v && /^\d{4}-\d{2}-\d{2}$/.test(v) ? v : undefined;
}

export default async function FinanzasPage({
  searchParams,
}: {
  searchParams: Promise<SearchParams>;
}) {
  // Finance is exclusive to the logistics lead (JP); this redirects or throws otherwise.
  await requireLogisticsFeature('finance_view');

  const copy = logisticsCopy.finance;
  const params = await searchParams;

  const section: Section = pick(params.seccion, SECTIONS, 'cobranza');
  const status: StatusFilter = pick(params.estado, STATUS_FILTERS, 'todos');
  const grouping: Grouping = pick(params.agrupar, GROUPINGS, 'cliente');
  const from = validDate(params.desde);
  const to = validDate(params.hasta);

  const statusFilter = status === 'todos' ? undefined : status;

  const content = await renderSection(section, { statusFilter, grouping, from, to });

  return (
    <div className="space-y-6">
      <header className="space-y-1">
        <h1 className="text-2xl font-semibold">{copy.title}</h1>
        <p className="text-sm text-muted-foreground">{copy.subtitle}</p>
      </header>

      <nav aria-label={copy.sectionsLabel} className="flex flex-wrap gap-2">
        {SECTIONS.map((s) => (
          <Link
            key={s}
            href={`/logistica/finanzas?seccion=${s}`}
            aria-current={s === section ? 'page' : undefined}
            className={
              s === section
                ? 'rounded-md bg-primary px-3 py-1.5 text-sm font-medium text-primary-foreground'
                : 'rounded-md border px-3 py-1.5 text-sm hover:bg-muted'
            }
          >
            {copy.sections[s]}
          </Link>
        ))}
      </nav>

      {(section === 'cobranza' || section === 'pagos') && (
        <form method="get" className="flex flex-wrap items-end gap-3" aria-label={copy.filtersLabel}>
          <input type="hidden" name="seccion" value={section} />
          <label className="flex flex-col gap-1 text-sm">
            {copy.filters.status}
            <select
              name="estado"
              defaultValue={status}
              className="rounded-md border bg-background px-2 py-1.5"
            >
              {STATUS_FILTERS.map((s) => (
                <option key={s} value={s}>
                  {copy.filters.statusOptions[s]}
                </option>
              ))}
            </select>
          </label>
          <button type="submit" className="rounded-md border px-3 py-1.5 text-sm hover:bg-muted">
            {copy.filters.apply}
          </button>
        </form>
      )}

      {section === 'reportes' && (
        <form method="get" className="flex flex-wrap items-end gap-3" aria-label={copy.filtersLabel}>
          <input type="hidden" name="seccion" value="reportes" />
          <label className="flex flex-col gap-1 text-sm">
            {copy.filters.from}
            <input
              type="date"
              name="desde"
              defaultValue={from}
              className="rounded-md border bg-background px-2 py-1.5"
            />
          </label>
          <label className="flex flex-col gap-1 text-sm">
            {copy.filters.to}
            <input
              type="date"
              name="hasta"
              defaultValue={to}
              className="rounded-md border bg-background px-2 py-1.5"
            />
          </label>
          <label className="flex flex-col gap-1 text-sm">
            {copy.filters.groupBy}
            <select
              name="agrupar"
              defaultValue={grouping}
              className="rounded-md border bg-background px-2 py-1.5"
            >
              {GROUPINGS.map((g) => (
                <option key={g} value={g}>
                  {copy.filters.groupOptions[g]}
                </option>
              ))}
            </select>
          </label>
          <button type="submit" className="rounded-md border px-3 py-1.5 text-sm hover:bg-muted">
            {copy.filters.apply}
          </button>
        </form>
      )}

      <section aria-live="polite">{content}</section>
    </div>
  );
}

async function renderSection(
  section: Section,
  opts: {
    statusFilter: Exclude<StatusFilter, 'todos'> | undefined;
    grouping: Grouping;
    from: string | undefined;
    to: string | undefined;
  },
) {
  const copy = logisticsCopy.finance;

  switch (section) {
    case 'cobranza': {
      const receivables = await getReceivables({ status: opts.statusFilter });
      return <ReceivablesPanel receivables={receivables} />;
    }
    case 'pagos': {
      const payables = await getPayables({ status: opts.statusFilter });
      return <PayablesPanel payables={payables} />;
    }
    case 'margenes': {
      const [settings, requests] = await Promise.all([
        getMarginSettings(),
        getMarginOverrideRequests({ status: 'pendiente' }),
      ]);
      return <MarginsPanel settings={settings} requests={requests} />;
    }
    case 'reportes': {
      const report = await getProfitReport({
        groupBy: opts.grouping,
        from: opts.from,
        to: opts.to,
      });
      return <ReportsPanel report={report} groupBy={opts.grouping} />;
    }
    case 'presupuestos':
    default:
      return (
        <div className="rounded-md border border-dashed p-6 text-sm text-muted-foreground">
          {copy.budgets.pending}
        </div>
      );
  }
}