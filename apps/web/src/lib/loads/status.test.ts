import { brokeredCopy, loadStatusLabels } from '@transport/shared';
import { describe, expect, it } from 'vitest';

import {
  CLIENT_LOAD_STATUS_LABELS,
  clientLoadStatusLabel,
  isQuoteFilter,
  LOAD_LIST_FILTERS,
  loadFilterLabel,
  parseStatusFilter,
} from './status';

describe('the client status labels', () => {
  it('has exactly the eight labels, without duplicates', () => {
    expect([...CLIENT_LOAD_STATUS_LABELS]).toEqual([
      'Borrador',
      'Enviada a Logística',
      'Esperando aprobación de cotización',
      'Buscando transportista',
      'Transportista asignado',
      'En viaje',
      'Entregada',
      'Cancelada',
    ]);
    expect(new Set(CLIENT_LOAD_STATUS_LABELS).size).toBe(CLIENT_LOAD_STATUS_LABELS.length);
  });

  it('maps each internal status to one of them', () => {
    expect(clientLoadStatusLabel('draft')).toBe('Borrador');
    expect(clientLoadStatusLabel('requested')).toBe('Enviada a Logística');
    expect(clientLoadStatusLabel('quoted')).toBe('Esperando aprobación de cotización');
    expect(clientLoadStatusLabel('published')).toBe('Buscando transportista');
    expect(clientLoadStatusLabel('contracted')).toBe('Transportista asignado');
    expect(clientLoadStatusLabel('in_transit')).toBe('En viaje');
    expect(clientLoadStatusLabel('delivered')).toBe('Entregada');
    expect(clientLoadStatusLabel('cancelled')).toBe('Cancelada');
  });

  it('waits for a new price after a rejected quote, as a quoted one does', () => {
    expect(clientLoadStatusLabel('rejected')).toBe(clientLoadStatusLabel('quoted'));
  });

  it('no longer shows "Contratada" anywhere', () => {
    expect(CLIENT_LOAD_STATUS_LABELS).not.toContain('Contratada');
    expect(Object.values(loadStatusLabels)).not.toContain('Contratada');
    expect(Object.values(brokeredCopy.shipper.stage)).not.toContain('Contratada');
  });
});

describe('the filters of the loads list (B13, W3)', () => {
  it('puts the quote between the draft and the published load', () => {
    // L4: a quote the client rejected waits for a new price, as a quoted one does.
    expect(LOAD_LIST_FILTERS.slice(0, 5)).toEqual([
      'draft',
      'requested',
      'quoted',
      'rejected',
      'published',
    ]);
    expect(new Set(LOAD_LIST_FILTERS).size).toBe(LOAD_LIST_FILTERS.length);
  });

  it('names each one as the list does', () => {
    expect(loadFilterLabel('quoted')).toBe(brokeredCopy.shipper.stage.quoted);
    expect(loadFilterLabel('rejected')).toBe(brokeredCopy.shipper.stage.rejected);
    expect(loadFilterLabel('published')).toBe(loadStatusLabels.published);
  });

  it('reads the filter of the URL', () => {
    expect(parseStatusFilter('requested')).toBe('requested');
    expect(parseStatusFilter('contracted')).toBe('contracted');
    expect(parseStatusFilter('searching')).toBeNull();
    expect(parseStatusFilter(undefined)).toBeNull();
    expect(isQuoteFilter('requested')).toBe(true);
    expect(isQuoteFilter('draft')).toBe(false);
  });
});
