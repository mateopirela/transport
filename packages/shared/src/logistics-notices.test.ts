import { readFileSync } from 'node:fs';
import { join } from 'node:path';

import { describe, expect, it } from 'vitest';

import {
  LOGISTICS_NOTICE_PERMISSION,
  LOGISTICS_PRINCIPAL_ONLY_NOTICES,
  logisticsNoticeReaches,
} from './logistics-notices';
import { isLogisticsPermission } from './logistics-permissions';

describe('who of Logística hears a notice', () => {
  const employee = (permissions: string[], active = true) => ({
    principal: false,
    active,
    permissions,
  });

  it('gives the principal every notice', () => {
    for (const type of [
      ...Object.keys(LOGISTICS_NOTICE_PERMISSION),
      ...LOGISTICS_PRINCIPAL_ONLY_NOTICES,
    ]) {
      expect(logisticsNoticeReaches(type, { principal: true, permissions: [] })).toBe(true);
    }
  });

  it('gives an employee only the notices of what their permissions open', () => {
    expect(logisticsNoticeReaches('document_expiring', employee(['directory.view']))).toBe(true);
    expect(logisticsNoticeReaches('document_expiring', employee(['directory.verify']))).toBe(false);
    expect(logisticsNoticeReaches('offer_received', employee(['loads.view']))).toBe(true);
    expect(logisticsNoticeReaches('offer_received', employee(['trips.view']))).toBe(false);
    expect(logisticsNoticeReaches('incident_reported', employee(['trips.view']))).toBe(true);
    expect(logisticsNoticeReaches('verification_pending', employee(['directory.verify']))).toBe(
      true,
    );
  });

  it('cuts the notices when the permission is taken away or the employee is inactive', () => {
    expect(logisticsNoticeReaches('document_expiring', employee([]))).toBe(false);
    expect(logisticsNoticeReaches('document_expiring', employee(['directory.view'], false))).toBe(
      false,
    );
    expect(logisticsNoticeReaches('margin_approval_decided', employee([], false))).toBe(false);
  });

  it('gives the notices of Finanzas only with their keys, and never the margin approval to decide', () => {
    const all = employee(['loads.view', 'trips.view', 'directory.view', 'directory.verify']);
    for (const type of LOGISTICS_PRINCIPAL_ONLY_NOTICES) {
      expect(logisticsNoticeReaches(type, all)).toBe(false);
    }
    expect(logisticsNoticeReaches('freight_overdue', all)).toBe(false);
    expect(logisticsNoticeReaches('quick_pay_requested', all)).toBe(false);
    expect(logisticsNoticeReaches('freight_overdue', employee(['finance.view']))).toBe(true);
    expect(logisticsNoticeReaches('quick_pay_requested', employee(['finance.view']))).toBe(false);
    expect(logisticsNoticeReaches('quick_pay_requested', employee(['finance.authorize']))).toBe(
      false,
    );
    expect(
      logisticsNoticeReaches(
        'quick_pay_requested',
        employee(['finance.view', 'finance.authorize']),
      ),
    ).toBe(true);
    expect(logisticsNoticeReaches('company_approved', all)).toBe(false);
    expect(logisticsNoticeReaches('toString', all)).toBe(false);
  });

  it('only names permissions that exist', () => {
    for (const needed of Object.values(LOGISTICS_NOTICE_PERMISSION)) {
      expect(needed === 'any' || isLogisticsPermission(needed)).toBe(true);
    }
  });

  it('is the table of Postgres (logistics_notice_perm)', () => {
    const sql = readFileSync(
      join(__dirname, '../../../supabase/migrations/20261231001000_logistics_notifications.sql'),
      'utf8',
    );
    const body = sql.slice(sql.indexOf('select case p_type::text'), sql.indexOf('end;\n$$;'));
    const fromSql = Object.fromEntries(
      [...body.matchAll(/when '([a-z_]+)' then '([a-z_.]*)'/g)].map(([, type, perm]) => [
        type,
        perm === '' ? 'any' : perm,
      ]),
    );
    // Added to the function by a later migration (N2).
    const later = readFileSync(
      join(__dirname, '../../../supabase/migrations/20270105000100_client_load.sql'),
      'utf8',
    );
    const added = /when '(coverage_confirmation_pending)' then '([a-z_.]+)'/.exec(later);
    // And the two of Finanzas (M1b).
    const finance = readFileSync(
      join(__dirname, '../../../supabase/migrations/20270110000000_logistics_finance_access.sql'),
      'utf8',
    );
    const ofFinance = Object.fromEntries(
      [...finance.matchAll(/when '(freight_overdue|quick_pay_requested)' then '([a-z_.]+)'/g)].map(
        ([, type, perm]) => [type, perm],
      ),
    );
    // And the load the client changed (N10).
    const corrections = readFileSync(
      join(__dirname, '../../../supabase/migrations/20270115000100_correct_load.sql'),
      'utf8',
    );
    const changed = /when ''(brokered_load_changed)'' then ''([a-z_.]+)''/.exec(corrections);
    // And the carrier stopped by its ratings (Z1).
    const holds = readFileSync(
      join(__dirname, '../../../supabase/migrations/20270122000100_rating_hold.sql'),
      'utf8',
    );
    const held = /when ''(carrier_held_by_rating)'' then ''([a-z_.]+)''/.exec(holds);
    expect({
      ...fromSql,
      ...ofFinance,
      [changed?.[1] ?? '']: changed?.[2],
      [held?.[1] ?? '']: held?.[2],
      [added?.[1] ?? '']: added?.[2],
    }).toEqual(LOGISTICS_NOTICE_PERMISSION);
  });
});
