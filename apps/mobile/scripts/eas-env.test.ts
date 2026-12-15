import {
  parseMapsProvider,
  resolveDataConfig,
  resolveRealtimeHost,
  resolveStorageConfig,
} from '@transport/shared';
import { describe, expect, it } from 'vitest';

import { resolveMobileAuth } from '../src/lib/auth-config';
import { readMobileEnv } from '../src/lib/env';
import { easEnv, toEnvFile } from './eas-env';

const EAS_PROJECT_ID = '00000000-0000-4000-8000-000000000000';
const aws = {
  BACKEND: 'aws',
  EAS_PROJECT_ID,
  COGNITO_REGION: 'us-east-1',
  COGNITO_CLIENT_ID: 'abcdefghij0123456789abcdef',
  DATA_URL: 'https://d111111abcdef8.cloudfront.net',
  REALTIME_HOST: 'abcdefghijklmnop.appsync-api.us-east-1.amazonaws.com',
};

describe('easEnv (AWS17)', () => {
  it('gives a build that the app reads as fully on AWS, without Supabase', () => {
    const env = easEnv(aws);
    expect(resolveMobileAuth(env).backend).toBe('cognito');
    expect(resolveDataConfig(env.EXPO_PUBLIC_DATA_BACKEND, env.EXPO_PUBLIC_DATA_URL)).toEqual({
      backend: 'aws',
      url: aws.DATA_URL,
    });
    expect(
      resolveStorageConfig(env.EXPO_PUBLIC_STORAGE_BACKEND, env.EXPO_PUBLIC_STORAGE_SIGNER_URL),
    ).toEqual({
      backend: 'aws',
      signerUrl: 'https://d111111abcdef8.cloudfront.net/functions/v1/storage-signer',
    });
    expect(resolveRealtimeHost(env.EXPO_PUBLIC_REALTIME_HOST)?.httpHost).toBe(aws.REALTIME_HOST);
    expect(parseMapsProvider(env.EXPO_PUBLIC_MAPS_PROVIDER)).toBe('aws');
    expect(readMobileEnv(env, { allowInsecureLocal: false, awsData: true }).ok).toBe(true);
  });

  it('goes back to Supabase with the switches alone', () => {
    const env = easEnv({ BACKEND: 'supabase', EAS_PROJECT_ID });
    // The AWS values may still be in EAS from an earlier build.
    const merged: Record<string, string> = { ...easEnv(aws), ...env };
    expect(resolveMobileAuth(merged)).toEqual({ backend: 'supabase', problem: null });
    expect(
      resolveDataConfig(merged.EXPO_PUBLIC_DATA_BACKEND, merged.EXPO_PUBLIC_DATA_URL).backend,
    ).toBe('supabase');
    expect(
      resolveStorageConfig(
        merged.EXPO_PUBLIC_STORAGE_BACKEND,
        merged.EXPO_PUBLIC_STORAGE_SIGNER_URL,
      ).backend,
    ).toBe('supabase');
    expect(parseMapsProvider(merged.EXPO_PUBLIC_MAPS_PROVIDER)).toBe('google');
  });

  it('refuses a missing or odd value without repeating it', () => {
    for (const name of [
      'EAS_PROJECT_ID',
      'COGNITO_REGION',
      'COGNITO_CLIENT_ID',
      'DATA_URL',
      'REALTIME_HOST',
    ]) {
      expect(() => easEnv({ ...aws, [name]: undefined })).toThrow(`${name} is missing`);
      expect(() => easEnv({ ...aws, [name]: 'sb_secret_value\nOTHER=1' })).toThrow(
        new Error(`${name} is not valid`),
      );
    }
    expect(() => easEnv({ ...aws, BACKEND: 'keep' })).toThrow('BACKEND');
    expect(() => easEnv({ ...aws, DATA_URL: 'http://d111111abcdef8.cloudfront.net' })).toThrow();
  });

  it('writes one public variable per line', () => {
    const lines = toEnvFile(easEnv(aws)).trimEnd().split('\n');
    expect(lines).toHaveLength(Object.keys(easEnv(aws)).length);
    for (const line of lines) expect(line).toMatch(/^EXPO_PUBLIC_[A-Z_]+=\S+$/u);
  });
});
