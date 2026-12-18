/**
 * Lógica financiera pura de Logística (sin I/O).
 *
 * Convenciones:
 * - Todos los montos son enteros en centavos de MXN (nunca flotantes).
 *   Los porcentajes se expresan en puntos base (1 % = 100 bps) como enteros.
 * - Los meses se identifican como `YYYY-MM` y las fechas como `YYYY-MM-DD`.
 * - Base devengada: ingresos y costos cuando se facturan/incurren.
 *   Base de caja: solo cuando se cobran/pagan.
 */

export type Cents = number;

export type MonthKey = string;

export type IsoDate = string;

export function assertCents(value: number, label = 'amount'): void {
  if (!Number.isSafeInteger(value)) {
    throw new RangeError(`${label} must be an integer amount in cents`);
  }
}

/** Convierte centavos a pesos para exportación (solo presentación). */
export function centsToPesos(cents: Cents): number {
  assertCents(cents);
  return cents / 100;
}

function ratioBps(numerator: Cents, denominator: Cents): number | null {
  if (denominator === 0) return null;
  return Math.round((numerator * 10000) / denominator);
}

function sum(values: readonly Cents[], label: string): Cents {
  let total = 0;
  for (const v of values) {
    assertCents(v, label);
    total += v;
  }
  return total;
}

// ---------------------------------------------------------------------------
// Margen bruto
// ---------------------------------------------------------------------------

export interface GrossMarginResult {
  revenue: Cents;
  directCosts: Cents;
  amount: Cents;
  /** Margen sobre ingresos en puntos base; null si no hay ingresos. */
  marginBps: number | null;
}

export function grossMargin(revenue: Cents, directCosts: Cents): GrossMarginResult {
  assertCents(revenue, 'revenue');
  assertCents(directCosts, 'directCosts');
  const amount = revenue - directCosts;
  return { revenue, directCosts, amount, marginBps: ratioBps(amount, revenue) };
}

export interface TripFinancials {
  tripId: string;
  label: string;
  month: MonthKey;
  revenue: Cents;
  directCosts: Cents;
}

export interface TripProfitability extends GrossMarginResult {
  tripId: string;
  label: string;
  month: MonthKey;
}

export function tripProfitability(trips: readonly TripFinancials[]): TripProfitability[] {
  return trips.map((t) => ({
    tripId: t.tripId,
    label: t.label,
    month: t.month,
    ...grossMargin(t.revenue, t.directCosts),
  }));
}

// ---------------------------------------------------------------------------
// UAFIR (EBIT) mensual y acumulado
// ---------------------------------------------------------------------------

export interface MonthlyEbitInput {
  month: MonthKey;
  revenue: Cents;
  directCosts: Cents;
  /** Gastos operativos y costos fijos devengados del mes. */
  operatingExpenses: Cents;
}

export interface MonthlyEbitRow {
  month: MonthKey;
  revenue: Cents;
  directCosts: Cents;
  grossMargin: Cents;
  operatingExpenses: Cents;
  ebit: Cents;
  /** UAFIR acumulada hasta este mes (inclusive). */
  cumulativeEbit: Cents;
}

/** UAFIR de un mes: margen bruto menos gastos operativos. */
export function ebit(grossMarginAmount: Cents, operatingExpenses: Cents): Cents {
  assertCents(grossMarginAmount, 'grossMargin');
  assertCents(operatingExpenses, 'operatingExpenses');
  return grossMarginAmount - operatingExpenses;
}

/**
 * Serie mensual de UAFIR con acumulado. Los meses repetidos se agrupan.
 * Con `resetByYear` el acumulado reinicia cada enero (acumulado del año).
 */
export function monthlyEbit(
  inputs: readonly MonthlyEbitInput[],
  options: { resetByYear?: boolean } = {},
): MonthlyEbitRow[] {
  const byMonth = new Map<MonthKey, MonthlyEbitInput>();
  for (const input of inputs) {
    assertCents(input.revenue, 'revenue');
    assertCents(input.directCosts, 'directCosts');
    assertCents(input.operatingExpenses, 'operatingExpenses');
    const prev = byMonth.get(input.month);
    byMonth.set(
      input.month,
      prev
        ? {
            month: input.month,
            revenue: prev.revenue + input.revenue,
            directCosts: prev.directCosts + input.directCosts,
            operatingExpenses: prev.operatingExpenses + input.operatingExpenses,
          }
        : { ...input },
    );
  }

  const months = [...byMonth.keys()].sort();
  const rows: MonthlyEbitRow[] = [];
  let cumulative = 0;
  let currentYear = '';
  for (const month of months) {
    const m = byMonth.get(month);
    if (!m) continue;
    const year = month.slice(0, 4);
    if (options.resetByYear && year !== currentYear) cumulative = 0;
    currentYear = year;
    const gm = m.revenue - m.directCosts;
    const monthEbit = ebit(gm, m.operatingExpenses);
    cumulative += monthEbit;
    rows.push({
      month,
      revenue: m.revenue,
      directCosts: m.directCosts,
      grossMargin: gm,
      operatingExpenses: m.operatingExpenses,
      ebit: monthEbit,
      cumulativeEbit: cumulative,
    });
  }
  return rows;
}

// ---------------------------------------------------------------------------
// Presupuesto vs Real
// ---------------------------------------------------------------------------

export interface BudgetLine {
  expenseType: string;
  amount: Cents;
}

export interface ActualExpense {
  expenseType: string;
  amount: Cents;
}

export type BudgetStatus = 'over' | 'under' | 'on_budget';

export interface BudgetVsActualRow {
  expenseType: string;
  budget: Cents;
  actual: Cents;
  /** Real menos presupuesto: positivo = sobregasto. */
  variance: Cents;
  /** Desviación sobre el presupuesto en puntos base; null si no hay presupuesto. */
  varianceBps: number | null;
  status: BudgetStatus;
}

export interface BudgetVsActualResult {
  rows: BudgetVsActualRow[];
  totals: Omit<BudgetVsActualRow, 'expenseType'>;
}

function budgetRow(expenseType: string, budget: Cents, actual: Cents): BudgetVsActualRow {
  const variance = actual - budget;
  return {
    expenseType,
    budget,
    actual,
    variance,
    varianceBps: ratioBps(variance, budget),
    status: variance > 0 ? 'over' : variance < 0 ? 'under' : 'on_budget',
  };
}

/** Compara presupuesto y gasto real por tipo de gasto (unión de ambos conjuntos). */
export function budgetVsActual(
  budget: readonly BudgetLine[],
  actuals: readonly ActualExpense[],
): BudgetVsActualResult {
  const budgeted = new Map<string, Cents>();
  const actual = new Map<string, Cents>();
  for (const line of budget) {
    assertCents(line.amount, 'budget');
    budgeted.set(line.expenseType, (budgeted.get(line.expenseType) ?? 0) + line.amount);
  }
  for (const line of actuals) {
    assertCents(line.amount, 'actual');
    actual.set(line.expenseType, (actual.get(line.expenseType) ?? 0) + line.amount);
  }

  const types = [...new Set([...budgeted.keys(), ...actual.keys()])].sort();
  const rows = types.map((t) => budgetRow(t, budgeted.get(t) ?? 0, actual.get(t) ?? 0));
  const { expenseType: _ignored, ...totals } = budgetRow(
    'total',
    sum(
      rows.map((r) => r.budget),
      'budget',
    ),
    sum(
      rows.map((r) => r.actual),
      'actual',
    ),
  );
  void _ignored;
  return { rows, totals };
}

// ---------------------------------------------------------------------------
// Flujo de efectivo (base de caja)
// ---------------------------------------------------------------------------

export interface CashMovement {
  date: IsoDate;
  direction: 'in' | 'out';
  amount: Cents;
}

export interface CashFlowRow {
  month: MonthKey;
  inflow: Cents;
  outflow: Cents;
  net: Cents;
  openingBalance: Cents;
  closingBalance: Cents;
}

/** Flujo de efectivo mensual: solo cobros y pagos efectivamente realizados. */
export function cashFlow(movements: readonly CashMovement[], openingBalance: Cents = 0): CashFlowRow[] {
  assertCents(openingBalance, 'openingBalance');
  const months = new Map<MonthKey, { inflow: Cents; outflow: Cents }>();
  for (const m of movements) {
    assertCents(m.amount, 'amount');
    if (m.amount < 0) throw new RangeError('cash movement amount must not be negative');
    const key = m.date.slice(0, 7);
    const bucket = months.get(key) ?? { inflow: 0, outflow: 0 };
    if (m.direction === 'in') bucket.inflow += m.amount;
    else bucket.outflow += m.amount;
    months.set(key, bucket);
  }

  let balance = openingBalance;
  const rows: CashFlowRow[] = [];
  for (const month of [...months.keys()].sort()) {
    const bucket = months.get(month);
    if (!bucket) continue;
    const { inflow, outflow } = bucket;
    const net = inflow - outflow;
    rows.push({
      month,
      inflow,
      outflow,
      net,
      openingBalance: balance,
      closingBalance: balance + net,
    });
    balance += net;
  }
  return rows;
}

// ---------------------------------------------------------------------------
// Conciliación devengado vs caja
// ---------------------------------------------------------------------------

export interface AccrualCashInput {
  /** Ingresos facturados (devengado). */
  invoicedRevenue: Cents;
  /** Cobros recibidos. */
  collected: Cents;
  /** Costos devengados (directos y operativos). */
  accruedCosts: Cents;
  /** Pagos realizados. */
  paid: Cents;
}

export interface AccrualCashReconciliation {
  accrualResult: Cents;
  cashResult: Cents;
  /** Resultado devengado menos resultado de caja. */
  difference: Cents;
  /** Cuentas por cobrar: facturado menos cobrado. */
  receivable: Cents;
  /** Cuentas por pagar: devengado menos pagado. */
  payable: Cents;
}

/**
 * Una utilidad contable sin cobro no cambia el flujo de caja:
 * la diferencia entre bases es exactamente CxC menos CxP.
 */
export function reconcileAccrualVsCash(input: AccrualCashInput): AccrualCashReconciliation {
  assertCents(input.invoicedRevenue, 'invoicedRevenue');
  assertCents(input.collected, 'collected');
  assertCents(input.accruedCosts, 'accruedCosts');
  assertCents(input.paid, 'paid');
  const accrualResult = input.invoicedRevenue - input.accruedCosts;
  const cashResult = input.collected - input.paid;
  return {
    accrualResult,
    cashResult,
    difference: accrualResult - cashResult,
    receivable: input.invoicedRevenue - input.collected,
    payable: input.accruedCosts - input.paid,
  };
}

// ---------------------------------------------------------------------------
// Aging de CxC / CxP
// ---------------------------------------------------------------------------

export interface OpenItem {
  id: string;
  counterparty: string;
  amount: Cents;
  /** Monto ya cobrado/pagado. */
  settled: Cents;
  dueDate: IsoDate;
}

export type AgingBucket = 'current' | 'd1_30' | 'd31_60' | 'd61_90' | 'd90_plus';

export const AGING_BUCKETS: readonly AgingBucket[] = [
  'current',
  'd1_30',
  'd31_60',
  'd61_90',
  'd90_plus',
];

export interface AgingItem {
  id: string;
  counterparty: string;
  balance: Cents;
  dueDate: IsoDate;
  daysOverdue: number;
  bucket: AgingBucket;
}

export interface AgingReport {
  items: AgingItem[];
  totals: Record<AgingBucket, Cents>;
  total: Cents;
  /** Suma de todo lo vencido (fuera de `current`). */
  overdue: Cents;
}

function toUtcDay(date: IsoDate): number {
  const [y, m, d] = date.slice(0, 10).split('-').map(Number);
  const ms = Date.UTC(y ?? NaN, (m ?? NaN) - 1, d ?? NaN);
  if (Number.isNaN(ms)) throw new RangeError(`invalid date: ${date}`);
  return Math.floor(ms / 86_400_000);
}

export function agingBucketFor(daysOverdue: number): AgingBucket {
  if (daysOverdue <= 0) return 'current';
  if (daysOverdue <= 30) return 'd1_30';
  if (daysOverdue <= 60) return 'd31_60';
  if (daysOverdue <= 90) return 'd61_90';
  return 'd90_plus';
}

/** Antigüedad de saldos (CxC o CxP) a la fecha `asOf`. Ignora partidas saldadas. */
export function aging(items: readonly OpenItem[], asOf: IsoDate): AgingReport {
  const today = toUtcDay(asOf);
  const totals: Record<AgingBucket, Cents> = {
    current: 0,
    d1_30: 0,
    d31_60: 0,
    d61_90: 0,
    d90_plus: 0,
  };
  const result: AgingItem[] = [];

  for (const item of items) {
    assertCents(item.amount, 'amount');
    assertCents(item.settled, 'settled');
    const balance = item.amount - item.settled;
    if (balance <= 0) continue;
    const daysOverdue = today - toUtcDay(item.dueDate);
    const bucket = agingBucketFor(daysOverdue);
    totals[bucket] += balance;
    result.push({
      id: item.id,
      counterparty: item.counterparty,
      balance,
      dueDate: item.dueDate,
      daysOverdue: Math.max(daysOverdue, 0),
      bucket,
    });
  }

  const total = sum(Object.values(totals), 'total');
  return { items: result, totals, total, overdue: total - totals.current };
}

// ---------------------------------------------------------------------------
// Filas para exportar a Excel
// ---------------------------------------------------------------------------

export type ExcelCell = string | number | null;

export interface ExcelSheet {
  name: string;
  headers: string[];
  rows: ExcelCell[][];
}

function pesos(cents: Cents): number {
  return centsToPesos(cents);
}

function pct(bps: number | null): number | null {
  return bps === null ? null : bps / 10000;
}

export function tripProfitabilitySheet(rows: readonly TripProfitability[]): ExcelSheet {
  return {
    name: 'Rentabilidad por viaje',
    headers: ['Viaje', 'Mes', 'Ingresos', 'Costos directos', 'Margen bruto', 'Margen %'],
    rows: rows.map((r) => [
      r.label,
      r.month,
      pesos(r.revenue),
      pesos(r.directCosts),
      pesos(r.amount),
      pct(r.marginBps),
    ]),
  };
}

export function monthlyEbitSheet(rows: readonly MonthlyEbitRow[]): ExcelSheet {
  return {
    name: 'UAFIR mensual',
    headers: [
      'Mes',
      'Ingresos',
      'Costos directos',
      'Margen bruto',
      'Gastos operativos',
      'UAFIR',
      'UAFIR acumulada',
    ],
    rows: rows.map((r) => [
      r.month,
      pesos(r.revenue),
      pesos(r.directCosts),
      pesos(r.grossMargin),
      pesos(r.operatingExpenses),
      pesos(r.ebit),
      pesos(r.cumulativeEbit),
    ]),
  };
}

const BUDGET_STATUS_LABEL: Record<BudgetStatus, string> = {
  over: 'Sobre presupuesto',
  under: 'Bajo presupuesto',
  on_budget: 'En presupuesto',
};

export function budgetVsActualSheet(result: BudgetVsActualResult): ExcelSheet {
  const toRow = (r: BudgetVsActualRow, label: string): ExcelCell[] => [
    label,
    pesos(r.budget),
    pesos(r.actual),
    pesos(r.variance),
    pct(r.varianceBps),
    BUDGET_STATUS_LABEL[r.status],
  ];
  return {
    name: 'Presupuesto vs Real',
    headers: ['Tipo de gasto', 'Presupuesto', 'Real', 'Desviación', 'Desviación %', 'Estado'],
    rows: [
      ...result.rows.map((r) => toRow(r, r.expenseType)),
      toRow({ expenseType: 'Total', ...result.totals }, 'Total'),
    ],
  };
}

export function cashFlowSheet(rows: readonly CashFlowRow[]): ExcelSheet {
  return {
    name: 'Flujo de efectivo',
    headers: ['Mes', 'Entradas', 'Salidas', 'Neto', 'Saldo inicial', 'Saldo final'],
    rows: rows.map((r) => [
      r.month,
      pesos(r.inflow),
      pesos(r.outflow),
      pesos(r.net),
      pesos(r.openingBalance),
      pesos(r.closingBalance),
    ]),
  };
}

export function agingSheet(name: string, report: AgingReport): ExcelSheet {
  return {
    name,
    headers: ['Contraparte', 'Documento', 'Vencimiento', 'Días de atraso', 'Rango', 'Saldo'],
    rows: report.items.map((i) => [
      i.counterparty,
      i.id,
      i.dueDate,
      i.daysOverdue,
      i.bucket,
      pesos(i.balance),
    ]),
  };
}
