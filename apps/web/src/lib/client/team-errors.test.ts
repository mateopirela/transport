import { describe, expect, it } from 'vitest';

import { teamErrorMessage } from './team-errors';

const KNOWN_CODES = [
  'permission_denied',
  'last_admin',
  'invitation_expired',
  'invitation_revoked',
  'invitation_used',
  'invalid_email',
  'member_not_found',
  'member_inactive',
] as const;

describe('teamErrorMessage', () => {
  it('returns a non-empty Spanish message for every known RPC error code', () => {
    for (const code of KNOWN_CODES) {
      const message = teamErrorMessage({ message: code });
      expect(typeof message).toBe('string');
      expect(message.length).toBeGreaterThan(0);
      expect(message).not.toBe(code);
    }
  });

  it('returns distinct messages for different error codes', () => {
    const messages = KNOWN_CODES.map((code) => teamErrorMessage({ message: code }));
    expect(new Set(messages).size).toBe(KNOWN_CODES.length);
  });

  it('matches the code when it is embedded in a longer database message', () => {
    const direct = teamErrorMessage({ message: 'last_admin' });
    expect(teamErrorMessage({ message: 'ERROR: last_admin (P0001)' })).toBe(direct);
  });

  it('falls back to a generic message for unknown errors', () => {
    const fallback = teamErrorMessage({ message: 'something_unexpected' });
    expect(fallback.length).toBeGreaterThan(0);
    expect(fallback).not.toContain('something_unexpected');
    for (const code of KNOWN_CODES) {
      expect(fallback).not.toBe(teamErrorMessage({ message: code }));
    }
  });

  it('falls back to the generic message when there is no error detail', () => {
    const fallback = teamErrorMessage({ message: 'something_unexpected' });
    expect(teamErrorMessage(null)).toBe(fallback);
    expect(teamErrorMessage(undefined)).toBe(fallback);
    expect(teamErrorMessage({})).toBe(fallback);
  });

  it('does not leak raw database details to the user', () => {
    const message = teamErrorMessage({
      message: 'duplicate key value violates unique constraint "client_members_pkey"',
    });
    expect(message).not.toContain('client_members_pkey');
    expect(message).not.toContain('constraint');
  });
});