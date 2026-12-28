import { describe, expect, it } from 'vitest';

import { loadChangeFieldLabels, loadChangeLines } from './copy';
import { LOAD_CHANGE_FIELDS, parseLoadChanges } from './load-corrections';

const place = (address: string, lat = 25.6866) => ({
  address,
  city: 'Monterrey',
  state: 'Nuevo León',
  lat,
  lng: -100.3161,
});
const change = (field: string, from: unknown, to: unknown, review = true) => ({
  field,
  from,
  to,
  review,
});
const lines = (...changes: unknown[]) => loadChangeLines(parseLoadChanges(changes));

describe('parseLoadChanges', () => {
  it('keeps the known fields and drops what is not a change', () => {
    expect(
      parseLoadChanges([change('weight_kg', 1, 2), { field: 'constructor' }, null, 'x', {}]),
    ).toEqual([{ field: 'weight_kg', from: 1, to: 2, review: true }]);
    expect(parseLoadChanges(null)).toEqual([]);
    expect(parseLoadChanges({ field: 'weight_kg' })).toEqual([]);
  });

  it('takes a change as reviewed only when it says so', () => {
    expect(parseLoadChanges([{ field: 'tolls_cents' }])).toEqual([
      { field: 'tolls_cents', from: null, to: null, review: false },
    ]);
  });
});

describe('loadChangeLines', () => {
  it('reads each value with its unit', () => {
    expect(
      lines(
        change('weight_kg', 18000, 24000.5),
        change('volume_m3', null, 60),
        change('cargo_type', 'general', 'general'),
        change('loading_minutes', 90, null),
        change('special_requirements', [], ['tarp']),
        change('declared_value_cents', 100_000, 250_050),
        change('target_price_cents', null, 1_200_000, false),
        change('requirements_text', null, 'Casco y chaleco'),
      ).map(({ from, to }) => [from, to]),
    ).toEqual([
      ['18,000 kg', '24,000.5 kg'],
      ['Sin dato', '60 m³'],
      ['Carga general', 'Carga general'],
      ['1 h 30 min', 'Sin dato'],
      ['Ninguno', 'Lona'],
      ['$1,000', '$2,500.50'],
      ['Sin dato', '$12,000'],
      ['Sin dato', 'Casco y chaleco'],
    ]);
  });

  it('says the whole unit, before and now', () => {
    const unit = {
      unitType: 'dry_van',
      truckType: 'fifth_wheel',
      bodyType: 'dry_van',
      bodyLengthFt: 53,
      doubleTrailer: false,
      axleConfiguration: null,
    };
    const [line] = lines(
      change('unit', { unitType: 'dry_van', truckType: null }, { ...unit, doubleTrailer: true }),
    );
    expect(line?.from).toBe('Caja seca');
    expect(line?.to).toContain('Full');
    expect(line?.to).toContain('2 de 53 pies');
  });

  it('shows the point when only the pin of the same address moved', () => {
    const [moved] = lines(change('origin', place('Av. A 1'), place('Av. A 1', 25.7)));
    expect(moved?.from).toBe('Av. A 1, Monterrey, Nuevo León (25.6866, -100.3161)');
    expect(moved?.to).toBe('Av. A 1, Monterrey, Nuevo León (25.7, -100.3161)');
    const [other] = lines(change('origin', place('Av. A 1'), place('Av. B 2, Monterrey')));
    expect(other?.to).toBe('Av. B 2, Monterrey');
  });

  it('reads the windows in the time of Mexico City', () => {
    const [line] = lines(
      change(
        'pickup_window',
        { start: '2026-07-20T14:00:00+00:00', end: '2026-07-20T18:00:00+00:00' },
        { start: '2026-07-21T14:00:00+00:00', end: '2026-07-21T18:00:00+00:00' },
      ),
    );
    expect(line?.from).toContain('20 jul 2026');
    expect(line?.to).toContain('21 jul 2026');
  });

  it('does not break with a value it cannot read', () => {
    for (const field of LOAD_CHANGE_FIELDS) {
      const [line] = lines(change(field, { odd: true }, 'x'));
      expect(line?.label).toBe(loadChangeFieldLabels[field]);
      expect(line?.from).toBe('Sin dato');
    }
  });
});
