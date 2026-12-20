import {
  FINANCE_EXPENSE_KINDS,
  financeMonthName,
  logisticsFinanceCopy,
  type FinancePeriod,
} from '@transport/shared';
import Link from 'next/link';

import { buttonVariants, Button } from '@/components/ui/button';
import { Field } from '@/components/ui/field';
import { Segmented } from '@/components/ui/segmented';
import { Select } from '@/components/ui/select';
import {
  FINANCE_VIEWS,
  financeHref,
  financeViewParam,
  type FinanceView,
} from '@/lib/logistics/finance-url';
import { paths } from '@/lib/routing';

const c = logisticsFinanceCopy;

/** The bar of views of Finanzas: links, so each view has its own address. */
export function FinanceViewBar({
  view,
  link,
}: {
  view: FinanceView;
  /** The filters to keep when changing view. */
  link: { year?: string | undefined; month?: string | undefined; client?: string | undefined };
}) {
  return (
    <Segmented
      label={c.views.label}
      value={view}
      items={FINANCE_VIEWS.map((item) => ({
        value: item,
        label: c.views[item],
        href: financeHref({
          view: item,
          ...link,
          client: item === 'profitability' || item === 'reports' ? link.client : undefined,
        }),
      }))}
      className="mb-6"
    />
  );
}

/**
 * The filters of a view as a plain GET form (no script needed): the year, the
 * month, and, where they apply, the client and the type of expense. "Filtrar"
 * is a secondary button: a filter is not the action of the screen.
 */
export function FinanceFilters({
  view,
  period,
  currentYear,
  showClient,
  clients,
  client,
  showKind,
  kind,
}: {
  view: FinanceView;
  period: FinancePeriod;
  currentYear: number;
  showClient: boolean;
  clients: readonly string[];
  client: string | undefined;
  showKind: boolean;
  kind: string | undefined;
}) {
  const f = c.filters;
  const years = Array.from({ length: 5 }, (_, index) => currentYear - index);
  if (!years.includes(period.year)) years.push(period.year);
  years.sort((a, b) => b - a);
  const clientOptions = client && !clients.includes(client) ? [client, ...clients] : clients;
  return (
    <form
      method="get"
      action={paths.logisticsFinance}
      aria-label={f.label}
      className="mb-6 flex flex-wrap items-end gap-3"
    >
      {view !== 'panel' && <input type="hidden" name="vista" value={financeViewParam(view)} />}
      <Field label={f.year} htmlFor="finance-year" className="w-28">
        <Select id="finance-year" name="anio" defaultValue={String(period.year)}>
          {years.map((year) => (
            <option key={year} value={year}>
              {year}
            </option>
          ))}
        </Select>
      </Field>
      <Field label={f.month} htmlFor="finance-month" className="w-44">
        <Select
          id="finance-month"
          name="mes"
          defaultValue={period.month === null ? 'todo' : String(period.month)}
        >
          <option value="todo">{f.allYear}</option>
          {Array.from({ length: 12 }, (_, index) => (
            <option key={index + 1} value={index + 1}>
              {financeMonthName(index + 1)}
            </option>
          ))}
        </Select>
      </Field>
      {showClient && (
        <Field label={f.client} htmlFor="finance-client" className="w-56">
          <Select id="finance-client" name="cliente" defaultValue={client ?? ''}>
            <option value="">{f.allClients}</option>
            {clientOptions.map((name) => (
              <option key={name} value={name}>
                {name}
              </option>
            ))}
          </Select>
        </Field>
      )}
      {showKind && (
        <Field label={f.kind} htmlFor="finance-kind" className="w-52">
          <Select id="finance-kind" name="tipo" defaultValue={kind ?? ''}>
            <option value="">{f.allKinds}</option>
            {[...FINANCE_EXPENSE_KINDS, 'fixed_payment' as const].map((item) => (
              <option key={item} value={item}>
                {c.kinds[item]}
              </option>
            ))}
          </Select>
        </Field>
      )}
      <Button type="submit" variant="secondary">
        {f.apply}
      </Button>
      <Link href={financeHref({ view })} className={buttonVariants({ variant: 'plain' })}>
        {f.clear}
      </Link>
    </form>
  );
}
