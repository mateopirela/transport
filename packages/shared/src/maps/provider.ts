// Which maps provider the platform uses (AWS2, D60; docs/plan-aws.md §8).
//
//   * `google` (the default): Google Maps in the web, Google Routes and HERE
//     on the server, as before the migration. Production stays here until
//     the cutover.
//   * `aws`: Amazon Location Service. The web draws with MapLibre GL and the
//     Amazon Location style, searches places with Places v2, and the server
//     asks Routes v2 (CalculateRoutes) for the truck's trace first.
//
// Pure and free of Node and browser APIs: the web, the app and the Edge
// Function `trip-route-path` import it. The URLs carry the API key in the
// query, as Amazon Location takes it; nothing here logs them.

export const MAPS_PROVIDERS = ['google', 'aws'] as const;
export type MapsProvider = (typeof MAPS_PROVIDERS)[number];

/**
 * The provider an environment variable names. Anything but `aws` (unset,
 * empty, a typo) is `google`: the behaviour of production never changes by
 * accident.
 */
export function parseMapsProvider(value: string | null | undefined): MapsProvider {
  return value?.trim().toLowerCase() === 'aws' ? 'aws' : 'google';
}

/** The region of the Amazon Location keys (infra/src/config.ts deploys to us-east-1). */
export const AWS_LOCATION_DEFAULT_REGION = 'us-east-1';

const REGION = /^[a-z]{2}(?:-[a-z]+)+-\d$/u;

/** A valid region from an environment variable, or the default one. */
export function awsLocationRegion(value: string | null | undefined): string {
  const region = value?.trim().toLowerCase() ?? '';
  return REGION.test(region) ? region : AWS_LOCATION_DEFAULT_REGION;
}

/**
 * The MapLibre style of Amazon Location Maps v2 (GetStyleDescriptor): the
 * Standard style, light unless asked (the web's lines and pins come from the
 * light palette, its lib/map-colors.ts; the app follows its theme), with the
 * information for trucks (heights, weights and restrictions) on top.
 */
export function amazonStyleUrl(
  region: string,
  apiKey: string,
  { truck = true, scheme = 'light' }: { truck?: boolean; scheme?: 'light' | 'dark' } = {},
): string {
  const params = new URLSearchParams({ 'color-scheme': scheme === 'dark' ? 'Dark' : 'Light' });
  if (truck) params.set('travel-modes', 'Truck');
  params.set('key', apiKey);
  return `https://maps.geo.${region}.amazonaws.com/v2/styles/Standard/descriptor?${params.toString()}`;
}

/** The base of Amazon Location Places v2 (Autocomplete, GetPlace). */
export function amazonPlacesBase(region: string): string {
  return `https://places.geo.${region}.amazonaws.com/v2`;
}

/** Amazon Location Routes v2 CalculateRoutes, without the key. */
export function amazonRoutesUrl(region: string): string {
  return `https://routes.geo.${region}.amazonaws.com/v2/routes`;
}
