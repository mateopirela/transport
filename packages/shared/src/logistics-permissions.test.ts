import { describe, expect, it } from "vitest";

import {
  LOGISTICS_PERMISSION_DEPENDENCIES,
  LOGISTICS_PERMISSION_KEYS,
  LOGISTICS_ROLE_TEMPLATES,
  getEffectiveLogisticsPermissions,
  isLogisticsPermissionKey,
  normalizeLogisticsPermissions,
  validateLogisticsPermissions,
} from "./logistics-permissions";

describe("logistics permission catalog", () => {
  it("has unique, non-empty snake_case keys", () => {
    const keys = [...LOGISTICS_PERMISSION_KEYS];
    expect(keys.length).toBeGreaterThan(0);
    expect(new Set(keys).size).toBe(keys.length);
    for (const key of keys) {
      expect(key).toMatch(/^[a-z]+(_[a-z]+)*$/);
    }
  });

  it("includes one key per tab and finance function", () => {
    for (const key of [
      "finance_view",
      "finance_register",
      "finance_export",
      "directory",
      "verification",
      "loads",
      "trips",
      "team",
      "settings",
    ]) {
      expect(LOGISTICS_PERMISSION_KEYS).toContain(key);
    }
  });

  it("recognizes valid keys and rejects everything else", () => {
    for (const key of LOGISTICS_PERMISSION_KEYS) {
      expect(isLogisticsPermissionKey(key)).toBe(true);
    }
    expect(isLogisticsPermissionKey("nope")).toBe(false);
    expect(isLogisticsPermissionKey("")).toBe(false);
    expect(isLogisticsPermissionKey(null)).toBe(false);
    expect(isLogisticsPermissionKey(undefined)).toBe(false);
    expect(isLogisticsPermissionKey(42)).toBe(false);
  });
});

describe("role templates", () => {
  it("only contain known keys", () => {
    for (const keys of Object.values(LOGISTICS_ROLE_TEMPLATES)) {
      for (const key of keys) {
        expect(isLogisticsPermissionKey(key)).toBe(true);
      }
    }
  });

  it("are closed under dependencies", () => {
    for (const keys of Object.values(LOGISTICS_ROLE_TEMPLATES)) {
      const normalized = normalizeLogisticsPermissions(keys);
      expect([...normalized].sort()).toEqual([...new Set(keys)].sort());
    }
  });

  it("do not grant team or settings administration to operators", () => {
    const operator = LOGISTICS_ROLE_TEMPLATES.operator;
    expect(operator).not.toContain("team");
    expect(operator).not.toContain("settings");
    expect(operator).not.toContain("finance_register");
  });

  it("give managers at least as much as operators", () => {
    const manager = new Set<string>(LOGISTICS_ROLE_TEMPLATES.manager);
    for (const key of LOGISTICS_ROLE_TEMPLATES.operator) {
      expect(manager.has(key)).toBe(true);
    }
  });
});

describe("owner permissions", () => {
  it("grants every permission to the JP owner regardless of grants", () => {
    const effective = getEffectiveLogisticsPermissions({
      isOwner: true,
      granted: [],
    });
    expect([...effective].sort()).toEqual([...LOGISTICS_PERMISSION_KEYS].sort());
  });

  it("grants only what was assigned to a non-owner", () => {
    const effective = getEffectiveLogisticsPermissions({
      isOwner: false,
      granted: ["directory"],
    });
    expect([...effective]).toEqual(["directory"]);
  });

  it("grants nothing to a non-owner without grants", () => {
    const effective = getEffectiveLogisticsPermissions({
      isOwner: false,
      granted: [],
    });
    expect(effective.length).toBe(0);
  });
});

describe("validation", () => {
  it("accepts a list of known keys", () => {
    const result = validateLogisticsPermissions(["finance_view", "loads"]);
    expect(result.ok).toBe(true);
  });

  it("accepts an empty list", () => {
    expect(validateLogisticsPermissions([]).ok).toBe(true);
  });

  it("rejects unknown keys and reports them", () => {
    const result = validateLogisticsPermissions([
      "finance_view",
      "superuser",
      "drop_table",
    ]);
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.unknown).toEqual(["superuser", "drop_table"]);
    }
  });

  it("rejects keys with different casing or whitespace", () => {
    expect(validateLogisticsPermissions(["Finance_View"]).ok).toBe(false);
    expect(validateLogisticsPermissions([" loads"]).ok).toBe(false);
  });
});

describe("dependencies", () => {
  it("declares that registering finance implies viewing it", () => {
    expect(LOGISTICS_PERMISSION_DEPENDENCIES.finance_register).toContain(
      "finance_view",
    );
  });

  it("declares that exporting finance implies viewing it", () => {
    expect(LOGISTICS_PERMISSION_DEPENDENCIES.finance_export).toContain(
      "finance_view",
    );
  });

  it("adds implied permissions when normalizing", () => {
    const normalized = normalizeLogisticsPermissions(["finance_register"]);
    expect(normalized).toContain("finance_register");
    expect(normalized).toContain("finance_view");
  });

  it("does not duplicate keys when normalizing", () => {
    const normalized = normalizeLogisticsPermissions([
      "finance_register",
      "finance_view",
      "finance_register",
    ]);
    expect(normalized.length).toBe(new Set(normalized).size);
  });

  it("does not add unrelated permissions", () => {
    const normalized = normalizeLogisticsPermissions(["directory"]);
    expect([...normalized]).toEqual(["directory"]);
  });

  it("keeps dependencies pointing at known keys only", () => {
    for (const [key, deps] of Object.entries(
      LOGISTICS_PERMISSION_DEPENDENCIES,
    )) {
      expect(isLogisticsPermissionKey(key)).toBe(true);
      for (const dep of deps ?? []) {
        expect(isLogisticsPermissionKey(dep)).toBe(true);
        expect(dep).not.toBe(key);
      }
    }
  });

  it("applies dependencies to non-owner effective permissions", () => {
    const effective = getEffectiveLogisticsPermissions({
      isOwner: false,
      granted: ["finance_register"],
    });
    expect(effective).toContain("finance_view");
    expect(effective).toContain("finance_register");
  });
});