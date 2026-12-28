import { readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it, vi } from 'vitest';
import { EDGE_FUNCTIONS, NOT_PORTED } from './catalog.ts';
import {
  createSecretsLoader,
  parseSecretObject,
  SECRET_TTL_MS,
  secretArnsFrom,
  type SecretReader,
} from './secrets.ts';

describe('parseSecretObject', () => {
  it('keeps only NAME: string pairs', () => {
    expect(
      parseSecretObject('{"SUPABASE_URL":"https://x","lower":"no","NUM":1,"OK_2":"y"}'),
    ).toEqual({ SUPABASE_URL: 'https://x', OK_2: 'y' });
  });

  it('rejects what is not a JSON object', () => {
    expect(parseSecretObject(undefined)).toBeNull();
    expect(parseSecretObject('not json')).toBeNull();
    expect(parseSecretObject('[1]')).toBeNull();
    expect(parseSecretObject('"text"')).toBeNull();
  });
});

describe('secretArnsFrom', () => {
  it('splits and trims', () => {
    expect(secretArnsFrom(' a , b,,')).toEqual(['a', 'b']);
    expect(secretArnsFrom(undefined)).toEqual([]);
  });
});

describe('createSecretsLoader', () => {
  it('merges in order, caches for five minutes and reads again after', async () => {
    let clock = 0;
    const read = vi.fn<SecretReader>((arn) =>
      Promise.resolve(arn === 'data' ? '{"A":"1","B":"data"}' : '{"B":"own"}'),
    );
    const load = createSecretsLoader(
      ['data', 'own'],
      read,
      () => undefined,
      () => clock,
    );
    expect(await load()).toEqual({ A: '1', B: 'own' });
    clock = SECRET_TTL_MS - 1;
    await load();
    expect(read).toHaveBeenCalledTimes(2);
    clock = SECRET_TTL_MS;
    await load();
    expect(read).toHaveBeenCalledTimes(4);
  });

  it('leaves out a secret it cannot read, logs no value and retries next time', async () => {
    const warnings: Record<string, unknown>[] = [];
    let fail = true;
    const read: SecretReader = (arn) => {
      if (arn === 'own' && fail) return Promise.reject(new Error('AccessDenied: secret-value'));
      return Promise.resolve(arn === 'data' ? '{"A":"1"}' : '{"KEY":"secret-value"}');
    };
    const load = createSecretsLoader(['data', 'own'], read, (msg, fields) =>
      warnings.push({ msg, ...fields }),
    );
    expect(await load()).toEqual({ A: '1' });
    expect(JSON.stringify(warnings)).not.toContain('secret-value');
    expect(warnings).toEqual([{ msg: 'secret could not be read', secret: 1, error: 'Error' }]);
    fail = false;
    expect(await load()).toEqual({ A: '1', KEY: 'secret-value' });
  });
});

describe('catalog', () => {
  const functionsDir = join(
    fileURLToPath(new URL('.', import.meta.url)),
    '..',
    '..',
    '..',
    'supabase',
    'functions',
  );
  const entriesDir = join(fileURLToPath(new URL('.', import.meta.url)), 'entries');

  it('accounts for every Edge Function: ported or explained', () => {
    const folders = readdirSync(functionsDir).filter(
      (name) => !name.startsWith('_') && statSync(join(functionsDir, name)).isDirectory(),
    );
    const listed = [...EDGE_FUNCTIONS.map((spec) => spec.name), ...Object.keys(NOT_PORTED)];
    expect(listed.sort()).toEqual(folders.sort());
  });

  it('has one entry file per ported function', () => {
    const entries = readdirSync(entriesDir).map((file) => file.replace(/\.ts$/u, ''));
    expect(entries.sort()).toEqual(EDGE_FUNCTIONS.map((spec) => spec.name).sort());
  });

  it('gives a generated dispatch secret to the cron functions only', () => {
    for (const spec of EDGE_FUNCTIONS) {
      expect(spec.generatedSecret !== undefined).toBe(spec.kind === 'invoke');
    }
  });
});
