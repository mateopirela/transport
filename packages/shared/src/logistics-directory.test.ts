import { describe, expect, it } from 'vitest';

import {
  directoryAttention,
  directoryCompliance,
  parseDirectoryDocumentsPage,
  parseDirectoryFilePages,
  parseDirectoryFilters,
  parseDirectoryProfile,
  parseDirectoryStats,
  parseDirectoryUnitsPage,
} from './logistics-directory';

describe('parseDirectoryFilters', () => {
  it('takes the known values and ignores the rest', () => {
    expect(
      parseDirectoryFilters({
        tipo: 'carrier',
        estado: 'approved',
        q: ' Fletes ',
        vencidos: '1',
        p: '3',
      }),
    ).toEqual({
      kind: 'carrier',
      status: 'approved',
      search: 'Fletes',
      expiredOnly: true,
      page: 3,
    });
    expect(parseDirectoryFilters({ tipo: 'admin', estado: 'x', vencidos: '0', p: '-4' })).toEqual({
      kind: null,
      status: null,
      search: '',
      expiredOnly: false,
      page: 1,
    });
  });

  it('takes the first of a repeated parameter, cuts the search and bounds the page', () => {
    const filters = parseDirectoryFilters({
      q: ['a'.repeat(300), 'b'],
      tipo: ['shipper', 'carrier'],
      p: '99999',
    });
    expect(filters.search).toHaveLength(100);
    expect(filters.kind).toBe('shipper');
    expect(filters.page).toBe(1000);
  });

  it('is all empty without parameters', () => {
    expect(parseDirectoryFilters({})).toEqual({
      kind: null,
      status: null,
      search: '',
      expiredOnly: false,
      page: 1,
    });
  });
});

describe('parseDirectoryStats', () => {
  it('reads the numbers and keeps money null when Postgres hides it', () => {
    const stats = parseDirectoryStats({
      trips_total: 3,
      trips_active: '1',
      incidents_open: 2,
      documents_required: 4,
      documents_missing: 1,
      billed_cents: null,
      pending_cents: null,
    });
    expect(stats.tripsTotal).toBe(3);
    expect(stats.tripsActive).toBe(1);
    expect(stats.incidentsOpen).toBe(2);
    expect(stats.billedCents).toBeNull();
    expect(stats.pendingCents).toBeNull();
    expect(stats.lastTripAt).toBeNull();
  });

  it('reads money as cents, also when int8 arrives as a string, and zero is not null', () => {
    expect(parseDirectoryStats({ billed_cents: '1000000', pending_cents: 0 })).toMatchObject({
      billedCents: 1000000,
      pendingCents: 0,
    });
  });

  it('turns garbage into zeros instead of failing', () => {
    expect(parseDirectoryStats(null).tripsTotal).toBe(0);
    expect(parseDirectoryStats({ trips_total: -5, fleet_count: 'x' })).toMatchObject({
      tripsTotal: 0,
      fleetCount: 0,
    });
  });
});

describe('directoryCompliance', () => {
  it('is the share of the required documents that are current', () => {
    expect(directoryCompliance({ documentsRequired: 4, documentsMissing: 1 })).toEqual({
      met: 3,
      required: 4,
      percent: 75,
    });
    expect(directoryCompliance({ documentsRequired: 3, documentsMissing: 0 })?.percent).toBe(100);
    expect(directoryCompliance({ documentsRequired: 3, documentsMissing: 3 })?.percent).toBe(0);
  });

  it('is null when nothing is required, and never negative', () => {
    expect(directoryCompliance({ documentsRequired: 0, documentsMissing: 0 })).toBeNull();
    expect(directoryCompliance({ documentsRequired: 2, documentsMissing: 5 })?.met).toBe(0);
  });
});

describe('directoryAttention', () => {
  it('lists the reasons, expired documents first', () => {
    expect(
      directoryAttention({ documentsExpired: 1, incidentsOpen: 2, documentsMissing: 3 }),
    ).toEqual(['expired_documents', 'open_incidents', 'missing_documents']);
    expect(
      directoryAttention({ documentsExpired: 0, incidentsOpen: 0, documentsMissing: 1 }),
    ).toEqual(['missing_documents']);
    expect(
      directoryAttention({ documentsExpired: 0, incidentsOpen: 0, documentsMissing: 0 }),
    ).toEqual([]);
  });
});

describe('parseDirectoryProfile', () => {
  const raw = {
    company: {
      id: 'c1',
      legal_name: 'Fletes SA',
      rfc: 'FWD040404CD4',
      type: 'carrier',
      status: 'approved',
      taxpayer_type: 'moral',
      is_owner_operator: false,
      contact_email: 'a@b.mx',
      address: 'Calle 1, Monterrey',
      created_at: '2026-12-01T00:00:00Z',
    },
    stats: { trips_total: 2, documents_required: 2, documents_missing: 1 },
    routes: [{ origin_city: 'Monterrey', destination_city: 'Guadalajara', trips: 2 }],
    fleet: [
      {
        id: 'v1',
        plate: 'ABC123',
        capacity_kg: 30000,
        missing_documents: 1,
        available_city: 'Monterrey',
      },
    ],
    documents: [
      {
        id: 'd1',
        requirement: 'Póliza',
        owner_type: 'vehicle',
        owner_label: 'ABC123',
        status: 'approved',
        expired: true,
      },
      { id: 'd2', requirement: 'Malo', owner_type: 'nadie', status: 'approved' },
      { id: 'd3', requirement: 'Malo', owner_type: 'company', status: 'raro' },
    ],
    missing_documents: ['Constancia', 7],
  };

  it('reads the file of a company', () => {
    const profile = parseDirectoryProfile(raw);
    expect(profile?.company).toMatchObject({
      legalName: 'Fletes SA',
      type: 'carrier',
      contactName: null,
    });
    expect(profile?.stats.tripsTotal).toBe(2);
    expect(profile?.routes).toEqual([
      { origin: 'Monterrey', destination: 'Guadalajara', trips: 2 },
    ]);
    expect(profile?.fleet[0]).toMatchObject({
      plate: 'ABC123',
      missingDocuments: 1,
      availableCity: 'Monterrey',
    });
    expect(profile?.missingDocuments).toEqual(['Constancia']);
  });

  it('drops the documents with an unknown owner or state', () => {
    expect(parseDirectoryProfile(raw)?.documents).toHaveLength(1);
    expect(parseDirectoryProfile(raw)?.documents[0]).toMatchObject({
      expired: true,
      ownerLabel: 'ABC123',
    });
  });

  it('is null when it is not the file of a company', () => {
    expect(parseDirectoryProfile(null)).toBeNull();
    expect(parseDirectoryProfile({})).toBeNull();
    expect(
      parseDirectoryProfile({
        company: { id: 'c', legal_name: 'x', type: 'admin', status: 'approved' },
      }),
    ).toBeNull();
  });
});

describe('the pages of the file of a company (M2)', () => {
  it('reads a page of the fleet and keeps the total of the whole fleet', () => {
    const page = parseDirectoryUnitsPage({
      items: [
        { id: 'v1', plate: 'ABC123', capacity_kg: 30000, missing_documents: '2' },
        { id: 'v2' },
      ],
      total: 230,
      limit: 25,
      offset: 200,
    });
    expect(page?.total).toBe(230);
    expect(page?.items).toHaveLength(2);
    expect(page?.items[0]).toMatchObject({
      plate: 'ABC123',
      missingDocuments: 2,
      capacityKg: 30000,
    });
    expect(page?.items[1]).toMatchObject({ plate: '—', availableCity: null });
  });

  it('reads a page of documents and drops the ones with an unknown owner or state', () => {
    const page = parseDirectoryDocumentsPage({
      items: [
        {
          id: 'd1',
          requirement: 'Póliza',
          owner_type: 'vehicle',
          status: 'approved',
          expired: true,
        },
        { id: 'd2', requirement: 'Malo', owner_type: 'nadie', status: 'approved' },
      ],
      total: 320,
    });
    expect(page?.items.map((d) => d.id)).toEqual(['d1']);
    expect(page?.total).toBe(320);
  });

  it('never reports fewer in total than the page holds, and an empty page keeps its total', () => {
    expect(parseDirectoryUnitsPage({ items: [{ id: 'v1' }], total: 0 })?.total).toBe(1);
    expect(parseDirectoryUnitsPage({ items: [], total: 230 })).toEqual({ items: [], total: 230 });
  });

  it('is null when the answer is not a page', () => {
    expect(parseDirectoryUnitsPage(null)).toBeNull();
    expect(parseDirectoryUnitsPage({ fleet: [] })).toBeNull();
    expect(parseDirectoryDocumentsPage({ items: {}, total: 1 })).toBeNull();
  });

  it('reads the page of each list from the URL, bounded', () => {
    expect(parseDirectoryFilePages({})).toEqual({ fleet: 1, documents: 1, ratings: 1 });
    expect(parseDirectoryFilePages({ unidades: '2', documentos: '5', evaluaciones: '3' })).toEqual({
      fleet: 2,
      documents: 5,
      ratings: 3,
    });
    expect(parseDirectoryFilePages({ unidades: '0', documentos: 'abc' })).toEqual({
      fleet: 1,
      documents: 1,
      ratings: 1,
    });
    expect(parseDirectoryFilePages({ unidades: ['3', '4'], documentos: '99999999' })).toEqual({
      fleet: 3,
      documents: 1_000_000,
      ratings: 1,
    });
  });

  it('reads the file without its lists (the summary)', () => {
    const profile = parseDirectoryProfile({
      company: { id: 'c1', legal_name: 'Fletes', type: 'carrier', status: 'approved' },
      stats: {},
      routes: [],
      fleet_total: 230,
      documents_total: 320,
      missing_documents: [],
    });
    expect(profile).toMatchObject({
      fleet: [],
      documents: [],
      fleetTotal: 230,
      documentsTotal: 320,
    });
  });
});
