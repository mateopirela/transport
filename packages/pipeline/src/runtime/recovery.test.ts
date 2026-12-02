import { describe, expect, it } from 'vitest';

import { MAX_RETRIES, recoveryAction, runRecovery } from './recovery';

describe('recoveryAction', () => {
  it('starts a stuck pending request again until the retries run out', () => {
    expect(recoveryAction('pending', 0)).toBe('retry');
    expect(recoveryAction('pending', MAX_RETRIES)).toBe('cancelled');
  });

  it('rejects a request whose run was lost mid-way', () => {
    for (const status of ['planning', 'planned', 'coding', 'reviewing', 'fixing'] as const) {
      expect(recoveryAction(status, 0)).toBe('rejected');
    }
  });

  it('cancels where the state machine does not allow rejected', () => {
    expect(recoveryAction('coded', 0)).toBe('cancelled');
    expect(recoveryAction('approved', 0)).toBe('cancelled');
  });

  it('leaves finished requests alone', () => {
    for (const status of ['notified', 'merged', 'rejected', 'cancelled'] as const) {
      expect(recoveryAction(status, 0)).toBe('none');
    }
  });
});

describe('runRecovery', () => {
  const noLaunch = (): Promise<void> => Promise.resolve();
  const old = '2026-01-01T00:00:00.000Z';
  const request = (id: string, status: string) => ({ id, status, updated_at: old });

  /** Just enough of the Supabase client for runRecovery. */
  function fakeDb(rows: unknown[], rpc: (args: Record<string, unknown>) => unknown) {
    const calls: Record<string, unknown>[] = [];
    const db = {
      from: (table: string) => {
        if (table === 'pipeline_requests') {
          return {
            select: () => ({ not: () => ({ lt: async () => ({ data: rows, error: null }) }) }),
          };
        }
        return {
          select: () => ({ eq: () => ({ eq: async () => ({ count: 0, error: null }) }) }),
          insert: async () => ({ error: null }),
        };
      },
      rpc: async (_name: string, args: Record<string, unknown>) => {
        calls.push(args);
        return { data: rpc(args), error: null };
      },
    };
    return { db: db as unknown as Parameters<typeof runRecovery>[0], calls };
  }

  it('closes through the guarded RPC with the status and updated_at it selected', async () => {
    const { db, calls } = fakeDb([request('a', 'coding')], () => true);
    const summary = await runRecovery(db, noLaunch);
    expect(summary).toMatchObject({ stuck: 1, closed: 1, skipped: 0, failed: 0 });
    expect(calls[0]).toMatchObject({
      p_request_id: 'a',
      p_expected_status: 'coding',
      p_expected_updated_at: old,
      p_new_status: 'rejected',
    });
  });

  it('counts a request that moved since it was selected as skipped', async () => {
    const { db } = fakeDb([request('a', 'coding')], () => false);
    const summary = await runRecovery(db, noLaunch);
    expect(summary).toMatchObject({ closed: 0, skipped: 1, failed: 0 });
  });

  it('keeps going after one request fails', async () => {
    const { db } = fakeDb([request('a', 'pending'), request('b', 'coding')], () => false);
    const summary = await runRecovery(db, async () => {
      throw new Error('launch failed');
    });
    expect(summary).toMatchObject({ stuck: 2, failed: 1, skipped: 1 });
  });
});
