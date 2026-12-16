import { describe, expect, it } from 'vitest';

import {
  amazonPlacesBase,
  amazonRoutesUrl,
  amazonStyleUrl,
  awsLocationRegion,
  parseMapsProvider,
} from './provider';

describe('parseMapsProvider (AWS2)', () => {
  it('is aws only when the variable says so', () => {
    expect(parseMapsProvider('aws')).toBe('aws');
    expect(parseMapsProvider(' AWS ')).toBe('aws');
  });

  it.each([undefined, null, '', 'google', 'amazon', 'awss'])(
    'is google for %s (the behaviour of production)',
    (value) => {
      expect(parseMapsProvider(value)).toBe('google');
    },
  );
});

describe('awsLocationRegion', () => {
  it('keeps a valid region and defaults to us-east-1', () => {
    expect(awsLocationRegion('us-west-2')).toBe('us-west-2');
    expect(awsLocationRegion(undefined)).toBe('us-east-1');
    expect(awsLocationRegion('')).toBe('us-east-1');
    expect(awsLocationRegion('evil.com/x')).toBe('us-east-1');
  });
});

describe('Amazon Location URLs', () => {
  it('asks for the light Standard style with the truck layer', () => {
    const url = new URL(amazonStyleUrl('us-east-1', 'k&y'));
    expect(url.origin).toBe('https://maps.geo.us-east-1.amazonaws.com');
    expect(url.pathname).toBe('/v2/styles/Standard/descriptor');
    expect(url.searchParams.get('color-scheme')).toBe('Light');
    expect(url.searchParams.get('travel-modes')).toBe('Truck');
    expect(url.searchParams.get('key')).toBe('k&y');
    expect(
      new URL(amazonStyleUrl('us-east-1', 'k', { truck: false })).searchParams.has('travel-modes'),
    ).toBe(false);
  });

  it('asks for the dark style when the app is dark', () => {
    const url = new URL(amazonStyleUrl('us-east-1', 'k', { scheme: 'dark' }));
    expect(url.searchParams.get('color-scheme')).toBe('Dark');
  });

  it('builds the places and routes endpoints of the region', () => {
    expect(amazonPlacesBase('us-east-1')).toBe('https://places.geo.us-east-1.amazonaws.com/v2');
    expect(amazonRoutesUrl('us-east-1')).toBe(
      'https://routes.geo.us-east-1.amazonaws.com/v2/routes',
    );
  });
});
