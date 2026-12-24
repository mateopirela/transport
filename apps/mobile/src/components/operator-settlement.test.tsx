import { describe, expect, it } from 'vitest';

import {
  operatorSettlementView,
  type OperatorSettlementData,
} from './operator-settlement-view';

function makeSettlement(overrides: Partial<OperatorSettlementData> = {}): OperatorSettlementData {
  return {
    status: 'issued',
    operatorPayCents: 125000,
    lines: [
      { id: 'l1', label: 'Pago por viaje', amountCents: 100000 },
      { id: 'l2', label: 'Viáticos', amountCents: 30000 },
      { id: 'l3', label: 'Descuento', amountCents: -5000 },
    ],
    ...overrides,
  };
}

describe('operatorSettlementView', () => {
  it('shows nothing while the settlement is a draft', () => {
    expect(operatorSettlementView(makeSettlement({ status: 'draft' }))).toBeNull();
  });

  it('shows nothing when there is no settlement', () => {
    expect(operatorSettlementView(null)).toBeNull();
    expect(operatorSettlementView(undefined)).toBeNull();
  });

  it('shows the amount, lines and pending state when issued', () => {
    const view = operatorSettlementView(makeSettlement());
    expect(view).not.toBeNull();
    expect(view?.title).toMatch(/Lo que recibirás/);
    expect(view?.amountText).toMatch(/1,250\.00/);
    expect(view?.statusLabel).toMatch(/Pendiente de pago/);
    expect(view?.isPaid).toBe(false);
    expect(view?.lines.map((line) => line.label)).toEqual([
      'Pago por viaje',
      'Viáticos',
      'Descuento',
    ]);
    expect(view?.lines[0]?.amountText).toMatch(/1,000\.00/);
  });

  it('shows the paid state once the settlement is paid', () => {
    const view = operatorSettlementView(makeSettlement({ status: 'paid' }));
    expect(view?.statusLabel).toMatch(/Pagada/);
    expect(view?.isPaid).toBe(true);
    expect(view?.amountText).toMatch(/1,250\.00/);
  });

  it('never exposes income, expenses or margin data', () => {
    const leaky = {
      ...makeSettlement(),
      incomeCents: 987654,
      expensesCents: 456789,
      marginPct: 42,
    } as unknown as OperatorSettlementData;

    const text = JSON.stringify(operatorSettlementView(leaky));
    expect(text).not.toMatch(/Ingresos/i);
    expect(text).not.toMatch(/Gastos/i);
    expect(text).not.toMatch(/Ganancia/i);
    expect(text).not.toMatch(/margen/i);
    expect(text).not.toMatch(/9,876\.54/);
    expect(text).not.toMatch(/4,567\.89/);
  });
});
