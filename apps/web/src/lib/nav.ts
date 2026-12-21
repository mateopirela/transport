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

/** Permissions that gate a section of the client area's top bar. */
export type ClientNavPermission = 'review_trips' | 'view_payments' | 'manage_team';

/** A section of the client's top bar, shown only when `permission` (if any) is held. */
export interface ClientNavItem extends NavItem {
  permission?: ClientNavPermission;
}

/**
 * Sections of the client's top bar. There is no direct negotiation with
 * carriers: Logística quotes, the client accepts and then follows the trip.
 */
export const CLIENT_NAV_ITEMS: readonly ClientNavItem[] = [
  { href: '/cliente' },
  { href: '/cliente/cargas' },
  { href: '/cliente/viajes', permission: 'review_trips' },
  { href: '/cliente/cartera', permission: 'view_payments' },
  { href: '/cliente/equipo', permission: 'manage_team' },
];

/** The client's sections the member can see, given their granted permissions. */
export function clientNavItems(permissions: Iterable<string>): NavItem[] {
  const granted = new Set(permissions);
  return CLIENT_NAV_ITEMS.filter((item) => !item.permission || granted.has(item.permission)).map(
    ({ href, match }) => (match === undefined ? { href } : { href, match }),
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
