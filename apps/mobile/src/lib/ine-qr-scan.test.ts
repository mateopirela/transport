import { csfQrCopy, ineQrCopy } from '@transport/shared';
import { describe, expect, it, vi } from 'vitest';

import { attachIneQr, ineQrErrorMessage } from './ine-qr-api';
import { ineUrlOfCode, OTHER_CODE_HINT_MS, readCode, type OtherCodes } from './ine-qr-scan';
import type { Supabase } from './supabase';

describe('the QR of the INE (W4, D16-E4)', () => {
  it('takes only a page of the INE, always over https', () => {
    expect(ineUrlOfCode('https://qr.ine.mx/abc?x=1')).toBe('https://qr.ine.mx/abc?x=1');
    expect(ineUrlOfCode(' HTTP://QR.INE.MX/abc ')).toBe('https://qr.ine.mx/abc');
    for (const other of [
      'http://ine.mx.evil.com/abc',
      'https://evil.com/?https://ine.mx',
      'http://ine.mx@evil.com/',
      'javascript:alert(1)//ine.mx',
      'IDMEX1234567890<<',
      '',
    ]) {
      expect(ineUrlOfCode(other)).toBeNull();
    }
  });

  it('waits a moment before saying that the code is another one', () => {
    let other: OtherCodes | null = null;
    const at = (now: number, data = 'encrypted') => {
      const read = readCode(other, data, now);
      other = read.other;
      return read;
    };
    expect(at(1000)).toMatchObject({ url: null, hint: false });
    expect(at(1500)).toMatchObject({ hint: false });
    expect(at(1000 + OTHER_CODE_HINT_MS)).toMatchObject({ url: null, hint: true });
    // The small one, at last: saved, and the count is forgotten.
    expect(at(2600, 'https://ine.mx/credencial')).toEqual({
      url: 'https://ine.mx/credencial',
      other: null,
      hint: false,
    });
    expect(at(2700)).toMatchObject({ hint: false });
    // Nothing in the frame for a while: it starts again.
    expect(at(9000)).toMatchObject({ hint: false });
  });

  it('saves it on the document and explains a refusal', async () => {
    const rpc = vi.fn(async () => ({ error: null as unknown }));
    const client = { rpc } as unknown as Supabase;
    await attachIneQr(client, 'doc-1', 'https://ine.mx/a');
    expect(rpc).toHaveBeenCalledWith('attach_ine_qr', {
      p_document_id: 'doc-1',
      p_url: 'https://ine.mx/a',
    });
    const reviewed = { code: '55000', message: 'document is not pending review' };
    rpc.mockResolvedValueOnce({ error: reviewed });
    await expect(attachIneQr(client, 'doc-1', 'https://ine.mx/a')).rejects.toBe(reviewed);
    expect(ineQrErrorMessage(reviewed)).toBe(ineQrCopy.alreadyReviewed);
    expect(ineQrErrorMessage(new Error('offline'))).toBe(ineQrCopy.saveFailed);
  });
});

describe('the QR of the constancia (X1)', () => {
  const SAT =
    'https://siat.sat.gob.mx/app/qr/faces/pages/mobile/validadorqr.jsf?D1=10&D2=1&D3=12345678901_SAT970701NN3';

  it('takes only a page of the SAT', () => {
    expect(ineUrlOfCode(SAT, 'csf')).toBe(SAT);
    expect(ineUrlOfCode('http://siat.sat.gob.mx/x', 'csf')).toBe('https://siat.sat.gob.mx/x');
    for (const other of [
      'https://qr.ine.mx/abc',
      'https://sat.gob.mx.evil.com/',
      'https://sat.gob.mx@evil.com/',
    ]) {
      expect(ineUrlOfCode(other, 'csf')).toBeNull();
    }
    expect(readCode(null, SAT, 0, 'csf')).toMatchObject({ url: SAT });
    expect(readCode(null, SAT, 0)).toMatchObject({ url: null });
  });

  it('saves it with attach_csf_qr', async () => {
    const rpc = vi.fn(async () => ({ error: null as unknown }));
    const client = { rpc } as unknown as Supabase;
    await attachIneQr(client, 'doc-2', SAT, 'csf');
    expect(rpc).toHaveBeenCalledWith('attach_csf_qr', { p_document_id: 'doc-2', p_url: SAT });
    expect(ineQrErrorMessage({ code: '55000' }, 'csf')).toBe(csfQrCopy.alreadyReviewed);
  });
});
