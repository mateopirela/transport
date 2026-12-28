import { waveWWebCopy } from '@transport/shared';
import { describe, expect, it } from 'vitest';

import { logisticsRoleChange, logisticsRoleErrorMessage } from './logistics-role';

const e = waveWWebCopy.logisticsRole.errors;

describe('the role of Logística in Usuarios (W3, D39-E1)', () => {
  it('is offered only to an account without a company, and taken from who has it', () => {
    expect(logisticsRoleChange({ role: 'shipper', company_id: null })).toBe('give');
    expect(logisticsRoleChange({ role: 'manager', company_id: null })).toBe('give');
    expect(logisticsRoleChange({ role: 'coordinator', company_id: null })).toBe('give');
    expect(logisticsRoleChange({ role: 'logistics', company_id: null })).toBe('take');
    expect(logisticsRoleChange({ role: 'manager', company_id: 'c' })).toBeNull();
    expect(logisticsRoleChange({ role: 'admin', company_id: null })).toBeNull();
    expect(logisticsRoleChange({ role: 'operator', company_id: null })).toBeNull();
  });

  it('says why the RPC refused, and never the text of the database', () => {
    expect(logisticsRoleErrorMessage({ details: 'logistics_has_company' })).toBe(e.hasCompany);
    expect(logisticsRoleErrorMessage({ details: 'logistics_role_not_allowed' })).toBe(e.notAllowed);
    expect(logisticsRoleErrorMessage({ details: 'other' })).toBe(e.generic);
    expect(logisticsRoleErrorMessage(null)).toBe(e.generic);
  });
});
