import { describe, expect, it } from 'vitest';

import { createPickGuard } from './pick-guard';

describe('createPickGuard (AWS2)', () => {
  it('lets only the latest pick write', () => {
    const guard = createPickGuard();
    const first = guard.start();
    const second = guard.start();
    expect(guard.isCurrent(first)).toBe(false);
    expect(guard.isCurrent(second)).toBe(true);
  });

  it('drops a pending pick when the person types again', () => {
    const guard = createPickGuard();
    const pick = guard.start();
    guard.invalidate();
    expect(guard.isCurrent(pick)).toBe(false);
  });

  it('drops a pending pick when the search gives way to the presets', async () => {
    const guard = createPickGuard();
    const saved: string[] = [];
    let reply: (value: string) => void = () => undefined;
    const details = new Promise<string>((resolve) => {
      reply = resolve;
    });
    const pick = guard.start();
    const pending = details.then((address) => {
      if (guard.isCurrent(pick)) saved.push(address);
    });
    // The search unmounts (onFailure → presets) and the person picks a preset.
    guard.invalidate();
    saved.push('Monterrey, N.L. (preset)');
    reply('Old Amazon address');
    await pending;
    expect(saved).toEqual(['Monterrey, N.L. (preset)']);
  });
});
