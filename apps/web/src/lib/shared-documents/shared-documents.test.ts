import { describe, expect, it } from 'vitest';

import {
  parseShareId,
  sharedDocumentHref,
  sharedDocumentRedirect,
  signedDocumentUrl,
} from './links';

const SHARE = '00000000-0000-4000-8000-000000000001';
const SIGNED = `/storage/v1/object/sign/documents/c/company/c/${SHARE}.pdf?token=abc.def`;

describe('shared document links', () => {
  it('keeps the share id in the query string of the shipper route', () => {
    expect(sharedDocumentHref(SHARE)).toBe(`/cliente/viajes/documento-compartido?id=${SHARE}`);
    expect(parseShareId(SHARE)).toBe(SHARE);
    expect(parseShareId('../x')).toBeNull();
    expect(parseShareId(null)).toBeNull();
  });

  it('joins the signed path to the Supabase URL', () => {
    expect(signedDocumentUrl('http://127.0.0.1:54321', SIGNED)).toBe(
      `http://127.0.0.1:54321${SIGNED}`,
    );
    expect(signedDocumentUrl('https://ref.supabase.co/', SIGNED)).toBe(
      `https://ref.supabase.co${SIGNED}`,
    );
  });

  it('never redirects outside the documents bucket of that host', () => {
    for (const path of [
      'https://evil.test/storage/v1/object/sign/documents/x?token=a',
      '//evil.test/storage/v1/object/sign/documents/x?token=a',
      '/storage/v1/object/sign/evidence/x?token=a',
      '/storage/v1/object/public/documents/x',
      '/storage/v1/object/sign/documents/x',
      `${SIGNED}#frag`,
      42,
      null,
    ]) {
      expect(signedDocumentUrl('http://127.0.0.1:54321', path)).toBeNull();
    }
    expect(signedDocumentUrl('javascript:alert(1)', SIGNED)).toBeNull();
    expect(signedDocumentUrl('not a url', SIGNED)).toBeNull();
  });

  it('redirects to the presigned S3 URL of the documents folder (AWS14)', () => {
    const s3 = `https://files-abc.s3.us-east-1.amazonaws.com/documents/c/company/c/${SHARE}.pdf?X-Amz-Algorithm=AWS4-HMAC-SHA256&X-Amz-Signature=abc`;
    expect(sharedDocumentRedirect('https://ref.supabase.co', { signedUrl: s3 })).toBe(s3);
    // Without Supabase (the web on AWS, AWS20) only S3 is possible.
    expect(sharedDocumentRedirect(null, { signedUrl: s3 })).toBe(s3);
    expect(sharedDocumentRedirect(null, { signedPath: SIGNED })).toBeNull();
    // The Supabase answer still works.
    expect(sharedDocumentRedirect('https://ref.supabase.co', { signedPath: SIGNED })).toBe(
      `https://ref.supabase.co${SIGNED}`,
    );
    for (const signedUrl of [
      s3.replace('https://', 'http://'),
      s3.replace('/documents/', '/evidence/'),
      s3.replace('X-Amz-Signature=abc', 'x=1'),
      s3.replace('files-abc.s3.us-east-1.amazonaws.com', 'evil.test'),
      s3.replace(
        'files-abc.s3.us-east-1.amazonaws.com',
        'files.s3.us-east-1.amazonaws.com.evil.test',
      ),
      s3.replace('https://', 'https://user:pw@'),
      `${s3}#frag`,
      42,
      null,
    ]) {
      expect(sharedDocumentRedirect('https://ref.supabase.co', { signedUrl })).toBeNull();
    }
    expect(sharedDocumentRedirect('https://ref.supabase.co', null)).toBeNull();
  });
});
