import { describe, expect, it } from 'vitest';

import {
  isAppUpdateUrl,
  isAppVersion,
  isAppVersionOutdated,
  parseAppRequirements,
} from './app-version';

describe('isAppVersion', () => {
  it('takes three numbers and nothing else', () => {
    for (const ok of ['0.1.0', '1.2.3', '10.20.9999']) expect(isAppVersion(ok)).toBe(true);
    for (const bad of [
      '',
      '1',
      '1.2',
      '1.2.3.4',
      'v1.2.3',
      '1.2.3-beta',
      ' 1.2.3',
      '01.2.3',
      1,
      null,
    ])
      expect(isAppVersion(bad)).toBe(false);
    expect(isAppVersion('1.2.3\n')).toBe(false);
  });
});

describe('isAppVersionOutdated', () => {
  it('compares number by number, not as text', () => {
    expect(isAppVersionOutdated('0.9.0', '0.10.0')).toBe(true);
    expect(isAppVersionOutdated('0.10.0', '0.9.0')).toBe(false);
    expect(isAppVersionOutdated('1.0.0', '0.9.9')).toBe(false);
    expect(isAppVersionOutdated('0.1.9', '0.2.0')).toBe(true);
    expect(isAppVersionOutdated('1.2.3', '1.2.4')).toBe(true);
  });

  it('lets the minimum version itself in', () => {
    expect(isAppVersionOutdated('0.2.0', '0.2.0')).toBe(false);
  });

  it('blocks nobody without a minimum or with a version it cannot read', () => {
    expect(isAppVersionOutdated('0.1.0', null)).toBe(false);
    expect(isAppVersionOutdated('0.1.0', 'mañana')).toBe(false);
    expect(isAppVersionOutdated(undefined, '9.0.0')).toBe(false);
    expect(isAppVersionOutdated('dev', '9.0.0')).toBe(false);
  });
});

describe('isAppUpdateUrl', () => {
  it('opens only the stores and the builds of EAS, over https', () => {
    for (const ok of [
      'https://apps.apple.com/mx/app/transport/id123',
      'https://testflight.apple.com/join/AbC123',
      'https://play.google.com/store/apps/details?id=mx.transport.app',
      'https://expo.dev/accounts/a/projects/transport/builds/7c3c798d',
    ])
      expect(isAppUpdateUrl(ok)).toBe(true);
    for (const bad of [
      'http://apps.apple.com/app/id1',
      'https://apps.apple.com',
      'https://apps.apple.com.evil.test/x',
      'https://apps.apple.com@evil.test/x',
      'https://evil.test/?u=https://apps.apple.com/x',
      'javascript:alert(1)',
      `https://expo.dev/${'a'.repeat(300)}`,
      null,
    ])
      expect(isAppUpdateUrl(bad)).toBe(false);
  });
});

describe('parseAppRequirements', () => {
  it('reads the answer of the RPC', () => {
    expect(
      parseAppRequirements({
        minVersion: '0.2.0',
        updateUrl: 'https://testflight.apple.com/join/x',
      }),
    ).toEqual({ minVersion: '0.2.0', updateUrl: 'https://testflight.apple.com/join/x' });
    expect(parseAppRequirements({ minVersion: null, updateUrl: null })).toEqual({
      minVersion: null,
      updateUrl: null,
    });
  });

  it('drops a value it would not accept and refuses another shape', () => {
    expect(parseAppRequirements({ minVersion: '2', updateUrl: 'https://evil.test/x' })).toEqual({
      minVersion: null,
      updateUrl: null,
    });
    expect(parseAppRequirements(null)).toBeNull();
    expect(parseAppRequirements('0.2.0')).toBeNull();
    expect(parseAppRequirements({ message: 'not found' })).toBeNull();
  });
});
