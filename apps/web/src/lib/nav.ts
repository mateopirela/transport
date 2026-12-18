/**
 * Up to two initials for the account button: the first letters of the first
 * two words ("Ana López" → "AL"), or "" when there is no name.
 */
export function initialsOf(name: string | null | undefined): string {
  return (name ?? '')
    .trim()
    .split(/\s+/u)
    .filter(Boolean)
    .slice(0, 2)
    .map((word) => Array.from(word)[0]?.toLocaleUpperCase('es-MX') ?? '')
    .join('');
}

/** A section of the top bar of a signed-in area. */
export interface NavItem {
  href: string;
  /** The part of the site the section stands for, when wider than `href` (e.g. the whole fleet). */
  match?: string;
}

/** Keys of the seven tabs of the logistics area, in display order. */
export const LOGISTICS_NAV_TABS = [
  'inicio',
  'cargas',
  'viajes',
  'directorio',
  'finanzas',
  'equipo',
  'notificaciones',
] as const;

export type LogisticsNavTab = (typeof LOGISTICS_NAV_TABS)[number];

export interface LogisticsNavItem extends NavItem {
  tab: LogisticsNavTab;
  /** Only the logistics lead (JP) ever sees this tab; it can't be granted to employees. */
  leadOnly: boolean;
  /** Visible to every active logistics user, whatever permissions were granted. */
  alwaysVisible: boolean;
}

/** The logistics area's top bar: exactly seven tabs. */
export const LOGISTICS_NAV: readonly LogisticsNavItem[] = [
  { href: '/logistica', tab: 'inicio', leadOnly: false, alwaysVisible: true },
  { href: '/logistica/cargas', tab: 'cargas', leadOnly: false, alwaysVisible: false },
  { href: '/logistica/viajes', tab: 'viajes', leadOnly: false, alwaysVisible: false },
  { href: '/logistica/directorio', tab: 'directorio', leadOnly: false, alwaysVisible: false },
  { href: '/logistica/finanzas', tab: 'finanzas', leadOnly: true, alwaysVisible: false },
  { href: '/logistica/equipo', tab: 'equipo', leadOnly: true, alwaysVisible: false },
  {
    href: '/logistica/notificaciones',
    tab: 'notificaciones',
    leadOnly: false,
    alwaysVisible: true,
  },
];

/** What the navigation needs to know about the signed-in logistics user. */
export interface LogisticsNavViewer {
  /** True for the logistics lead (JP). */
  isLead: boolean;
  /** False for a deactivated account: nothing is shown. */
  active: boolean;
  /** Tabs granted to an employee (ignored for the lead, who sees everything). */
  tabs: readonly string[];
}

/**
 * The tabs of /logistica the user may see. The lead sees all seven; an
 * employee sees Inicio, Notificaciones and the tabs granted to them, never
 * Finanzas or Equipo; a deactivated account sees none.
 */
export function logisticsNavFor(viewer: LogisticsNavViewer): LogisticsNavItem[] {
  if (!viewer.active) return [];
  if (viewer.isLead) return [...LOGISTICS_NAV];
  const granted = new Set(viewer.tabs);
  return LOGISTICS_NAV.filter(
    (item) => !item.leadOnly && (item.alwaysVisible || granted.has(item.tab)),
  );
}

function isUnder(pathname: string, base: string): boolean {
  return pathname === base || pathname.startsWith(`${base}/`);
}

/**
 * The section of `pathname` among `items`: the one whose part of the site is
 * the longest that contains it. The area's home (the section every other one
 * lives under, like /cliente) only counts on its own page, so a screen
 * outside every section (e.g. /transportista/rutas) leaves none chosen.
 * Returns the chosen item's `href`, or `null`.
 */
export function activeNavHref(pathname: string, items: readonly NavItem[]): string | null {
  let best: { href: string; length: number } | null = null;
  for (const item of items) {
    const base = item.match ?? item.href;
    const isHome = items.every(
      (other) => other === item || isUnder(other.match ?? other.href, base),
    );
    const matches = isHome && items.length > 1 ? pathname === base : isUnder(pathname, base);
    if (matches && (!best || base.length > best.length)) {
      best = { href: item.href, length: base.length };
    }
  }
  return best?.href ?? null;
}
