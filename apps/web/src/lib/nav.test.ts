import { describe, expect, it } from 'vitest';

import { canAccess } from '@transport/shared';

import {
  activeNavHref,
  filterNavByPermission,
  initialsOf,
  LOGISTICS_NAV,
  type NavItem,
} from './nav';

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

describe('logistics nav permissions', () => {
  const hrefs = (items: readonly { href: string }[]) => items.map((i) => i.href);
  const visible = (granted: string[], isOwner: boolean) =>
    hrefs(
      filterNavByPermission(LOGISTICS_NAV, (key) =>
        canAccess(granted as never, key as never, isOwner),
      ),
    );

  it('declares Finanzas and Equipo with their permission keys', () => {
    const finanzas = LOGISTICS_NAV.find((i) => i.href === '/logistica/finanzas');
    const equipo = LOGISTICS_NAV.find((i) => i.href === '/logistica/equipo');
    expect(finanzas?.permission).toBe('tab:finanzas');
    expect(equipo?.permission).toBe('tab:equipo');
  });

  it('shows every tab to the owner, including Finanzas and Equipo', () => {
    const owner = visible([], true);
    expect(owner).toContain('/logistica/finanzas');
    expect(owner).toContain('/logistica/equipo');
    expect(owner).toEqual(hrefs(LOGISTICS_NAV));
  });

  it('shows an employee only the tabs granted to them', () => {
    const employee = visible(['tab:cargas'], false);
    expect(employee).toContain('/logistica/cargas');
    expect(employee).not.toContain('/logistica/viajes');
    expect(employee).not.toContain('/logistica/notificaciones');
  });

  it('never shows Finanzas or Equipo to an employee, even if listed as granted', () => {
    const employee = visible(['tab:cargas', 'tab:viajes', 'tab:finanzas', 'tab:equipo'], false);
    expect(employee).not.toContain('/logistica/finanzas');
    expect(employee).not.toContain('/logistica/equipo');
  });

  it('shows no gated tab to an employee without grants', () => {
    const employee = visible([], false);
    expect(employee).not.toContain('/logistica/cargas');
    expect(employee).not.toContain('/logistica/finanzas');
    expect(employee).not.toContain('/logistica/equipo');
  });

  it('keeps items without a required permission', () => {
    const items: NavItem[] = [{ href: '/x' }, { href: '/y', permission: 'tab:cargas' }];
    expect(hrefs(filterNavByPermission(items, () => false))).toEqual(['/x']);
  });
});
