import { describe, expect, it } from 'vitest';

import type { ClientPermission } from '@transport/shared';

import { activeNavHref, filterNavByPermissions, initialsOf, type NavItem } from './nav';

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

const gated: NavItem[] = [
  { href: '/cliente' },
  { href: '/cliente/cargas' },
  { href: '/cliente/cargas/nueva', permission: 'publish_loads' },
  { href: '/cliente/viajes', permission: 'review_trips' },
  { href: '/cliente/cartera', permission: 'view_payments' },
  { href: '/cliente/equipo', permission: 'manage_team' },
  { href: '/cliente/notificaciones' },
];

const hrefs = (items: NavItem[]) => items.map((item) => item.href);

describe('filterNavByPermissions', () => {
  it('shows every tab, including Equipo, to a full-access member', () => {
    const all: ClientPermission[] = [
      'publish_loads',
      'accept_quotes',
      'review_trips',
      'view_payments',
      'manage_team',
    ];
    expect(hrefs(filterNavByPermissions(gated, all))).toEqual(hrefs(gated));
  });

  it('hides Equipo without manage_team', () => {
    const result = hrefs(
      filterNavByPermissions(gated, ['publish_loads', 'review_trips', 'view_payments']),
    );
    expect(result).not.toContain('/cliente/equipo');
    expect(result).toContain('/cliente/cargas/nueva');
    expect(result).toContain('/cliente/viajes');
    expect(result).toContain('/cliente/cartera');
  });

  it('shows only Equipo-gated entry when the member only manages the team', () => {
    const result = hrefs(filterNavByPermissions(gated, ['manage_team']));
    expect(result).toContain('/cliente/equipo');
    expect(result).not.toContain('/cliente/cargas/nueva');
    expect(result).not.toContain('/cliente/viajes');
    expect(result).not.toContain('/cliente/cartera');
  });

  it('hides each tab that lacks its permission', () => {
    expect(hrefs(filterNavByPermissions(gated, ['publish_loads']))).not.toContain(
      '/cliente/viajes',
    );
    expect(hrefs(filterNavByPermissions(gated, ['review_trips']))).not.toContain(
      '/cliente/cargas/nueva',
    );
    expect(hrefs(filterNavByPermissions(gated, ['review_trips']))).not.toContain(
      '/cliente/cartera',
    );
  });

  it('always keeps the tabs that need no permission', () => {
    expect(hrefs(filterNavByPermissions(gated, []))).toEqual([
      '/cliente',
      '/cliente/cargas',
      '/cliente/notificaciones',
    ]);
  });

  it('does not mutate the original list', () => {
    const before = hrefs(gated);
    filterNavByPermissions(gated, []);
    expect(hrefs(gated)).toEqual(before);
  });
});
