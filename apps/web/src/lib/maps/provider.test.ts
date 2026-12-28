import { afterEach, describe, expect, it, vi } from 'vitest';

import { amazonLocationRegion, mapsConfig, webMapsProvider } from './provider';

afterEach(() => {
  vi.unstubAllEnvs();
});

describe('mapsConfig (AWS2)', () => {
  it('uses Google by default, with its key', () => {
    vi.stubEnv('NEXT_PUBLIC_MAPS_PROVIDER', '');
    vi.stubEnv('NEXT_PUBLIC_GOOGLE_MAPS_API_KEY', 'google-key');
    vi.stubEnv('NEXT_PUBLIC_AWS_LOCATION_API_KEY', 'aws-key');
    expect(webMapsProvider()).toBe('google');
    expect(mapsConfig()).toEqual({ provider: 'google', key: 'google-key' });
  });

  it('uses Amazon Location only when the build says aws, with its own key', () => {
    vi.stubEnv('NEXT_PUBLIC_MAPS_PROVIDER', 'aws');
    vi.stubEnv('NEXT_PUBLIC_GOOGLE_MAPS_API_KEY', 'google-key');
    vi.stubEnv('NEXT_PUBLIC_AWS_LOCATION_API_KEY', 'aws-key');
    expect(mapsConfig()).toEqual({ provider: 'aws', key: 'aws-key' });
  });

  it('is not configured without the key of the chosen provider', () => {
    vi.stubEnv('NEXT_PUBLIC_MAPS_PROVIDER', 'aws');
    vi.stubEnv('NEXT_PUBLIC_GOOGLE_MAPS_API_KEY', 'google-key');
    vi.stubEnv('NEXT_PUBLIC_AWS_LOCATION_API_KEY', '');
    expect(mapsConfig()).toBeNull();
  });

  it('reads the region, us-east-1 by default', () => {
    vi.stubEnv('NEXT_PUBLIC_AWS_LOCATION_REGION', '');
    expect(amazonLocationRegion()).toBe('us-east-1');
    vi.stubEnv('NEXT_PUBLIC_AWS_LOCATION_REGION', 'us-west-2');
    expect(amazonLocationRegion()).toBe('us-west-2');
  });
});
