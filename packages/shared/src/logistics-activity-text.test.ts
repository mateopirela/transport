import { describe, expect, it } from 'vitest';

import { describeActivity } from './logistics-activity-text';

const base = { action: 'update', before_data: null, after_data: null } as const;

describe('describeActivity', () => {
  it('names a price change with both figures', () => {
    const line = describeActivity({
      ...base,
      table_name: 'load_client_prices',
      category: 'price',
      before_data: { client_price_cents: 1000000 },
      after_data: { client_price_cents: 1200000 },
    });
    expect(line.title).toBe('Cambió el precio al cliente');
    expect(line.details).toEqual(['Precio al cliente: $10,000 → $12,000']);
  });

  it('shows a first price as a single figure', () => {
    const line = describeActivity({
      action: 'insert',
      table_name: 'offers',
      category: 'offer',
      before_data: null,
      after_data: { amount_cents: 1100050, status: 'pending' },
    });
    expect(line.title).toBe('Creó una oferta');
    expect(line.details).toEqual(['Estado: Pendiente', 'Monto: $11,000.50']);
  });

  it('calls a cancelled load a cancellation and gives the reason', () => {
    const line = describeActivity({
      ...base,
      table_name: 'loads',
      category: 'cancellation',
      before_data: { status: 'published' },
      after_data: { status: 'cancelled', cancellation_reason: 'Cliente retiró la carga' },
    });
    expect(line.title).toBe('Canceló una carga');
    expect(line.details).toEqual(['Motivo: Cliente retiró la carga']);
    expect(describeActivity({ ...base, table_name: 'trips', category: 'cancellation' }).title).toBe(
      'Canceló un viaje',
    );
  });

  it('shows the status change of a document', () => {
    const line = describeActivity({
      ...base,
      table_name: 'documents',
      category: 'document',
      before_data: { status: 'pending' },
      after_data: { status: 'approved' },
    });
    expect(line.title).toBe('Cambió un documento');
    expect(line.details).toHaveLength(1);
    expect(line.details[0]).toMatch(/→/);
  });

  it('names who is in charge, before and after', () => {
    const names: Record<string, string> = { a: 'Ana', b: 'Beto' };
    const line = describeActivity(
      {
        ...base,
        table_name: 'load_responsibles',
        category: 'assignment',
        before_data: { responsible_id: 'a' },
        after_data: { responsible_id: 'b' },
      },
      (id) => names[id] ?? null,
    );
    expect(line.title).toBe('Cambió el responsable de una carga');
    expect(line.details).toEqual(['Responsable de la carga: Ana → Beto']);
    const cleared = describeActivity(
      {
        action: 'delete',
        table_name: 'load_responsibles',
        category: 'assignment',
        before_data: { responsible_id: 'a' },
        after_data: null,
      },
      (id) => names[id] ?? null,
    );
    expect(cleared.title).toBe('Quitó el responsable de una carga');
    expect(cleared.details).toEqual(['Responsable de la carga: Ana → Sin responsable']);
  });

  it('falls back on a generic subject for a table it does not know', () => {
    const line = describeActivity({ ...base, table_name: 'something_else', category: 'other' });
    expect(line).toEqual({ title: 'Cambió un registro', details: [] });
  });

  it('names a consult of the Directorio, not as something created', () => {
    const list = describeActivity({
      action: 'insert',
      table_name: 'directory_views',
      category: 'directory',
      before_data: null,
      after_data: { view: 'list' },
    });
    expect(list.title).toBe('Consultó la lista del Directorio');
    expect(list.details).toEqual([]);
    expect(
      describeActivity({
        action: 'insert',
        table_name: 'directory_views',
        category: 'directory',
        before_data: null,
        after_data: { view: 'profile' },
      }).title,
    ).toBe('Consultó la ficha de una empresa');
    expect(
      describeActivity({
        action: 'insert',
        table_name: 'directory_views',
        category: 'directory',
        before_data: null,
        after_data: null,
      }).title,
    ).toBe('Consultó el Directorio');
  });
});
