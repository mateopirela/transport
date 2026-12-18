import { describe, expect, it } from 'vitest';
import {
  LOGISTICS_PERMISSIONS,
  canModifyRate,
  isMarginAllowed,
  hasLogisticsPermission,
  logisticsInvitationSchema,
  type LogisticsStaff,
} from './logistics-team.js';

function staff(overrides: Partial<LogisticsStaff> = {}): LogisticsStaff {
  return {
    isPrimary: false,
    active: true,
    permissions: {},
    maxRateChangePct: 5,
    minMarginPct: 10,
    ...overrides,
  };
}

describe('LOGISTICS_PERMISSIONS', () => {
  it('lists the expected permission catalog', () => {
    expect([...LOGISTICS_PERMISSIONS].sort()).toEqual(
      ['directory', 'finance', 'loads', 'team', 'trips'].sort(),
    );
  });
});

describe('hasLogisticsPermission', () => {
  it('grants every permission to an active primary profile', () => {
    const primary = staff({ isPrimary: true });
    for (const perm of LOGISTICS_PERMISSIONS) {
      expect(hasLogisticsPermission(primary, perm)).toBe(true);
    }
  });

  it('grants only the explicitly enabled permissions to an employee', () => {
    const employee = staff({ permissions: { loads: true, trips: true } });
    expect(hasLogisticsPermission(employee, 'loads')).toBe(true);
    expect(hasLogisticsPermission(employee, 'trips')).toBe(true);
    expect(hasLogisticsPermission(employee, 'finance')).toBe(false);
    expect(hasLogisticsPermission(employee, 'directory')).toBe(false);
    expect(hasLogisticsPermission(employee, 'team')).toBe(false);
  });

  it('treats explicit false as denied', () => {
    const employee = staff({ permissions: { finance: false } });
    expect(hasLogisticsPermission(employee, 'finance')).toBe(false);
  });

  it('denies everything to a deactivated staff member', () => {
    const inactive = staff({
      active: false,
      permissions: { loads: true, finance: true },
    });
    expect(hasLogisticsPermission(inactive, 'loads')).toBe(false);
    expect(hasLogisticsPermission(inactive, 'finance')).toBe(false);
    const inactivePrimary = staff({ active: false, isPrimary: true });
    expect(hasLogisticsPermission(inactivePrimary, 'team')).toBe(false);
  });
});

describe('canModifyRate', () => {
  it('allows changes within the limit, in either direction', () => {
    const employee = staff({ maxRateChangePct: 5 });
    expect(canModifyRate(employee, 3)).toBe(true);
    expect(canModifyRate(employee, -3)).toBe(true);
    expect(canModifyRate(employee, 0)).toBe(true);
  });

  it('allows a change exactly at the limit', () => {
    const employee = staff({ maxRateChangePct: 5 });
    expect(canModifyRate(employee, 5)).toBe(true);
    expect(canModifyRate(employee, -5)).toBe(true);
  });

  it('rejects changes above the limit', () => {
    const employee = staff({ maxRateChangePct: 5 });
    expect(canModifyRate(employee, 5.01)).toBe(false);
    expect(canModifyRate(employee, -10)).toBe(false);
  });

  it('rejects any change when the limit is zero', () => {
    const employee = staff({ maxRateChangePct: 0 });
    expect(canModifyRate(employee, 0.5)).toBe(false);
    expect(canModifyRate(employee, 0)).toBe(true);
  });

  it('does not limit the primary profile', () => {
    const primary = staff({ isPrimary: true, maxRateChangePct: 1 });
    expect(canModifyRate(primary, 50)).toBe(true);
  });

  it('rejects changes from a deactivated member and non-finite deltas', () => {
    expect(canModifyRate(staff({ active: false }), 1)).toBe(false);
    expect(canModifyRate(staff(), Number.NaN)).toBe(false);
    expect(canModifyRate(staff(), Number.POSITIVE_INFINITY)).toBe(false);
  });
});

describe('isMarginAllowed', () => {
  it('allows margins at or above the minimum', () => {
    const employee = staff({ minMarginPct: 10 });
    expect(isMarginAllowed(employee, 10)).toBe(true);
    expect(isMarginAllowed(employee, 25)).toBe(true);
  });

  it('rejects margins below the minimum', () => {
    const employee = staff({ minMarginPct: 10 });
    expect(isMarginAllowed(employee, 9.99)).toBe(false);
    expect(isMarginAllowed(employee, -2)).toBe(false);
  });

  it('does not restrict the primary profile', () => {
    const primary = staff({ isPrimary: true, minMarginPct: 10 });
    expect(isMarginAllowed(primary, 1)).toBe(true);
  });
});

describe('logisticsInvitationSchema', () => {
  const valid = {
    fullName: 'Ana López',
    email: 'ana@example.com',
    phone: '8112345678',
    password: 'Segura#2027pass',
  };

  it('accepts a valid invitation redemption form', () => {
    const result = logisticsInvitationSchema.safeParse(valid);
    expect(result.success).toBe(true);
  });

  it('rejects an empty name', () => {
    const result = logisticsInvitationSchema.safeParse({ ...valid, fullName: '' });
    expect(result.success).toBe(false);
  });

  it('rejects an invalid email', () => {
    const result = logisticsInvitationSchema.safeParse({ ...valid, email: 'no-es-correo' });
    expect(result.success).toBe(false);
  });

  it('rejects an invalid phone number', () => {
    const result = logisticsInvitationSchema.safeParse({ ...valid, phone: '123' });
    expect(result.success).toBe(false);
  });

  it('rejects a short password', () => {
    const result = logisticsInvitationSchema.safeParse({ ...valid, password: 'abc' });
    expect(result.success).toBe(false);
  });

  it('rejects missing fields', () => {
    const result = logisticsInvitationSchema.safeParse({ email: valid.email });
    expect(result.success).toBe(false);
  });
});