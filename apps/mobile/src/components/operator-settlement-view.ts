import { settlements as copy } from '@transport/shared';

export type OperatorSettlementStatus = 'draft' | 'issued' | 'paid';

export interface OperatorSettlementLine {
  id?: string;
  label: string;
  amountCents: number;
}

export interface OperatorSettlementData {
  status: OperatorSettlementStatus;
  operatorPayCents: number;
  lines: OperatorSettlementLine[];
}

export interface OperatorSettlementViewLine {
  key: string;
  label: string;
  amountText: string;
}

export interface OperatorSettlementView {
  title: string;
  amountText: string;
  statusLabel: string;
  isPaid: boolean;
  lines: OperatorSettlementViewLine[];
}

export function formatMxn(cents: number): string {
  const sign = cents < 0 ? '-' : '';
  const abs = Math.abs(Math.round(cents));
  const whole = Math.floor(abs / 100)
    .toString()
    .replace(/\B(?=(\d{3})+(?!\d))/g, ',');
  const fraction = (abs % 100).toString().padStart(2, '0');
  return `${sign}$${whole}.${fraction} MXN`;
}

/**
 * What the operator sees. Nothing until the company issues the settlement, and
 * only the operator's own payout, never income, expenses or margin.
 */
export function operatorSettlementView(
  settlement: OperatorSettlementData | null | undefined,
): OperatorSettlementView | null {
  if (!settlement || settlement.status === 'draft') return null;
  const isPaid = settlement.status === 'paid';
  return {
    title: copy.operator.title,
    amountText: formatMxn(settlement.operatorPayCents),
    statusLabel: isPaid ? copy.operator.paid : copy.operator.pending,
    isPaid,
    lines: settlement.lines.map((line, index) => ({
      key: line.id ?? `${line.label}-${index}`,
      label: line.label,
      amountText: formatMxn(line.amountCents),
    })),
  };
}
