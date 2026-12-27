import { describe, expect, it } from 'vitest';

import { USER_ROLES } from './enums';
import {
  canSeeCollections,
  CARRIER_STAFF_ROLES,
  isCarrierStaff,
  isManager,
  isPlatformStaff,
  staffRoleForCompanyType,
} from './roles';

describe('roles', () => {
  it('has the manager and coordinator roles, and no carrier role', () => {
    expect(USER_ROLES).toEqual([
      'shipper',
      'manager',
      'coordinator',
      'operator',
      'admin',
      'logistics',
      'logistics_employee',
    ]);
    expect(CARRIER_STAFF_ROLES).toEqual(['manager', 'coordinator']);
  });

  it('isCarrierStaff is true only for the manager and the coordinator', () => {
    expect(USER_ROLES.filter((role) => isCarrierStaff(role))).toEqual(['manager', 'coordinator']);
    expect(isCarrierStaff(null)).toBe(false);
    expect(isCarrierStaff(undefined)).toBe(false);
  });

  it('isPlatformStaff is true only for the admin, logistics and its employees', () => {
    expect(USER_ROLES.filter((role) => isPlatformStaff(role))).toEqual([
      'admin',
      'logistics',
      'logistics_employee',
    ]);
    expect(isPlatformStaff(null)).toBe(false);
  });

  it('isManager is true only for the manager', () => {
    expect(USER_ROLES.filter((role) => isManager(role))).toEqual(['manager']);
    expect(isManager(null)).toBe(false);
  });

  it('Cobranza is only for the manager (D53)', () => {
    expect(USER_ROLES.filter((role) => canSeeCollections(role))).toEqual(['manager']);
    expect(canSeeCollections(null)).toBe(false);
    expect(canSeeCollections(undefined)).toBe(false);
  });

  it('maps a company type to the role of its staff', () => {
    expect(staffRoleForCompanyType('shipper')).toBe('shipper');
    expect(staffRoleForCompanyType('carrier')).toBe('manager');
  });
});
