import { describe, expect, it } from 'vitest';

import {
  DEFAULT_EMPLOYEE_PERMISSIONS,
  GRANTABLE_PERMISSION_KEYS,
  LOGISTICS_PERMISSION_KEYS,
  OWNER_ONLY_PERMISSION_KEYS,
  canAccess,
  isGrantablePermission,
  logisticsPermissionUpdateSchema,
} from './logistics-permissions';

const USER_ID = '00000000-0000-4000-8000-000000000001';

describe('LOGISTICS_PERMISSION_KEYS', () => {
  it('includes every logistics tab key', () => {
    for (const key of [
      'tab:cargas',
      'tab:viajes',
      'tab:notificaciones',
      'tab:finanzas',
      'tab:equipo',
    ]) {
      expect(LOGISTICS_PERMISSION_KEYS).toContain(key);
    }
  });

  it('has no duplicates', () => {
    expect(new Set(LOGISTICS_PERMISSION_KEYS).size).toBe(LOGISTICS_PERMISSION_KEYS.length);
  });
});

describe('owner-only rule', () => {
  it('marks finanzas and equipo as owner-only', () => {
    expect(OWNER_ONLY_PERMISSION_KEYS).toContain('tab:finanzas');
    expect(OWNER_ONLY_PERMISSION_KEYS).toContain('tab:equipo');
  });

  it('never lists owner-only keys as grantable', () => {
    for (const key of OWNER_ONLY_PERMISSION_KEYS) {
      expect(GRANTABLE_PERMISSION_KEYS).not.toContain(key);
      expect(isGrantablePermission(key)).toBe(false);
    }
  });

  it('allows granting the operational tabs', () => {
    expect(isGrantablePermission('tab:cargas')).toBe(true);
    expect(isGrantablePermission('tab:viajes')).toBe(true);
    expect(isGrantablePermission('tab:notificaciones')).toBe(true);
  });

  it('rejects unknown keys as grantable', () => {
    expect(isGrantablePermission('tab:unknown')).toBe(false);
    expect(isGrantablePermission('')).toBe(false);
  });
});

describe('DEFAULT_EMPLOYEE_PERMISSIONS', () => {
  it('never includes owner-only keys', () => {
    for (const key of OWNER_ONLY_PERMISSION_KEYS) {
      expect(DEFAULT_EMPLOYEE_PERMISSIONS).not.toContain(key);
    }
  });

  it('only contains known keys', () => {
    for (const key of DEFAULT_EMPLOYEE_PERMISSIONS) {
      expect(LOGISTICS_PERMISSION_KEYS).toContain(key);
    }
  });
});

describe('canAccess', () => {
  it('gives the owner access to every key without stored grants', () => {
    for (const key of LOGISTICS_PERMISSION_KEYS) {
      expect(canAccess([], key, true)).toBe(true);
    }
  });

  it('gives employees only their grants', () => {
    const granted = ['tab:cargas'] as const;
    expect(canAccess([...granted], 'tab:cargas', false)).toBe(true);
    expect(canAccess([...granted], 'tab:viajes', false)).toBe(false);
    expect(canAccess([...granted], 'tab:notificaciones', false)).toBe(false);
  });

  it('denies everything to an employee with no grants', () => {
    for (const key of LOGISTICS_PERMISSION_KEYS) {
      expect(canAccess([], key, false)).toBe(false);
    }
  });

  it('denies owner-only tabs to employees even if the key is present', () => {
    expect(canAccess(['tab:finanzas'], 'tab:finanzas', false)).toBe(false);
    expect(canAccess(['tab:equipo'], 'tab:equipo', false)).toBe(false);
    expect(canAccess([...LOGISTICS_PERMISSION_KEYS], 'tab:finanzas', false)).toBe(false);
  });

  it('does not let one grant imply another', () => {
    expect(canAccess(['tab:viajes'], 'tab:finanzas', false)).toBe(false);
    expect(canAccess(['tab:viajes'], 'tab:equipo', false)).toBe(false);
  });
});

describe('logisticsPermissionUpdateSchema', () => {
  it('accepts a valid payload with grantable keys', () => {
    const result = logisticsPermissionUpdateSchema.safeParse({
      userId: USER_ID,
      permissions: ['tab:cargas', 'tab:viajes'],
    });
    expect(result.success).toBe(true);
  });

  it('accepts an empty permission list (revoke all)', () => {
    const result = logisticsPermissionUpdateSchema.safeParse({
      userId: USER_ID,
      permissions: [],
    });
    expect(result.success).toBe(true);
  });

  it('rejects granting finanzas', () => {
    const result = logisticsPermissionUpdateSchema.safeParse({
      userId: USER_ID,
      permissions: ['tab:finanzas'],
    });
    expect(result.success).toBe(false);
  });

  it('rejects granting equipo', () => {
    const result = logisticsPermissionUpdateSchema.safeParse({
      userId: USER_ID,
      permissions: ['tab:cargas', 'tab:equipo'],
    });
    expect(result.success).toBe(false);
  });

  it('rejects unknown keys', () => {
    const result = logisticsPermissionUpdateSchema.safeParse({
      userId: USER_ID,
      permissions: ['tab:does-not-exist'],
    });
    expect(result.success).toBe(false);
  });

  it('rejects an invalid user id', () => {
    const result = logisticsPermissionUpdateSchema.safeParse({
      userId: 'not-a-uuid',
      permissions: ['tab:cargas'],
    });
    expect(result.success).toBe(false);
  });

  it('rejects a missing permissions field', () => {
    const result = logisticsPermissionUpdateSchema.safeParse({ userId: USER_ID });
    expect(result.success).toBe(false);
  });
});