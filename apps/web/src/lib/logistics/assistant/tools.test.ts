import { beforeEach, describe, expect, it, vi } from 'vitest';

import { ASSISTANT_TOOLS, MAX_TOOL_ROWS, runAssistantTool } from './tools';

const mocks = vi.hoisted(() => ({
  getFleetSummary: vi.fn(),
  queryTrucks: vi.fn(),
  getTripRecommendations: vi.fn(),
  listOpenLoads: vi.fn(),
  getFinanceReport: vi.fn(),
}));

vi.mock('../home', () => ({
  getFleetSummary: mocks.getFleetSummary,
}));
vi.mock('../trucks-query', () => ({
  queryTrucks: mocks.queryTrucks,
}));
vi.mock('../trips', () => ({
  getTripRecommendations: mocks.getTripRecommendations,
}));
vi.mock('../loads', () => ({
  listOpenLoads: mocks.listOpenLoads,
}));
vi.mock('../finance-report', () => ({
  getFinanceReport: mocks.getFinanceReport,
}));

const client = { __session: 'user-session' } as never;

function manyRows(count: number) {
  return Array.from({ length: count }, (_, i) => ({
    id: `id-${i}`,
    plate: `PLATE-${i}`,
    internal_secret: 'should-not-leak',
  }));
}

beforeEach(() => {
  for (const fn of Object.values(mocks)) {
    fn.mockReset();
  }
});

describe('ASSISTANT_TOOLS declarations', () => {
  it('exposes the expected read-only tools', () => {
    const names = ASSISTANT_TOOLS.map((tool) => tool.name).sort();
    expect(names).toEqual(
      [
        'available_trucks',
        'finance_summary',
        'fleet_summary',
        'open_loads',
        'trip_recommendations',
        'trucks_unloading',
      ].sort(),
    );
  });

  it('does not expose any write-like tool', () => {
    for (const tool of ASSISTANT_TOOLS) {
      expect(tool.name).not.toMatch(/create|update|delete|insert|assign|cancel|set_/i);
    }
  });

  it('declares an object JSON schema without extra properties for each tool', () => {
    for (const tool of ASSISTANT_TOOLS) {
      expect(tool.description.length).toBeGreaterThan(0);
      expect(tool.input_schema.type).toBe('object');
      expect(tool.input_schema.additionalProperties).toBe(false);
    }
  });
});

describe('runAssistantTool argument validation', () => {
  it('rejects unknown tools without touching the data layer', async () => {
    const result = await runAssistantTool('drop_database', {}, { supabase: client });
    expect(result.ok).toBe(false);
    for (const fn of Object.values(mocks)) {
      expect(fn).not.toHaveBeenCalled();
    }
  });

  it('rejects a non-numeric limit', async () => {
    const result = await runAssistantTool('open_loads', { limit: 'many' }, { supabase: client });
    expect(result.ok).toBe(false);
    expect(mocks.listOpenLoads).not.toHaveBeenCalled();
  });

  it('rejects a negative or zero limit', async () => {
    const negative = await runAssistantTool('open_loads', { limit: -5 }, { supabase: client });
    const zero = await runAssistantTool('open_loads', { limit: 0 }, { supabase: client });
    expect(negative.ok).toBe(false);
    expect(zero.ok).toBe(false);
    expect(mocks.listOpenLoads).not.toHaveBeenCalled();
  });

  it('rejects non-object arguments', async () => {
    const result = await runAssistantTool('fleet_summary', 'oops', { supabase: client });
    expect(result.ok).toBe(false);
    expect(mocks.getFleetSummary).not.toHaveBeenCalled();
  });

  it('accepts empty arguments for tools without parameters', async () => {
    mocks.getFleetSummary.mockResolvedValue({ total: 3, available: 1 });
    const result = await runAssistantTool('fleet_summary', {}, { supabase: client });
    expect(result.ok).toBe(true);
  });
});

describe('runAssistantTool session client', () => {
  it('runs the data layer with the caller session client', async () => {
    mocks.getFleetSummary.mockResolvedValue({ total: 3 });
    await runAssistantTool('fleet_summary', {}, { supabase: client });
    expect(mocks.getFleetSummary).toHaveBeenCalledTimes(1);
    expect(mocks.getFleetSummary.mock.calls[0]).toContain(client);
  });
});

describe('runAssistantTool result capping', () => {
  it('caps list results to the maximum number of rows', async () => {
    mocks.listOpenLoads.mockResolvedValue(manyRows(MAX_TOOL_ROWS * 4));
    const result = await runAssistantTool('open_loads', {}, { supabase: client });
    expect(result.ok).toBe(true);
    if (result.ok) {
      const rows = (result.data as { items: unknown[] }).items;
      expect(rows.length).toBeLessThanOrEqual(MAX_TOOL_ROWS);
    }
  });

  it('respects a smaller requested limit', async () => {
    mocks.listOpenLoads.mockResolvedValue(manyRows(50));
    const result = await runAssistantTool('open_loads', { limit: 3 }, { supabase: client });
    expect(result.ok).toBe(true);
    if (result.ok) {
      const rows = (result.data as { items: unknown[] }).items;
      expect(rows.length).toBeLessThanOrEqual(3);
    }
  });

  it('never allows a requested limit above the maximum', async () => {
    mocks.listOpenLoads.mockResolvedValue(manyRows(MAX_TOOL_ROWS * 4));
    const result = await runAssistantTool(
      'open_loads',
      { limit: MAX_TOOL_ROWS * 10 },
      { supabase: client },
    );
    if (result.ok) {
      const rows = (result.data as { items: unknown[] }).items;
      expect(rows.length).toBeLessThanOrEqual(MAX_TOOL_ROWS);
    } else {
      expect(result.ok).toBe(false);
    }
  });

  it('trims rows to the fields needed', async () => {
    mocks.listOpenLoads.mockResolvedValue(manyRows(2));
    const result = await runAssistantTool('open_loads', {}, { supabase: client });
    expect(JSON.stringify(result)).not.toContain('should-not-leak');
  });
});

describe('runAssistantTool error mapping', () => {
  it('maps data layer failures to a generic error', async () => {
    mocks.getFleetSummary.mockRejectedValue(new Error('relation "secret_table" does not exist'));
    const result = await runAssistantTool('fleet_summary', {}, { supabase: client });
    expect(result.ok).toBe(false);
    expect(JSON.stringify(result)).not.toContain('secret_table');
  });

  it('does not throw when the data layer throws a non-Error value', async () => {
    mocks.getFinanceReport.mockRejectedValue('boom');
    await expect(
      runAssistantTool('finance_summary', {}, { supabase: client }),
    ).resolves.toMatchObject({ ok: false });
  });
});