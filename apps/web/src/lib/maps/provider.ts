// Which maps provider the web uses (AWS2, D60): Google Maps by default (what
// production shows until the cutover) or Amazon Location with
// NEXT_PUBLIC_MAPS_PROVIDER=aws. Each provider has its own public key,
// restricted by HTTP referrer (Google Cloud; infra/src/stacks/location-stack.ts
// for Amazon). Without the key of the chosen provider, the screens show
// their fallback (the diagram, the preset cities).
import { awsLocationRegion, parseMapsProvider, type MapsProvider } from '@transport/shared';

import { googleMapsKey } from '@/lib/google-maps';

/** The provider of the build (NEXT_PUBLIC_ variables are inlined at build time). */
export function webMapsProvider(): MapsProvider {
  return parseMapsProvider(process.env.NEXT_PUBLIC_MAPS_PROVIDER);
}

/** The browser key of Amazon Location, or null when it is not configured. */
export function amazonLocationKey(): string | null {
  return process.env.NEXT_PUBLIC_AWS_LOCATION_API_KEY?.trim() || null;
}

/** The region of that key (us-east-1 unless NEXT_PUBLIC_AWS_LOCATION_REGION says otherwise). */
export function amazonLocationRegion(): string {
  return awsLocationRegion(process.env.NEXT_PUBLIC_AWS_LOCATION_REGION);
}

/** The provider and its key, or null when the chosen provider has no key. */
export function mapsConfig(): { provider: MapsProvider; key: string } | null {
  const provider = webMapsProvider();
  const key = provider === 'aws' ? amazonLocationKey() : googleMapsKey();
  return key ? { provider, key } : null;
}
