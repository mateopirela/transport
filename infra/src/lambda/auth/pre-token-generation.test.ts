import { describe, expect, it, vi } from 'vitest';
import {
  createPreTokenHandler,
  platformUserId,
  type PreTokenGenerationV2Event,
} from './pre-token-generation.js';

const SUPABASE_ID = '0b4f3c2a-1d2e-4f50-8a9b-0c1d2e3f4a5b';
const COGNITO_SUB = '9e8d7c6b-5a49-4382-9716-05f4e3d2c1b0';

function event(
  attributes: Record<string, string>,
  triggerSource = 'TokenGeneration_Authentication',
): PreTokenGenerationV2Event {
  return {
    version: '2',
    triggerSource,
    region: 'us-east-1',
    userPoolId: 'us-east-1_pool',
    userName: COGNITO_SUB,
    callerContext: { clientId: 'client' },
    request: { userAttributes: attributes },
    response: { claimsAndScopeOverrideDetails: null },
  };
}

const access = (e: PreTokenGenerationV2Event) =>
  e.response.claimsAndScopeOverrideDetails?.accessTokenGeneration?.claimsToAddOrOverride;

describe('platformUserId', () => {
  it('keeps the Supabase uuid of a migrated account', () => {
    expect(
      platformUserId({ sub: COGNITO_SUB, 'custom:app_user_id': SUPABASE_ID.toUpperCase() }),
    ).toBe(SUPABASE_ID);
  });

  it('uses the sub of an account created in Cognito', () => {
    expect(platformUserId({ sub: COGNITO_SUB })).toBe(COGNITO_SUB);
    expect(platformUserId({ sub: COGNITO_SUB, 'custom:app_user_id': '' })).toBe(COGNITO_SUB);
  });

  it('refuses an account without a valid uuid', () => {
    expect(() => platformUserId({})).toThrow();
    expect(() => platformUserId({ sub: COGNITO_SUB, 'custom:app_user_id': 'admin' })).toThrow();
  });
});

describe('pre token generation', () => {
  it('adds role, app_user_id and aal1 to the access token', async () => {
    const handler = createPreTokenHandler(async () => []);
    const result = await handler(event({ sub: COGNITO_SUB, 'custom:app_user_id': SUPABASE_ID }));
    expect(access(result)).toEqual({
      role: 'authenticated',
      app_user_id: SUPABASE_ID,
      aal: 'aal1',
    });
    expect(
      result.response.claimsAndScopeOverrideDetails?.idTokenGeneration?.claimsToAddOrOverride,
    ).toEqual({ app_user_id: SUPABASE_ID });
  });

  it('issues aal2 only to accounts with TOTP on', async () => {
    const lookup = vi.fn(async () => ['SOFTWARE_TOKEN_MFA']);
    const result = await createPreTokenHandler(lookup)(event({ sub: COGNITO_SUB }));
    expect(lookup).toHaveBeenCalledWith('us-east-1_pool', COGNITO_SUB);
    expect(access(result)?.aal).toBe('aal2');

    const sms = await createPreTokenHandler(async () => ['SMS_MFA'])(event({ sub: COGNITO_SUB }));
    expect(access(sms)?.aal).toBe('aal1');

    // With SMS MFA on as well, the sign-in may have answered an SMS code.
    const both = await createPreTokenHandler(async () => ['SMS_MFA', 'SOFTWARE_TOKEN_MFA'])(
      event({ sub: COGNITO_SUB }),
    );
    expect(access(both)?.aal).toBe('aal1');
  });

  it('issues aal1 to refreshed tokens, which never passed the code', async () => {
    const lookup = vi.fn(async () => ['SOFTWARE_TOKEN_MFA']);
    for (const source of [
      'TokenGeneration_RefreshTokens',
      'TokenGeneration_NewPasswordChallenge',
      'TokenGeneration_AuthenticateDevice',
      'TokenGeneration_HostedAuth',
    ]) {
      const result = await createPreTokenHandler(lookup)(event({ sub: COGNITO_SUB }, source));
      expect(access(result)).toMatchObject({ role: 'authenticated', aal: 'aal1' });
    }
    expect(lookup).not.toHaveBeenCalled();
  });

  it('fails closed to aal1 when the lookup fails', async () => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const handler = createPreTokenHandler(async () => {
      throw Object.assign(new Error('boom'), { name: 'ThrottlingException' });
    });
    expect(access(await handler(event({ sub: COGNITO_SUB })))?.aal).toBe('aal1');
    // Never the attributes of the user.
    expect(JSON.stringify(error.mock.calls)).not.toContain(COGNITO_SUB);
    error.mockRestore();
  });

  it('adds the email and phone only when Cognito verified them (AWS12)', async () => {
    const handler = createPreTokenHandler(async () => []);
    const verified = await handler(
      event({
        sub: COGNITO_SUB,
        email: 'Ana@Example.com',
        email_verified: 'true',
        phone_number: '+528112345678',
        phone_number_verified: 'true',
      }),
    );
    expect(access(verified)).toMatchObject({
      app_email: 'ana@example.com',
      app_phone: '+528112345678',
    });
    const unverified = await handler(
      event({
        sub: COGNITO_SUB,
        email: 'ana@example.com',
        email_verified: 'false',
        phone_number: '+528112345678',
      }),
    );
    expect(access(unverified)).not.toHaveProperty('app_email');
    expect(access(unverified)).not.toHaveProperty('app_phone');
    // Never in the ID token, which the PostgREST check refuses anyway.
    expect(
      verified.response.claimsAndScopeOverrideDetails?.idTokenGeneration?.claimsToAddOrOverride,
    ).toEqual({ app_user_id: COGNITO_SUB });
  });

  it('carries the new sign-in of an operator, or that it is taken (X7)', async () => {
    const attributes = {
      sub: COGNITO_SUB,
      'custom:app_user_id': SUPABASE_ID,
      email: '528110000013@tel.transport.invalid',
      email_verified: 'true',
      phone_number: '+528110000099',
      phone_number_verified: 'true',
    };
    const email = '528110000099@tel.transport.invalid';
    const move = vi.fn(async () => ({ status: 'moved' as const, email }));
    const refresh = event(attributes, 'TokenGeneration_RefreshTokens');
    const moved = await createPreTokenHandler(async () => [], move)(refresh);
    expect(move).toHaveBeenCalledWith({
      userPoolId: 'us-east-1_pool',
      username: COGNITO_SUB,
      userId: SUPABASE_ID,
      attributes,
    });
    expect(access(moved)).toMatchObject({ app_email: email, app_phone: '+528110000099' });
    expect(access(moved)).not.toHaveProperty('app_phone_login');

    for (const status of ['taken', 'pending', 'unchanged'] as const) {
      const same = await createPreTokenHandler(
        async () => [],
        async () => ({ status }),
      )(event(attributes));
      expect(access(same)?.app_email).toBe(attributes.email);
      expect(access(same)?.app_phone_login).toBe(status === 'taken' ? 'taken' : undefined);
    }
  });

  it('never issues the role of the platform or a token without a user', async () => {
    const handler = createPreTokenHandler(async () => []);
    const result = await handler(event({ sub: COGNITO_SUB, 'custom:role': 'admin' }));
    expect(access(result)?.role).toBe('authenticated');
    await expect(handler(event({ sub: 'not-a-uuid' }))).rejects.toThrow();
  });
});
