import { describe, expect, it, vi } from 'vitest';
import { findSupabaseUserByEmail, secretLoader, type SupabaseAuthConfig } from './supabase.js';

const CONFIG: SupabaseAuthConfig = {
  url: 'https://project.supabase.co',
  anonKey: 'anon-key',
  serviceRoleKey: 'service-key',
};

const SECRET = JSON.stringify({
  url: CONFIG.url,
  anonKey: CONFIG.anonKey,
  serviceRoleKey: CONFIG.serviceRoleKey,
});

function pages(list: unknown[][]) {
  return vi.fn(async (url: string) => {
    const page = Number(new URL(url).searchParams.get('page'));
    return new Response(JSON.stringify({ users: list[page - 1] ?? [] }), { status: 200 });
  });
}

const others = (n: number, prefix: string) =>
  Array.from({ length: n }, (_, i) => ({
    id: `${prefix}${i}`,
    email: `${prefix}${i}ana@example.com`,
  }));

describe('findSupabaseUserByEmail', () => {
  it('reads the next pages until it finds the exact email', async () => {
    const fetchMock = pages([
      others(100, 'a'),
      [...others(40, 'b'), { id: 'target', email: 'Ana@Example.com' }],
    ]);
    const user = await findSupabaseUserByEmail(
      CONFIG,
      'ana@example.com',
      fetchMock as unknown as typeof fetch,
      1000,
    );
    expect(user).toMatchObject({ id: 'target' });
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it('answers null only after a short page without the email', async () => {
    const fetchMock = pages([others(100, 'a'), others(3, 'b')]);
    expect(
      await findSupabaseUserByEmail(
        CONFIG,
        'ana@example.com',
        fetchMock as unknown as typeof fetch,
        1000,
      ),
    ).toBeNull();
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it('fails closed when the partial matches never end', async () => {
    const fetchMock = vi.fn(
      async () => new Response(JSON.stringify({ users: others(100, 'x') }), { status: 200 }),
    );
    await expect(
      findSupabaseUserByEmail(
        CONFIG,
        'ana@example.com',
        fetchMock as unknown as typeof fetch,
        1000,
      ),
    ).rejects.toThrow('Too many partial matches');
  });
});

describe('secretLoader', () => {
  it('keeps the values for a while and then reads the secret again', async () => {
    let now = 0;
    let value: string | undefined = SECRET;
    const read = vi.fn(async () => value);
    const load = secretLoader('arn', { read, now: () => now, ttlMs: 1000 });

    expect(await load()).toMatchObject({ serviceRoleKey: 'service-key' });
    now = 500;
    expect(await load()).toMatchObject({ serviceRoleKey: 'service-key' });
    expect(read).toHaveBeenCalledTimes(1);

    // The secret is emptied at the shutdown of Supabase: the warm Lambda
    // stops looking at Supabase once the values expire.
    value = '';
    now = 1000;
    expect(await load()).toBeNull();
    expect(read).toHaveBeenCalledTimes(2);
  });

  it('never keeps an empty secret or a failed read', async () => {
    const read = vi
      .fn<() => Promise<string | undefined>>()
      .mockResolvedValueOnce(undefined)
      .mockRejectedValueOnce(Object.assign(new Error('denied'), { name: 'AccessDenied' }))
      .mockResolvedValueOnce(SECRET);
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const load = secretLoader('arn', { read, now: () => 0 });
    expect(await load()).toBeNull();
    await expect(load()).rejects.toThrow('denied');
    expect(await load()).toMatchObject({ url: CONFIG.url });
    expect(read).toHaveBeenCalledTimes(3);
  });
});
