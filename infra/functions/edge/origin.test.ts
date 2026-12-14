import { describe, expect, it, vi } from 'vitest';
import { ORIGIN_SECRET_NAME, originSecretLoader } from './origin.ts';

describe('originSecretLoader', () => {
  it('reads the value once and keeps it for five minutes', async () => {
    const read = vi.fn(() => Promise.resolve(JSON.stringify({ [ORIGIN_SECRET_NAME]: 'abc' })));
    const load = originSecretLoader(read, 'arn:secret');
    expect(await load()).toBe('abc');
    expect(await load()).toBe('abc');
    expect(read).toHaveBeenCalledTimes(1);
    expect(read).toHaveBeenCalledWith('arn:secret');
  });

  it('is null without a secret id, an empty value, other JSON or a read error', async () => {
    expect(await originSecretLoader(() => Promise.resolve('{}'), '')()).toBeNull();
    const empty = JSON.stringify({ [ORIGIN_SECRET_NAME]: '' });
    expect(await originSecretLoader(() => Promise.resolve(empty), 'id')()).toBeNull();
    expect(await originSecretLoader(() => Promise.resolve('"text"'), 'id')()).toBeNull();
    expect(await originSecretLoader(() => Promise.resolve(undefined), 'id')()).toBeNull();
    expect(await originSecretLoader(() => Promise.reject(new Error('denied')), 'id')()).toBeNull();
  });

  it('reads again after a failed read instead of caching the failure', async () => {
    let fail = true;
    const read = vi.fn(() =>
      fail
        ? Promise.reject(new Error('throttled'))
        : Promise.resolve(JSON.stringify({ [ORIGIN_SECRET_NAME]: 'abc' })),
    );
    const load = originSecretLoader(read, 'arn:secret');
    expect(await load()).toBeNull();
    fail = false;
    expect(await load()).toBe('abc');
    expect(read).toHaveBeenCalledTimes(2);
  });
});
