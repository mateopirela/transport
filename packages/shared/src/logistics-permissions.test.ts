import { describe, expect, it } from 'vitest';

import { logisticsCopy, logisticsTeamErrorText } from './copy/logistics';
import {
  LOGISTICS_PERMISSION_TABS,
  LOGISTICS_PERMISSIONS,
  LOGISTICS_TABS,
  canInLogisticsFinance,
  canOpenLogisticsTab,
  effectiveLogisticsPermissions,
  isLogisticsPermission,
  logisticsNavTabs,
  normalizeLogisticsPermissions,
  permissionsOfTab,
  toggleLogisticsPermission,
  toggleLogisticsTab,
  visibleLogisticsTabs,
} from './logistics-permissions';
import {
  logisticsEmployeeInviteSchema,
  logisticsEmployeeLimitsSchema,
  logisticsEmployeePermissionsSchema,
} from './schemas/logistics-team';

const uuid = '5eed0001-0000-4000-8000-000000000002';

describe('keys of Logística', () => {
  it('are the ones of the plan, once each, as logistics_permission_keys', () => {
    expect([...LOGISTICS_PERMISSIONS].sort()).toEqual(
      [
        'home.view',
        'loads.view',
        'loads.quote',
        'loads.edit_rate',
        'loads.publish',
        'offers.respond',
        'loads.cancel',
        'loads.assign',
        'margin.view',
        'trips.view',
        'trips.cancel',
        'trips.chats',
        'trips.coverage',
        'directory.view',
        'directory.verify',
        'directory.invite',
        'finance.view',
        'finance.record',
        'finance.expenses',
        'finance.authorize',
        'notifications.view',
      ].sort(),
    );
  });

  it('are named like the database does (tab.action)', () => {
    for (const perm of LOGISTICS_PERMISSIONS) {
      expect(perm).toMatch(/^[a-z]+\.[a-z_]+$/u);
      expect(perm.split('.')[0]).toBeTruthy();
    }
  });

  it('never include what only the principal does', () => {
    for (const perm of LOGISTICS_PERMISSIONS) {
      expect(perm).not.toMatch(/team|approve/u);
    }
    expect(Object.values(LOGISTICS_PERMISSION_TABS)).not.toContain('team');
  });

  it('belong to one of the seven tabs, and the tabs are exactly seven', () => {
    expect(LOGISTICS_TABS).toHaveLength(7);
    for (const tab of Object.values(LOGISTICS_PERMISSION_TABS)) {
      expect(LOGISTICS_TABS).toContain(tab);
    }
  });

  it('all have a label and a description in Spanish', () => {
    for (const perm of LOGISTICS_PERMISSIONS) {
      const text = logisticsCopy.permissions[perm];
      expect(text.label.length).toBeGreaterThan(0);
      expect(text.description.length).toBeGreaterThan(0);
    }
    for (const tab of LOGISTICS_TABS) expect(logisticsCopy.tabs[tab]).toBeTruthy();
  });

  it('are recognized, and nothing else is', () => {
    expect(isLogisticsPermission('loads.view')).toBe(true);
    expect(isLogisticsPermission('team.manage')).toBe(false);
    expect(isLogisticsPermission('toString')).toBe(false);
    expect(isLogisticsPermission(null)).toBe(false);
  });

  it('group by tab in the order of the list', () => {
    expect(permissionsOfTab('trips')).toEqual([
      'trips.view',
      'trips.cancel',
      'trips.chats',
      'trips.coverage',
    ]);
    expect(permissionsOfTab('finance')).toEqual([
      'finance.view',
      'finance.record',
      'finance.expenses',
      'finance.authorize',
    ]);
    expect(permissionsOfTab('team')).toEqual([]);
  });

  it('are normalized: only known keys, once each, in the list order', () => {
    expect(
      normalizeLogisticsPermissions(['trips.view', 'x.y', 'loads.view', 'trips.view']),
    ).toEqual(['loads.view', 'trips.view']);
  });
});

describe('tabs by account', () => {
  it('the principal sees the seven', () => {
    expect(visibleLogisticsTabs({ principal: true, permissions: [] })).toEqual([...LOGISTICS_TABS]);
  });

  it('an employee without permissions sees none', () => {
    expect(visibleLogisticsTabs({ principal: false, permissions: [] })).toEqual([]);
  });

  it('an employee sees only the tabs of the keys they hold, in the order of the bar', () => {
    expect(
      visibleLogisticsTabs({
        principal: false,
        permissions: ['notifications.view', 'trips.view', 'loads.view'],
      }),
    ).toEqual(['loads', 'trips', 'notifications']);
  });

  it('Viajes asks for trips.view: cancelling or the chat alone do not open it (L7)', () => {
    expect(
      visibleLogisticsTabs({ principal: false, permissions: ['trips.chats', 'trips.cancel'] }),
    ).toEqual([]);
  });

  it('an employee never opens Equipo, whatever they hold', () => {
    const all = { principal: false, permissions: [...LOGISTICS_PERMISSIONS] };
    expect(canOpenLogisticsTab('team', all)).toBe(false);
    expect(visibleLogisticsTabs(all)).toEqual([
      'home',
      'loads',
      'trips',
      'directory',
      'finance',
      'notifications',
    ]);
  });

  it('Finanzas asks for finance.view: every other key together does not open it (M1b)', () => {
    const others = LOGISTICS_PERMISSIONS.filter((perm) => perm !== 'finance.view');
    expect(canOpenLogisticsTab('finance', { principal: false, permissions: others })).toBe(false);
    expect(visibleLogisticsTabs({ principal: false, permissions: ['finance.view'] })).toEqual([
      'finance',
    ]);
  });

  it('ignores a key it does not know', () => {
    expect(canOpenLogisticsTab('team', { principal: false, permissions: ['team.view'] })).toBe(
      false,
    );
    expect(canOpenLogisticsTab('loads', { principal: false, permissions: ['loads.nothing'] })).toBe(
      false,
    );
  });
});

describe('what an employee may do in Finanzas (M1b)', () => {
  const can = (permissions: string[]) =>
    permissionsOfTab('finance').filter((perm) =>
      canInLogisticsFinance({ principal: false, permissions }, perm as 'finance.view'),
    );

  it('is each key with finance.view, and nothing without it', () => {
    expect(can([])).toEqual([]);
    expect(can(['finance.view'])).toEqual(['finance.view']);
    expect(can(['finance.view', 'finance.record'])).toEqual(['finance.view', 'finance.record']);
    expect(can(['finance.record', 'finance.expenses', 'finance.authorize'])).toEqual([]);
  });

  it('is everything for the principal', () => {
    for (const perm of permissionsOfTab('finance')) {
      expect(
        canInLogisticsFinance({ principal: true, permissions: [] }, perm as 'finance.view'),
      ).toBe(true);
    }
  });
});

describe('the switches of Equipo (M1b)', () => {
  it('turning a tab on gives the key that opens it and nothing else', () => {
    for (const tab of LOGISTICS_TABS.filter((entry) => entry !== 'team')) {
      const on = toggleLogisticsTab([], tab, true);
      expect(on).toHaveLength(1);
      expect(visibleLogisticsTabs({ principal: false, permissions: on })).toEqual([tab]);
      expect(toggleLogisticsTab(on, tab, false)).toEqual([]);
    }
    expect(toggleLogisticsTab([], 'team', true)).toEqual([]);
  });

  it('turning a tab off takes every key of the tab and leaves the others', () => {
    expect(
      toggleLogisticsTab(['trips.view', 'trips.chats', 'finance.view'], 'trips', false),
    ).toEqual(['finance.view']);
  });

  it('a key of Viajes or Finanzas brings the one that opens the tab, never quick pays', () => {
    expect(toggleLogisticsPermission([], 'finance.record', true)).toEqual([
      'finance.view',
      'finance.record',
    ]);
    expect(toggleLogisticsPermission([], 'trips.cancel', true)).toEqual([
      'trips.view',
      'trips.cancel',
    ]);
    expect(toggleLogisticsPermission([], 'directory.invite', true)).toEqual(['directory.invite']);
  });

  it('clearing the key that opens the tab takes the rest; clearing another takes that one', () => {
    const all = permissionsOfTab('finance');
    expect(toggleLogisticsPermission(all, 'finance.view', false)).toEqual([]);
    expect(toggleLogisticsPermission(all, 'finance.authorize', false)).toEqual([
      'finance.view',
      'finance.record',
      'finance.expenses',
    ]);
    expect(toggleLogisticsPermission(['loads.view', 'loads.quote'], 'loads.view', false)).toEqual([
      'loads.quote',
    ]);
  });

  it('a key left over in a closed tab does not count', () => {
    expect(
      effectiveLogisticsPermissions(['trips.cancel', 'finance.record', 'directory.invite', 'x.y']),
    ).toEqual(['directory.invite']);
  });
});

describe('forms of the team', () => {
  it('invites with a name and an expiry that defaults to a week', () => {
    expect(logisticsEmployeeInviteSchema.parse({ inviteeName: '  Ana  ' })).toEqual({
      inviteeName: 'Ana',
      validForHours: 168,
    });
    expect(logisticsEmployeeInviteSchema.parse({ inviteeName: '', validForHours: '24' })).toEqual({
      inviteeName: undefined,
      validForHours: 24,
    });
  });

  it('refuses an expiry out of 1 to 720 hours', () => {
    expect(logisticsEmployeeInviteSchema.safeParse({ validForHours: 0 }).success).toBe(false);
    expect(logisticsEmployeeInviteSchema.safeParse({ validForHours: 721 }).success).toBe(false);
    expect(logisticsEmployeeInviteSchema.safeParse({ validForHours: 1.5 }).success).toBe(false);
  });

  it('takes the permissions of an employee as a set of known keys', () => {
    expect(
      logisticsEmployeePermissionsSchema.parse({ userId: uuid, permissions: ['loads.view'] }),
    ).toEqual({ userId: uuid, permissions: ['loads.view'] });
    expect(logisticsEmployeePermissionsSchema.parse({ userId: uuid }).permissions).toEqual([]);
    expect(
      logisticsEmployeePermissionsSchema.safeParse({ userId: uuid, permissions: ['team.manage'] })
        .success,
    ).toBe(false);
    expect(
      logisticsEmployeePermissionsSchema.safeParse({
        userId: uuid,
        permissions: ['loads.view', 'loads.view'],
      }).success,
    ).toBe(false);
    expect(
      logisticsEmployeePermissionsSchema.safeParse({ userId: 'x', permissions: [] }).success,
    ).toBe(false);
  });

  it('takes the limits in cents, the margin optional', () => {
    expect(
      logisticsEmployeeLimitsSchema.parse({
        userId: uuid,
        rateChangeLimitCents: '500000',
        minMarginCents: '',
      }),
    ).toEqual({ userId: uuid, rateChangeLimitCents: 500000, minMarginCents: null });
    expect(
      logisticsEmployeeLimitsSchema.parse({
        userId: uuid,
        rateChangeLimitCents: 0,
        minMarginCents: 2000,
      }).minMarginCents,
    ).toBe(2000);
  });

  it('refuses a negative or fractional limit', () => {
    expect(
      logisticsEmployeeLimitsSchema.safeParse({ userId: uuid, rateChangeLimitCents: -1 }).success,
    ).toBe(false);
    expect(
      logisticsEmployeeLimitsSchema.safeParse({ userId: uuid, rateChangeLimitCents: 10.5 }).success,
    ).toBe(false);
    expect(
      logisticsEmployeeLimitsSchema.safeParse({
        userId: uuid,
        rateChangeLimitCents: 0,
        minMarginCents: -5,
      }).success,
    ).toBe(false);
  });
});

describe('logisticsNavTabs (L2)', () => {
  const built = ['home', 'trips', 'notifications', 'team'] as const;

  it('draws the seven tabs for the principal, the unbuilt ones as soon', () => {
    const tabs = logisticsNavTabs({ principal: true, permissions: [] }, built);
    expect(tabs.map((t) => t.tab)).toEqual([...LOGISTICS_TABS]);
    expect(tabs.filter((t) => t.soon).map((t) => t.tab)).toEqual(['loads', 'directory', 'finance']);
  });

  it('draws only the built tabs an employee holds a key of, never Finanzas or Equipo', () => {
    const tabs = logisticsNavTabs(
      {
        principal: false,
        permissions: ['home.view', 'loads.view', 'trips.view', 'notifications.view'],
      },
      built,
    );
    expect(tabs).toEqual([
      { tab: 'home', soon: false },
      { tab: 'trips', soon: false },
      { tab: 'notifications', soon: false },
    ]);
  });

  it('draws nothing for an employee without permissions or with unknown keys', () => {
    expect(logisticsNavTabs({ principal: false, permissions: [] }, built)).toEqual([]);
    expect(logisticsNavTabs({ principal: false, permissions: ['team.admin'] }, built)).toEqual([]);
  });
});

describe('logisticsTeamErrorText (L2)', () => {
  const e = logisticsCopy.errors;

  it('words the stable errors of the team RPCs in Spanish', () => {
    expect(logisticsTeamErrorText('employee not found')).toBe(e.employeeNotFound);
    expect(logisticsTeamErrorText('employee is not active', 'logistics_employee_inactive')).toBe(
      e.employeeInactive,
    );
    expect(logisticsTeamErrorText('unknown logistics permission')).toBe(e.unknownPermission);
    expect(logisticsTeamErrorText('account already belongs to the team')).toBe(e.alreadyOnTeam);
    expect(logisticsTeamErrorText('invalid or expired invitation')).toBe(e.invalidInvitation);
    expect(logisticsTeamErrorText('only the principal of Logística administers the team')).toBe(
      e.notAllowed,
    );
  });

  it('never shows the text of the database', () => {
    expect(logisticsTeamErrorText('relation "x" does not exist')).toBe(e.generic);
    expect(logisticsTeamErrorText(null)).toBe(e.generic);
  });
});
