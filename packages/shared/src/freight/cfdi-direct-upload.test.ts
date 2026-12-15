import { describe, expect, it, vi } from 'vitest';

import { uploadCfdiDirect, type CfdiFunctionAnswer } from './cfdi-direct-upload';

const TRIP = 'b3700000-0000-4000-8000-000000000001';
const signed = (kind: 'xml' | 'pdf') => ({
  path: `${TRIP}/carrier_to_fulmis/x.${kind}`,
  url: `https://files.s3.us-east-1.amazonaws.com/invoices/x.${kind}?X-Amz-Signature=s`,
  headers: { 'Content-Type': `application/${kind}`, 'x-amz-tagging': 'transport-upload=pending' },
});

function harness(answers: CfdiFunctionAnswer[], putOk = true) {
  const call = vi.fn(
    async (_body: Record<string, unknown>): Promise<CfdiFunctionAnswer> =>
      answers.shift() ?? { ok: false, status: 500, body: null },
  );
  const put = vi.fn(
    async (_url: string, _headers: Record<string, string>, _file: unknown) => putOk,
  );
  return { deps: { call, put }, call, put };
}

describe('CFDI upload straight to S3 (AWS14)', () => {
  it('signs, PUTs each file with its headers and submits the paths', async () => {
    const { deps, call, put } = harness([
      { ok: true, status: 200, body: { xml: signed('xml'), pdf: signed('pdf') } },
      { ok: true, status: 200, body: { invoiceId: 'i', validation: 'validated' } },
    ]);
    const result = await uploadCfdiDirect(deps, TRIP, {
      xml: { size: 10, file: 'XML' },
      pdf: { size: 20, file: 'PDF' },
    });
    expect(result).toEqual({ ok: true, validation: 'validated' });
    expect(call.mock.calls.map(([body]) => body)).toEqual([
      { step: 'sign', tripId: TRIP, xmlSize: 10, pdfSize: 20 },
      {
        step: 'submit',
        tripId: TRIP,
        xmlPath: signed('xml').path,
        pdfPath: signed('pdf').path,
      },
    ]);
    expect(put.mock.calls).toEqual([
      [signed('xml').url, signed('xml').headers, 'XML'],
      [signed('pdf').url, signed('pdf').headers, 'PDF'],
    ]);
  });

  it('passes on the refusal of a step, so the same messages are shown', async () => {
    const invalid = { error: 'invalid_cfdi', failures: ['too_large'] };
    const { deps, put } = harness([{ ok: false, status: 422, body: invalid }]);
    const result = await uploadCfdiDirect(deps, TRIP, { xml: { size: 10, file: 1 }, pdf: null });
    expect(result).toEqual({ ok: false, status: 422, body: invalid });
    expect(put).not.toHaveBeenCalled();
  });

  it('stops before submitting when S3 refuses a file or the answer is odd', async () => {
    const refused = harness([{ ok: true, status: 200, body: { xml: signed('xml') } }], false);
    expect(
      await uploadCfdiDirect(refused.deps, TRIP, { xml: { size: 1, file: 1 }, pdf: null }),
    ).toEqual({ ok: false, status: 502, body: null });
    expect(refused.call).toHaveBeenCalledTimes(1);

    for (const body of [
      {},
      { xml: { ...signed('xml'), url: 'http://plain.test/x' } },
      { xml: { ...signed('xml'), headers: { a: 1 } } },
      { xml: signed('xml') }, // no PDF URL for a PDF
    ]) {
      const odd = harness([{ ok: true, status: 200, body }]);
      const result = await uploadCfdiDirect(odd.deps, TRIP, {
        xml: { size: 1, file: 1 },
        pdf: { size: 1, file: 2 },
      });
      expect(result.ok).toBe(false);
      expect(odd.put).not.toHaveBeenCalled();
    }
  });
});
