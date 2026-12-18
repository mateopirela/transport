import { describe, expect, it } from 'vitest';

import {
  LOGISTICS_FEATURES,
  LOGISTICS_LEAD_ONLY_TABS,
  LOGISTICS_PERMISSION_TEMPLATES,
  LOGISTICS_TABS,
  canUse,
  canViewTab,
  sanitizeEmployeeFeatures,
  visibleTabs,
  type LogisticsPermissions,
} from './logistics-permissions';

const lead: LogisticsPermissions = { isLead: true, isActive: true, features: [] };

function employee(features: string[], isActive = true): LogisticsPermissions {
  return {
    isLead: false,
    isActive,
    features: features as LogisticsPermissions['features'],
  };
}

const leadOnlyFeatures = LOGISTICS_FEATURES.filter((f) => f.leadOnly);
const employeeFeatures = LOGISTICS_FEATURES.filter((f) => !f.leadOnly);

describe('catalog', () => {
  it('has exactly 7 tabs in the expected order', () => {
    expect([...LOGISTICS_TABS]).toEqual([
      'inicio',
      'cargas',
      'viajes',
      'directorio',
      'finanzas',
      'equipo',
      'notificaciones',
    ]);
  });

  it('has unique feature ids', () => {
    const ids = LOGISTICS_FEATURES.map((f) => f.id);
    expect(new Set(ids).size).toBe(ids.length);
  });

  it('assigns every feature to a known tab', () => {
    for (const feature of LOGISTICS_FEATURES) {
      expect(LOGISTICS_TABS).toContain(feature.tab);
    }
  });

  it('marks finanzas and equipo as lead-only tabs', () => {
    expect([...LOGISTICS_LEAD_ONLY_TABS].sort()).toEqual(['equipo', 'finanzas']);
  });

  it('marks every feature of a lead-only tab as lead-only', () => {
    for (const feature of LOGISTICS_FEATURES) {
      if (LOGISTICS_LEAD_ONLY_TABS.includes(feature.tab)) {
        expect(feature.leadOnly).toBe(true);
      }
    }
  });

  it('has at least one lead-only and one employee-grantable feature', () => {
    expect(leadOnlyFeatures.length).toBeGreaterThan(0);
    expect(employeeFeatures.length).toBeGreaterThan(0);
  });
});

describe('templates', () => {
  it('only reference known features', () => {
    const ids = new Set(LOGISTICS_FEATURES.map((f) => f.id));
    for (const features of Object.values(LOGISTICS_PERMISSION_TEMPLATES)) {
      for (const id of features) {
        expect(ids.has(id)).toBe(true);
      }
    }
  });

  it('never include lead-only features', () => {
    const leadIds = new Set(leadOnlyFeatures.map((f) => f.id));
    for (const features of Object.values(LOGISTICS_PERMISSION_TEMPLATES)) {
      for (const id of features) {
        expect(leadIds.has(id)).toBe(false);
      }
    }
  });

  it('"cargas only" template only grants features of the cargas tab', () => {
    const features = LOGISTICS_PERMISSION_TEMPLATES.cargasOnly;
    expect(features.length).toBeGreaterThan(0);
    for (const id of features) {
      const def = LOGISTICS_FEATURES.find((f) => f.id === id);
      expect(def?.tab).toBe('cargas');
    }
  });
});

describe('canUse', () => {
  it('lets an active lead use every feature', () => {
    for (const feature of LOGISTICS_FEATURES) {
      expect(canUse(lead, feature.id)).toBe(true);
    }
  });

  it('denies an inactive lead everything', () => {
    const inactiveLead = { ...lead, isActive: false };
    for (const feature of LOGISTICS_FEATURES) {
      expect(canUse(inactiveLead, feature.id)).toBe(false);
    }
  });

  it('lets an employee use only granted features', () => {
    const granted = employeeFeatures[0]!;
    const other = employeeFeatures.find((f) => f.id !== granted.id);
    const perms = employee([granted.id]);
    expect(canUse(perms, granted.id)).toBe(true);
    if (other) {
      expect(canUse(perms, other.id)).toBe(false);
    }
  });

  it('denies an employee with no permissions everything', () => {
    const perms = employee([]);
    for (const feature of LOGISTICS_FEATURES) {
      expect(canUse(perms, feature.id)).toBe(false);
    }
  });

  it('denies a deactivated employee even with granted features', () => {
    const perms = employee(
      employeeFeatures.map((f) => f.id),
      false,
    );
    for (const feature of LOGISTICS_FEATURES) {
      expect(canUse(perms, feature.id)).toBe(false);
    }
  });

  it('never lets an employee use lead-only features, even if present in the list', () => {
    const perms = employee(LOGISTICS_FEATURES.map((f) => f.id));
    for (const feature of leadOnlyFeatures) {
      expect(canUse(perms, feature.id)).toBe(false);
    }
  });

  it('denies unknown features', () => {
    expect(canUse(lead, 'unknown.feature' as never)).toBe(false);
    expect(canUse(employee([]), 'unknown.feature' as never)).toBe(false);
  });
});

describe('sanitizeEmployeeFeatures', () => {
  it('removes lead-only features', () => {
    const input = LOGISTICS_FEATURES.map((f) => f.id);
    const result = sanitizeEmployeeFeatures(input);
    for (const feature of leadOnlyFeatures) {
      expect(result).not.toContain(feature.id);
    }
    expect(result.length).toBe(employeeFeatures.length);
  });

  it('removes unknown features and duplicates', () => {
    const granted = employeeFeatures[0]!.id;
    const result = sanitizeEmployeeFeatures([granted, granted, 'nope' as never]);
    expect(result).toEqual([granted]);
  });

  it('returns an empty list for empty input', () => {
    expect(sanitizeEmployeeFeatures([])).toEqual([]);
  });
});

describe('tab visibility', () => {
  it('shows all 7 tabs to the lead', () => {
    expect([...visibleTabs(lead)]).toEqual([...LOGISTICS_TABS]);
  });

  it('never shows finanzas or equipo to an employee', () => {
    const perms = employee(LOGISTICS_FEATURES.map((f) => f.id));
    const tabs = visibleTabs(perms);
    expect(tabs).not.toContain('finanzas');
    expect(tabs).not.toContain('equipo');
    expect(canViewTab(perms, 'finanzas')).toBe(false);
    expect(canViewTab(perms, 'equipo')).toBe(false);
  });

  it('shows an employee with cargas-only template the cargas tab and not viajes', () => {
    const perms = employee([...LOGISTICS_PERMISSION_TEMPLATES.cargasOnly]);
    const tabs = visibleTabs(perms);
    expect(tabs).toContain('cargas');
    expect(tabs).not.toContain('viajes');
    expect(tabs).not.toContain('directorio');
  });

  it('shows nothing to a deactivated employee', () => {
    const perms = employee(
      employeeFeatures.map((f) => f.id),
      false,
    );
    expect(visibleTabs(perms)).toEqual([]);
  });
});