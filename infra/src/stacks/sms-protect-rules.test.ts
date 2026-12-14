import { mkdtempSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  MIN_KNOWN_COUNTRIES,
  PROTECT_RULES_HANDLER,
  SMS_DESTINATION_COUNTRY,
} from './sms-protect-rules.js';

type Rules = Record<string, { ProtectStatus: string }>;
interface Api {
  get(id: string): Promise<Rules>;
  update(id: string, updates: Rules): Promise<unknown>;
}
interface HandlerModule {
  run(
    event: Record<string, unknown>,
    api: Api,
  ): Promise<{ PhysicalResourceId: string; Data?: Record<string, string> }>;
}

// Loads the inline source exactly as Lambda does (CommonJS index.js).
const dir = mkdtempSync(join(tmpdir(), 'transport-protect-'));
const file = join(dir, 'index.cjs');
writeFileSync(file, PROTECT_RULES_HANDLER);
const handler = createRequire(import.meta.url)(file) as HandlerModule;

/** Fake End User Messaging: the default rule set allows every country. */
function fakeApi(countries: string[], options: { ignoreUpdatesFor?: string } = {}) {
  const rules: Rules = Object.fromEntries(countries.map((c) => [c, { ProtectStatus: 'ALLOW' }]));
  const calls: Rules[] = [];
  const api: Api = {
    get: (id) => {
      expect(id).toBe('protect-1');
      return Promise.resolve(structuredClone(rules));
    },
    update: (id, updates) => {
      expect(id).toBe('protect-1');
      expect(Object.keys(updates).length).toBeLessThanOrEqual(300);
      calls.push(updates);
      for (const [c, r] of Object.entries(updates)) {
        if (c !== options.ignoreUpdatesFor) rules[c] = r;
      }
      return Promise.resolve({});
    },
  };
  return { api, rules, calls };
}

const COUNTRIES = Array.from({ length: 26 * 26 }, (_, i) =>
  String.fromCharCode(65 + Math.floor(i / 26), 65 + (i % 26)),
).slice(0, 320);
if (!COUNTRIES.includes('MX')) COUNTRIES.push('MX');

const create = {
  RequestType: 'Create',
  ResourceProperties: { ProtectConfigurationId: 'protect-1', AllowedCountry: 'MX' },
};

describe('SMS protect rules handler', () => {
  it('blocks every country the service knows except Mexico', async () => {
    const { api, rules, calls } = fakeApi(COUNTRIES);
    const result = await handler.run(create, api);
    expect(rules.MX).toEqual({ ProtectStatus: 'ALLOW' });
    const open = Object.entries(rules).filter(([, r]) => r.ProtectStatus !== 'BLOCK');
    expect(open.map(([c]) => c)).toEqual([SMS_DESTINATION_COUNTRY]);
    // More than 300 changes go in several calls.
    expect(calls.length).toBe(2);
    expect(result).toEqual({
      PhysicalResourceId: 'protect-1/sms/MX',
      Data: { BlockedCountries: String(COUNTRIES.length - 1) },
    });
  });

  it('changes nothing on a second run', async () => {
    const { api, calls } = fakeApi(COUNTRIES);
    await handler.run(create, api);
    const before = calls.length;
    await handler.run({ ...create, RequestType: 'Update' }, api);
    expect(calls.length).toBe(before);
  });

  it('turns FILTER and MONITOR into BLOCK and a blocked Mexico into ALLOW', async () => {
    const { api, rules } = fakeApi(COUNTRIES);
    rules.US = { ProtectStatus: 'FILTER' };
    rules.GB = { ProtectStatus: 'MONITOR' };
    rules.MX = { ProtectStatus: 'BLOCK' };
    await handler.run(create, api);
    expect(rules.US).toEqual({ ProtectStatus: 'BLOCK' });
    expect(rules.GB).toEqual({ ProtectStatus: 'BLOCK' });
    expect(rules.MX).toEqual({ ProtectStatus: 'ALLOW' });
  });

  it('fails when the service returns too few countries', async () => {
    const { api, calls } = fakeApi(['MX', 'US', 'GB']);
    await expect(handler.run(create, api)).rejects.toThrow(/lists 3 countries/);
    expect(calls).toHaveLength(0);
    expect(MIN_KNOWN_COUNTRIES).toBeGreaterThan(3);
  });

  it('fails when Mexico is not in the list', async () => {
    const { api } = fakeApi(COUNTRIES.filter((c) => c !== 'MX'));
    await expect(handler.run(create, api)).rejects.toThrow(/and not MX/);
  });

  it('fails when a country is still open after the update', async () => {
    const { api } = fakeApi(COUNTRIES, { ignoreUpdatesFor: 'AB' });
    await expect(handler.run(create, api)).rejects.toThrow(/not as expected after the update: AB/);
  });

  it('fails when the second read leaves out countries', async () => {
    const { api } = fakeApi(COUNTRIES);
    let reads = 0;
    const shortRead: Api = {
      ...api,
      get: async (id) => {
        reads += 1;
        const rules = await api.get(id);
        // Only Mexico comes back on the check.
        return reads === 1 ? rules : { MX: rules.MX ?? { ProtectStatus: 'ALLOW' } };
      },
    };
    await expect(handler.run(create, shortRead)).rejects.toThrow(
      /not as expected after the update: AA,/,
    );
  });

  it('leaves the rules alone on delete', async () => {
    const { api, calls } = fakeApi(COUNTRIES);
    const result = await handler.run(
      { RequestType: 'Delete', PhysicalResourceId: 'protect-1/sms/MX', ResourceProperties: {} },
      api,
    );
    expect(result).toEqual({ PhysicalResourceId: 'protect-1/sms/MX' });
    expect(calls).toHaveLength(0);
  });

  it('fits in an inline ZipFile (4 KB)', () => {
    expect(Buffer.byteLength(PROTECT_RULES_HANDLER)).toBeLessThan(4096);
  });
});
