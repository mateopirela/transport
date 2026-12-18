import { describe, expect, it } from 'vitest';

import { activeNavHref, initialsOf, logisticsNav, type NavItem } from './nav';

describe('initialsOf', () => {
  it('takes the first letters of the first two words', () => {
    expect(initialsOf('ana maría López')).toBe('AM');
    expect(initialsOf('  Óscar  ')).toBe('Ó');
    expect(initialsOf('Transportes del Norte SA')).toBe('TD');
  });

  it('is empty without a name', () => {
    expect(initialsOf(null)).toBe('');
    expect(initialsOf('   ')).toBe('');
  });
});

const shipper: NavItem[] = [
  { href: '/cliente' },
  { href: '/cliente/cargas' },
  { href: '/cliente/cargas/nueva' },
  { href: '/cliente/viajes' },
  { href: '/cliente/notificaciones' },
];

const carrier: NavItem[] = [
  { href: '/transportista' },
  { href: '/transportista/cargas' },
  { href: '/transportista/flota/unidades', match: '/transportista/flota' },
];

describe('activeNavHref', () => {
  it('chooses the home only on its own page', () => {
    expect(activeNavHref('/cliente', shipper)).toBe('/cliente');
    expect(activeNavHref('/transportista/rutas', carrier)).toBeNull();
  });

  it('chooses the section a detail page lives under', () => {
    expect(activeNavHref('/cliente/cargas/123', shipper)).toBe('/cliente/cargas');
    expect(activeNavHref('/cliente/viajes/9', shipper)).toBe('/cliente/viajes');
  });

  it('prefers the longest section', () => {
    expect(activeNavHref('/cliente/cargas/nueva', shipper)).toBe('/cliente/cargas/nueva');
  });

  it('uses `match` for a section wider than its link', () => {
    expect(activeNavHref('/transportista/flota/operadores/1', carrier)).toBe(
      '/transportista/flota/unidades',
    );
  });

  it('does not confuse a prefix of a word with a section', () => {
    expect(activeNavHref('/cliente/cargasx', shipper)).toBeNull();
  });

  it('chooses a lone section anywhere under it', () => {
    expect(activeNavHref('/admin/x', [{ href: '/admin' }])).toBe('/admin');
  });
});

describe('logisticsNav', () => {
  const ALL_TABS = [
    '/logistica',
    '/logistica/cargas',
    '/logistica/viajes',
    '/logistica/directorio',
    '/logistica/finanzas',
    '/logistica/equipo',
    '/logistica/notificaciones',
  ];

  it('has exactly 7 tabs for the lead', () => {
    const items = logisticsNav({ isLead: true, tabs: [] });
    expect(items).toHaveLength(7);
    expect(items.map((i) => i.href).sort()).toEqual([...ALL_TABS].sort());
  });

  it('shows an employee with access only to Cargas just Cargas and Notificaciones', () => {
    const items = logisticsNav({ isLead: false, tabs: ['cargas'] });
    expect(items.map((i) => i.href).sort()).toEqual(
      ['/logistica/cargas', '/logistica/notificaciones'].sort(),
    );
  });

  it('never shows Finanzas or Equipo to an employee', () => {
    const items = logisticsNav({
      isLead: false,
      tabs: ['cargas', 'viajes', 'directorio', 'finanzas', 'equipo'],
    });
    const hrefs = items.map((i) => i.href);
    expect(hrefs).not.toContain('/logistica/finanzas');
    expect(hrefs).not.toContain('/logistica/equipo');
  });
});
