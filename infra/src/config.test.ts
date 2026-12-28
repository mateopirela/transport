import { describe, expect, it } from 'vitest';
import { STAGES, isStage, resolveStageConfig } from './config.js';

describe('resolveStageConfig', () => {
  it('defaults to staging when no stage is given', () => {
    expect(resolveStageConfig(undefined).stage).toBe('staging');
    expect(resolveStageConfig(null).stage).toBe('staging');
    expect(resolveStageConfig('').stage).toBe('staging');
  });

  it('returns the settings of each known stage', () => {
    for (const stage of STAGES) expect(resolveStageConfig(stage).stage).toBe(stage);
  });

  it('rejects unknown stages instead of guessing', () => {
    expect(() => resolveStageConfig('prod')).toThrow(/Unknown stage "prod"/);
    expect(() => resolveStageConfig('Production')).toThrow(/Unknown stage/);
    expect(() => resolveStageConfig(1)).toThrow(/Unknown stage "1"/);
  });

  it('deploys every stage to us-east-1 in two AZs', () => {
    for (const stage of STAGES) {
      const config = resolveStageConfig(stage);
      expect(config.region).toBe('us-east-1');
      expect(config.maxAzs).toBe(2);
      expect(config.interfaceEndpointAzs).toBeGreaterThanOrEqual(1);
      expect(config.interfaceEndpointAzs).toBeLessThanOrEqual(config.maxAzs);
    }
  });

  it('is idle only when asked', () => {
    expect(resolveStageConfig('production').idle).toBeUndefined();
    expect(resolveStageConfig('production', 'false').idle).toBeUndefined();
    expect(resolveStageConfig('production', 'true')).toMatchObject({
      stage: 'production',
      idle: true,
    });
    expect(() => resolveStageConfig('staging', 'yes')).toThrow(/idle must be/);
  });

  it('keeps staging cheaper than production', () => {
    expect(resolveStageConfig('staging').interfaceEndpointAzs).toBe(1);
    expect(resolveStageConfig('production').interfaceEndpointAzs).toBe(2);
  });
});

describe('isStage', () => {
  it('accepts only the known stages', () => {
    expect(isStage('staging')).toBe(true);
    expect(isStage('production')).toBe(true);
    expect(isStage('dev')).toBe(false);
    expect(isStage(undefined)).toBe(false);
  });
});
