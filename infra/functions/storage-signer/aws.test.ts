import type { S3Client } from '@aws-sdk/client-s3';
import { describe, expect, it } from 'vitest';
import { AWS_DATA_PLACEHOLDER_KEY } from '../service-token/data-backend.ts';
import {
  awsDataApiConfig,
  createS3Client,
  parseDataApiConfig,
  parseStoredDataApi,
  presignGet,
  presignPut,
  uploadHeaders,
} from './aws.js';

// Presigning is local computation: fake credentials, no network.
function client(): S3Client {
  const s3 = createS3Client('us-east-1');
  s3.config.credentials = async () => ({
    accessKeyId: 'AKIDEXAMPLE',
    secretAccessKey: 'secret-example',
  });
  return s3;
}

describe('presigned upload URL', () => {
  it('signs the content type, the exact size, If-None-Match and the owner', async () => {
    const url = new URL(
      await presignPut(client(), 'files-bucket', {
        key: 'documents/a/b.pdf',
        contentType: 'application/pdf',
        size: 1234,
        owner: 'a8700000-0000-4000-8000-000000000001',
        expiresIn: 300,
      }),
    );
    expect(url.hostname).toBe('files-bucket.s3.us-east-1.amazonaws.com');
    expect(url.pathname).toBe('/documents/a/b.pdf');
    expect(url.searchParams.get('X-Amz-Expires')).toBe('300');
    expect(url.searchParams.get('X-Amz-SignedHeaders')?.split(';')).toEqual([
      'content-length',
      'content-type',
      'host',
      'if-none-match',
      'x-amz-tagging',
    ]);
    // AWS14: the pending tag is a signed header (S3 reads tags only from the
    // header), never a query parameter the client could leave out.
    expect(url.searchParams.has('x-amz-tagging')).toBe(false);
    expect(uploadHeaders('application/pdf')).toEqual({
      'Content-Type': 'application/pdf',
      'If-None-Match': '*',
      'x-amz-tagging': 'transport-upload=pending',
    });
    // The owner travels in the signed query string, so it cannot be changed.
    expect(url.searchParams.get('x-amz-meta-owner')).toBe('a8700000-0000-4000-8000-000000000001');
    // No checksum of an empty body (it would make every upload fail).
    expect([...url.searchParams.keys()].some((k) => k.toLowerCase().includes('checksum'))).toBe(
      false,
    );
  });
});

describe('presigned download URL', () => {
  it('expires, is not cached and downloads with the given name', async () => {
    const url = new URL(
      await presignGet(client(), 'files-bucket', {
        key: 'invoices/x.pdf',
        expiresIn: 60,
        download: 'Factura.pdf',
      }),
    );
    expect(url.searchParams.get('X-Amz-Expires')).toBe('60');
    expect(url.searchParams.get('response-cache-control')).toBe('no-store');
    expect(url.searchParams.get('response-content-disposition')).toBe(
      `attachment; filename="Factura.pdf"; filename*=UTF-8''Factura.pdf`,
    );
  });
});

describe('data API secret', () => {
  const valid = {
    dataApiUrl: 'https://p.example.test/rest/v1/',
    anonKey: 'anon',
    serviceRoleKey: 'service',
  };

  it('accepts a complete https configuration', () => {
    expect(parseDataApiConfig(JSON.stringify(valid))).toEqual({
      ...valid,
      dataApiUrl: 'https://p.example.test/rest/v1',
    });
  });

  it('treats a placeholder or an unsafe value as not configured', () => {
    for (const raw of [
      undefined,
      '',
      'not json',
      JSON.stringify({ generated: 'x' }),
      JSON.stringify({ ...valid, dataApiUrl: 'http://p.example.test/rest/v1' }),
      JSON.stringify({ ...valid, dataApiUrl: 'https://user:pw@p.example.test' }),
      JSON.stringify({ ...valid, serviceRoleKey: 'anon' }),
      JSON.stringify({ ...valid, anonKey: '' }),
    ]) {
      expect(parseDataApiConfig(raw), String(raw)).toBeNull();
    }
  });
});

describe('data API on AWS (AWS13)', () => {
  const dataUrl = 'https://d111111abcdef8.cloudfront.net';
  const token = 'eyJhbGciOiJSUzI1NiJ9.eyJyb2xlIjoic2VydmljZV9yb2xlIn0.c2ln';

  it('reads { "dataBackend": "aws" } as PostgREST on AWS, whatever else the secret holds', () => {
    expect(
      parseStoredDataApi(JSON.stringify({ dataBackend: 'aws', serviceRoleKey: 'generated' })),
    ).toEqual({ backend: 'aws' });
    expect(
      parseStoredDataApi(
        JSON.stringify({
          dataApiUrl: 'https://p.example.test/rest/v1',
          anonKey: 'anon',
          serviceRoleKey: 'service',
        }),
      ),
    ).toMatchObject({ backend: 'supabase' });
    expect(parseStoredDataApi(JSON.stringify({ dataBackend: 'supabase' }))).toBeNull();
    expect(parseStoredDataApi(undefined)).toBeNull();
  });

  it('uses DATA_URL, no anon key and a minted token for confirm', async () => {
    expect(
      await awsDataApiConfig({
        dataUrl: () => Promise.resolve(dataUrl),
        serviceToken: () => Promise.resolve(token),
      }),
    ).toEqual({
      dataApiUrl: `${dataUrl}/rest/v1`,
      anonKey: AWS_DATA_PLACEHOLDER_KEY,
      serviceRoleKey: token,
    });
  });

  it('is not configured without DATA_URL, a signing key or a working KMS', async () => {
    const ok = () => Promise.resolve(token);
    expect(
      await awsDataApiConfig({ dataUrl: () => Promise.resolve(undefined), serviceToken: ok }),
    ).toBeNull();
    expect(
      await awsDataApiConfig({ dataUrl: () => Promise.resolve('http://x.test'), serviceToken: ok }),
    ).toBeNull();
    expect(
      await awsDataApiConfig({ dataUrl: () => Promise.resolve(dataUrl), serviceToken: undefined }),
    ).toBeNull();
    expect(
      await awsDataApiConfig({
        dataUrl: () => Promise.resolve(dataUrl),
        serviceToken: () => Promise.reject(new Error('denied')),
      }),
    ).toBeNull();
  });
});
