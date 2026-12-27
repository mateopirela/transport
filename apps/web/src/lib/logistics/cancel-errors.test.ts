import { describe, expect, it } from 'vitest';

import { cancelLoadErrorMessage } from './cancel-errors';

describe('cancelLoadErrorMessage', () => {
  it('maps what the RPC raises and hides the rest', () => {
    expect(
      cancelLoadErrorMessage({ code: '42501', message: 'not allowed to cancel a load' }),
    ).toMatch(/permiso/u);
    expect(cancelLoadErrorMessage({ code: 'P0002', message: 'load not found' })).toMatch(
      /No encontramos/u,
    );
    expect(
      cancelLoadErrorMessage({
        code: '55000',
        message: 'cannot cancel a load in status contracted',
      }),
    ).toMatch(/ya no se puede cancelar/u);
    expect(cancelLoadErrorMessage({ code: '22023', message: 'a reason is required' })).toMatch(
      /motivo/u,
    );
    expect(cancelLoadErrorMessage({ code: '22023', message: 'reason is too long' })).toMatch(
      /demasiado largo/u,
    );
    const secret = 'relation "loads" does not exist';
    expect(cancelLoadErrorMessage({ code: '42P01', message: secret })).not.toContain('relation');
    expect(cancelLoadErrorMessage(null)).toMatch(/No pudimos/u);
  });
});
