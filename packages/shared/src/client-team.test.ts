import { describe, expect, it } from 'vitest';
import {
  CLIENT_PERMISSIONS,
  CLIENT_PERMISSION_PRESETS,
  DEFAULT_INVITATION_TTL_DAYS,
  can,
  isInvitationExpired,
  presetPermissions,
  validateInvitation,
  validateMemberDeactivation,
  validateMemberPermissionChange,
  type ClientMember,
  type ClientPermission,
} from './client-team';

const NOW = new Date('2027-01-10T12:00:00.000Z');

function member(overrides: Partial<ClientMember> = {}): ClientMember {
  return {
    id: 'member-1',
    status: 'active',
    permissions: [],
    ...overrides,
  };
}

describe('CLIENT_PERMISSIONS', () => {
  it('lists the five client permissions', () => {
    expect([...CLIENT_PERMISSIONS].sort()).toEqual(
      ['accept_quotes', 'manage_team', 'publish_loads', 'review_trips', 'view_payments'].sort(),
    );
  });
});

describe('presets', () => {
  it('full access grants every permission', () => {
    const permissions = presetPermissions('full_access');
    expect([...permissions].sort()).toEqual([...CLIENT_PERMISSIONS].sort());
  });

  it('read only never grants write or admin permissions', () => {
    const permissions = presetPermissions('read_only');
    expect(permissions).not.toContain('publish_loads');
    expect(permissions).not.toContain('accept_quotes');
    expect(permissions).not.toContain('manage_team');
  });

  it('read only is a strict subset of full access', () => {
    const full = presetPermissions('full_access');
    const readOnly = presetPermissions('read_only');
    expect(readOnly.length).toBeLessThan(full.length);
    for (const permission of readOnly) {
      expect(full).toContain(permission);
    }
  });

  it('exposes both presets in the catalog', () => {
    expect(Object.keys(CLIENT_PERMISSION_PRESETS).sort()).toEqual(['full_access', 'read_only']);
  });

  it('returns a copy so callers cannot mutate the preset', () => {
    const first = presetPermissions('full_access');
    first.pop();
    expect(presetPermissions('full_access')).toHaveLength(CLIENT_PERMISSIONS.length);
  });
});

describe('can', () => {
  it('matrix: an active member only has the permissions granted', () => {
    for (const granted of CLIENT_PERMISSIONS) {
      const m = member({ permissions: [granted] });
      for (const asked of CLIENT_PERMISSIONS) {
        expect(can(m, asked)).toBe(asked === granted);
      }
    }
  });

  it('an active member with full access can do everything', () => {
    const m = member({ permissions: presetPermissions('full_access') });
    for (const permission of CLIENT_PERMISSIONS) {
      expect(can(m, permission)).toBe(true);
    }
  });

  it('a deactivated member can do nothing even with permissions', () => {
    const m = member({
      status: 'deactivated',
      permissions: presetPermissions('full_access'),
    });
    for (const permission of CLIENT_PERMISSIONS) {
      expect(can(m, permission)).toBe(false);
    }
  });

  it('a missing member has no permissions', () => {
    expect(can(null, 'publish_loads')).toBe(false);
    expect(can(undefined, 'manage_team')).toBe(false);
  });
});

describe('validateMemberPermissionChange', () => {
  const admin = member({
    id: 'admin',
    permissions: presetPermissions('full_access'),
  });
  const employee = member({
    id: 'employee',
    permissions: ['review_trips'],
  });

  it('rejects removing manage_team from the last active administrator', () => {
    const next: ClientPermission[] = ['publish_loads', 'accept_quotes'];
    const result = validateMemberPermissionChange([admin, employee], 'admin', next);
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.error).toBe('last_admin');
    }
  });

  it('allows removing manage_team when another active administrator remains', () => {
    const other = member({
      id: 'other-admin',
      permissions: presetPermissions('full_access'),
    });
    const result = validateMemberPermissionChange([admin, other, employee], 'admin', [
      'publish_loads',
    ]);
    expect(result.ok).toBe(true);
  });

  it('does not count deactivated administrators', () => {
    const inactiveAdmin = member({
      id: 'inactive-admin',
      status: 'deactivated',
      permissions: presetPermissions('full_access'),
    });
    const result = validateMemberPermissionChange([admin, inactiveAdmin], 'admin', [
      'publish_loads',
    ]);
    expect(result.ok).toBe(false);
  });

  it('allows changing other permissions while keeping manage_team', () => {
    const result = validateMemberPermissionChange([admin, employee], 'admin', ['manage_team']);
    expect(result.ok).toBe(true);
  });

  it('allows changing permissions of a non administrator', () => {
    const result = validateMemberPermissionChange([admin, employee], 'employee', [
      'publish_loads',
      'accept_quotes',
    ]);
    expect(result.ok).toBe(true);
  });

  it('rejects an unknown member', () => {
    const result = validateMemberPermissionChange([admin], 'ghost', ['manage_team']);
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.error).toBe('member_not_found');
    }
  });
});

describe('validateMemberDeactivation', () => {
  it('rejects deactivating the last active administrator', () => {
    const admin = member({
      id: 'admin',
      permissions: presetPermissions('full_access'),
    });
    const employee = member({ id: 'employee', permissions: ['review_trips'] });
    const result = validateMemberDeactivation([admin, employee], 'admin');
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.error).toBe('last_admin');
    }
  });

  it('allows deactivating an administrator when another one is active', () => {
    const a = member({ id: 'a', permissions: presetPermissions('full_access') });
    const b = member({ id: 'b', permissions: presetPermissions('full_access') });
    expect(validateMemberDeactivation([a, b], 'a').ok).toBe(true);
  });

  it('allows deactivating a regular employee', () => {
    const admin = member({
      id: 'admin',
      permissions: presetPermissions('full_access'),
    });
    const employee = member({ id: 'employee', permissions: ['review_trips'] });
    expect(validateMemberDeactivation([admin, employee], 'employee').ok).toBe(true);
  });
});

describe('isInvitationExpired', () => {
  it('is false before the expiry date', () => {
    expect(isInvitationExpired(new Date('2027-01-11T00:00:00.000Z'), NOW)).toBe(false);
  });

  it('is true after the expiry date', () => {
    expect(isInvitationExpired(new Date('2027-01-09T00:00:00.000Z'), NOW)).toBe(true);
  });

  it('is true exactly at the expiry date', () => {
    expect(isInvitationExpired(new Date(NOW), NOW)).toBe(true);
  });
});

describe('validateInvitation', () => {
  const future = new Date('2027-01-17T12:00:00.000Z');

  it('accepts a valid email with a future expiry', () => {
    const result = validateInvitation({ email: 'empleado@empresa.mx', expiresAt: future }, NOW);
    expect(result.ok).toBe(true);
  });

  it('rejects an invalid email', () => {
    const result = validateInvitation({ email: 'no-es-correo', expiresAt: future }, NOW);
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.error).toBe('invalid_email');
    }
  });

  it('rejects an empty email', () => {
    const result = validateInvitation({ email: '   ', expiresAt: future }, NOW);
    expect(result.ok).toBe(false);
  });

  it('rejects an expiry in the past', () => {
    const result = validateInvitation(
      { email: 'empleado@empresa.mx', expiresAt: new Date('2027-01-01T00:00:00.000Z') },
      NOW,
    );
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.error).toBe('invalid_expiry');
    }
  });

  it('uses a positive default time to live', () => {
    expect(DEFAULT_INVITATION_TTL_DAYS).toBeGreaterThan(0);
  });
});