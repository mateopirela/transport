import { describe, expect, it, vi } from 'vitest';

import { isAccountLockedError } from '../auth-security';
import { phoneVerificationError } from '../phone-verification';
import {
  encodeSignupMetadata,
  SIGNUP_METADATA_MAX_LENGTH,
  signupMetadataFromIdToken,
  syncCognitoAccount,
  syncCognitoAccountWithToken,
  withoutPendingCompany,
} from './accounts';
import { cognitoSettings, resolveAuthBackend } from './backend';
import {
  CognitoAuthError,
  createCognitoClient,
  decodeJwtPayload,
  sessionFrom,
  toCognitoAuthError,
  totpUri,
  type CognitoFetch,
} from './cognito';
import { createCognitoSessionStore, type SessionStorage } from './session';

const USER_ID = '0b4f3c2a-1d2e-4f50-8a9b-0c1d2e3f4a5b';
const SETTINGS = { region: 'us-east-1', clientId: 'abcdefghijklmnopqrstuvwxyz' };

const b64url = (value: object) =>
  btoa(String.fromCharCode(...new TextEncoder().encode(JSON.stringify(value))))
    .replace(/\+/gu, '-')
    .replace(/\//gu, '_')
    .replace(/=+$/u, '');

function token(claims: Record<string, unknown>): string {
  return `${b64url({ alg: 'RS256' })}.${b64url(claims)}.signature`;
}

const access = (extra: Record<string, unknown> = {}) =>
  token({ token_use: 'access', app_user_id: USER_ID, exp: 2_000, aal: 'aal1', ...extra });

interface Call {
  operation: string;
  body: Record<string, unknown>;
}

/** A fake Cognito: answers each operation from a table and records the calls. */
function fakeCognito(
  answers: Record<string, unknown | ((body: Record<string, unknown>) => unknown)>,
) {
  const calls: Call[] = [];
  const fetchImpl: CognitoFetch = async (url, init) => {
    expect(url).toBe('https://cognito-idp.us-east-1.amazonaws.com/');
    expect(init.headers['Content-Type']).toBe('application/x-amz-json-1.1');
    const operation =
      init.headers['X-Amz-Target']?.replace('AWSCognitoIdentityProviderService.', '') ?? '';
    const body = JSON.parse(init.body) as Record<string, unknown>;
    calls.push({ operation, body });
    const answer = answers[operation];
    const value = typeof answer === 'function' ? answer(body) : answer;
    if (value instanceof Error) {
      return {
        ok: false,
        status: 400,
        json: async () => ({ __type: value.name, message: value.message }),
      };
    }
    return { ok: true, status: 200, json: async () => value ?? {} };
  };
  return { calls, client: createCognitoClient(SETTINGS, fetchImpl) };
}

const cognitoError = (type: string, message = type) =>
  Object.assign(new Error(message), { name: type });

describe('resolveAuthBackend', () => {
  it('keeps Supabase unless the value is exactly cognito', () => {
    expect(resolveAuthBackend(undefined)).toBe('supabase');
    expect(resolveAuthBackend('')).toBe('supabase');
    expect(resolveAuthBackend('cognto')).toBe('supabase');
    expect(resolveAuthBackend(' Cognito ')).toBe('cognito');
  });

  it('accepts only well-formed Cognito settings', () => {
    expect(cognitoSettings({ region: 'us-east-1', clientId: SETTINGS.clientId })).toEqual(SETTINGS);
    expect(cognitoSettings({ region: 'evil.com/', clientId: SETTINGS.clientId })).toBeNull();
    expect(cognitoSettings({ region: 'us-east-1', clientId: '' })).toBeNull();
    expect(cognitoSettings({})).toBeNull();
  });
});

describe('tokens', () => {
  it('decodes a JWT payload, including UTF-8', () => {
    expect(decodeJwtPayload(token({ name: 'Peña', n: 1 }))).toEqual({ name: 'Peña', n: 1 });
    expect(decodeJwtPayload('nope')).toBeNull();
    expect(decodeJwtPayload('a.!!!.c')).toBeNull();
    expect(decodeJwtPayload(`a.${b64url({}).slice(0, 0)}x.c`)).toBeNull();
  });

  it('builds a session from the claims of the pre token trigger', () => {
    const session = sessionFrom({
      AccessToken: access({ aal: 'aal2' }),
      IdToken: 'id',
      RefreshToken: 'refresh',
    });
    expect(session).toMatchObject({
      userId: USER_ID,
      expiresAt: 2_000,
      aal: 'aal2',
      refreshToken: 'refresh',
    });
    // A refresh answer has no refresh token: the old one is kept.
    expect(sessionFrom({ AccessToken: access() }, 'old').refreshToken).toBe('old');
  });

  it('refuses a token without app_user_id (a pool without the trigger)', () => {
    expect(() => sessionFrom({ AccessToken: token({ exp: 2_000 }), RefreshToken: 'r' })).toThrow(
      CognitoAuthError,
    );
    expect(() => sessionFrom({ AccessToken: access() })).toThrow(CognitoAuthError);
  });

  it('builds the otpauth link of an authenticator app', () => {
    expect(totpUri('ABC123', 'ana@example.com')).toBe(
      'otpauth://totp/Transport:ana%40example.com?secret=ABC123&issuer=Transport',
    );
  });
});

describe('error mapping', () => {
  it('answers with the codes the apps already translate', () => {
    expect(
      toCognitoAuthError('NotAuthorizedException', 'Incorrect username or password.', 400).code,
    ).toBe('invalid_credentials');
    expect(toCognitoAuthError('UserNotFoundException', '', 400).code).toBe('invalid_credentials');
    expect(toCognitoAuthError('UserNotConfirmedException', '', 400).code).toBe(
      'email_not_confirmed',
    );
    expect(toCognitoAuthError('UsernameExistsException', '', 400).code).toBe('user_already_exists');
    expect(toCognitoAuthError('InvalidPasswordException', '', 400).code).toBe('weak_password');
    expect(toCognitoAuthError('LimitExceededException', '', 400).code).toBe(
      'over_request_rate_limit',
    );
    expect(toCognitoAuthError('TooManyRequestsException', '', 429).code).toBe(
      'over_request_rate_limit',
    );
    expect(toCognitoAuthError('InvalidParameterException', '', 400).code).toBe('validation_failed');
    expect(toCognitoAuthError('Whatever', '', 500).code).toBe('unexpected_failure');
    expect(toCognitoAuthError('PasswordResetRequiredException', '', 400).code).toBe(
      'password_reset_required',
    );
    expect(
      toCognitoAuthError('NotAuthorizedException', 'Refresh Token has expired', 400).code,
    ).toBe('session_expired');
  });

  it('reads codes by context: sign-in, second factor or a sent code', () => {
    expect(toCognitoAuthError('CodeMismatchException', '', 400, 'mfa').code).toBe(
      'mfa_verification_failed',
    );
    expect(toCognitoAuthError('CodeMismatchException', '', 400, 'code').code).toBe('otp_expired');
    expect(toCognitoAuthError('ExpiredCodeException', '', 400, 'mfa').code).toBe(
      'mfa_challenge_expired',
    );
    expect(toCognitoAuthError('ExpiredCodeException', '', 400).code).toBe('otp_expired');
    expect(
      toCognitoAuthError('NotAuthorizedException', 'Invalid session for the user.', 400, 'mfa')
        .code,
    ).toBe('mfa_challenge_expired');
    expect(toCognitoAuthError('EnableSoftwareTokenMFAException', '', 400, 'mfa').code).toBe(
      'mfa_verification_failed',
    );
    expect(toCognitoAuthError('AliasExistsException', '', 400, 'code').code).toBe('phone_exists');
    expect(toCognitoAuthError('AliasExistsException', '', 400).code).toBe('user_already_exists');
    expect(toCognitoAuthError('CodeDeliveryFailureException', '', 400, 'code').code).toBe(
      'sms_send_failed',
    );
    expect(toCognitoAuthError('CodeDeliveryFailureException', '', 400).code).toBe(
      'over_email_send_rate_limit',
    );
    // The phone screens show their own messages for these codes.
    expect(
      phoneVerificationError(toCognitoAuthError('CodeMismatchException', '', 400, 'code')),
    ).toBe('code_rejected');
  });

  it('reports Cognito lockouts as the account lock of the platform', () => {
    for (const error of [
      toCognitoAuthError('NotAuthorizedException', 'Password attempts exceeded', 400),
      toCognitoAuthError('NotAuthorizedException', 'Password attempts exceeded', 400, 'mfa'),
      toCognitoAuthError('TooManyFailedAttemptsException', '', 400),
      toCognitoAuthError('TooManyFailedAttemptsException', '', 400, 'mfa'),
    ]) {
      expect(isAccountLockedError(error)).toBe(true);
    }
  });
});

describe('Cognito client', () => {
  it('signs in with the password flow', async () => {
    const { calls, client } = fakeCognito({
      InitiateAuth: {
        AuthenticationResult: { AccessToken: access(), IdToken: 'id', RefreshToken: 'r' },
      },
    });
    const result = await client.signIn('ana@example.com', 'secreta123');
    expect(result).toMatchObject({ kind: 'signed_in', session: { userId: USER_ID } });
    expect(calls[0]).toEqual({
      operation: 'InitiateAuth',
      body: {
        ClientId: SETTINGS.clientId,
        AuthFlow: 'USER_PASSWORD_AUTH',
        AuthParameters: { USERNAME: 'ana@example.com', PASSWORD: 'secreta123' },
      },
    });
  });

  it('asks for the TOTP code and answers the challenge', async () => {
    const { calls, client } = fakeCognito({
      InitiateAuth: {
        ChallengeName: 'SOFTWARE_TOKEN_MFA',
        Session: 'challenge',
        ChallengeParameters: { USER_ID_FOR_SRP: 'cognito-username' },
      },
      RespondToAuthChallenge: {
        AuthenticationResult: { AccessToken: access({ aal: 'aal2' }), RefreshToken: 'r' },
      },
    });
    const result = await client.signIn('admin@example.com', 'secreta123');
    expect(result).toEqual({
      kind: 'totp_required',
      challenge: 'challenge',
      username: 'cognito-username',
    });
    const session = await client.answerTotp('challenge', 'cognito-username', '123456');
    expect(session.aal).toBe('aal2');
    expect(calls[1]?.body).toMatchObject({
      ChallengeName: 'SOFTWARE_TOKEN_MFA',
      Session: 'challenge',
      ChallengeResponses: { USERNAME: 'cognito-username', SOFTWARE_TOKEN_MFA_CODE: '123456' },
    });
  });

  it('maps a wrong TOTP code and an expired challenge', async () => {
    const wrong = fakeCognito({
      RespondToAuthChallenge: cognitoError('CodeMismatchException'),
    }).client;
    await expect(wrong.answerTotp('c', 'u', '000000')).rejects.toMatchObject({
      code: 'mfa_verification_failed',
    });
    const empty = fakeCognito({ RespondToAuthChallenge: {} }).client;
    await expect(empty.answerTotp('c', 'u', '000000')).rejects.toMatchObject({
      code: 'mfa_challenge_expired',
    });
  });

  it('sends a migrated account with a weak password to recovery', async () => {
    const { client } = fakeCognito({
      InitiateAuth: cognitoError('PasswordResetRequiredException'),
    });
    expect(await client.signIn('ana@example.com', 'corta')).toEqual({
      kind: 'password_reset_required',
    });
  });

  it('maps a wrong password and refuses unknown challenges', async () => {
    const wrong = fakeCognito({
      InitiateAuth: cognitoError(
        'com.amazonaws#NotAuthorizedException',
        'Incorrect username or password.',
      ),
    }).client;
    await expect(wrong.signIn('a@b.co', 'x')).rejects.toMatchObject({
      code: 'invalid_credentials',
      cognitoType: 'NotAuthorizedException',
    });
    const odd = fakeCognito({
      InitiateAuth: { ChallengeName: 'NEW_PASSWORD_REQUIRED', Session: 's' },
    }).client;
    await expect(odd.signIn('a@b.co', 'x')).rejects.toMatchObject({ code: 'unexpected_failure' });
  });

  it('reports an unreachable Cognito as a network error', async () => {
    const client = createCognitoClient(SETTINGS, async () => {
      throw new TypeError('fetch failed');
    });
    await expect(client.signIn('a@b.co', 'x')).rejects.toMatchObject({ code: 'network_error' });
  });

  it('registers, confirms the code and sends another', async () => {
    const delivery = { DeliveryMedium: 'EMAIL', Destination: 'a***@e***' };
    const { calls, client } = fakeCognito({
      SignUp: { UserConfirmed: false, CodeDeliveryDetails: delivery },
      ConfirmSignUp: {},
      ResendConfirmationCode: { CodeDeliveryDetails: delivery },
    });
    expect(
      await client.signUp({
        email: 'ana@example.com',
        password: 'secreta123',
        fullName: 'Ana Peña',
        phone: '+5218112345678',
      }),
    ).toEqual({ confirmed: false, delivery: { medium: 'EMAIL', destination: 'a***@e***' } });
    expect(calls[0]?.body).toEqual({
      ClientId: SETTINGS.clientId,
      Username: 'ana@example.com',
      Password: 'secreta123',
      UserAttributes: [
        { Name: 'email', Value: 'ana@example.com' },
        { Name: 'name', Value: 'Ana Peña' },
        { Name: 'phone_number', Value: '+5218112345678' },
      ],
    });
    // The app can never send the platform user id.
    expect(JSON.stringify(calls[0]?.body)).not.toContain('app_user_id');
    await client.confirmSignUp('ana@example.com', '123456');
    expect(calls[1]?.body).toMatchObject({
      Username: 'ana@example.com',
      ConfirmationCode: '123456',
    });
    expect(await client.resendSignUpCode('ana@example.com')).toMatchObject({ medium: 'EMAIL' });
  });

  it('maps a wrong registration code and a taken email', async () => {
    const { client } = fakeCognito({
      ConfirmSignUp: cognitoError('CodeMismatchException'),
      SignUp: cognitoError('UsernameExistsException'),
    });
    await expect(client.confirmSignUp('a@b.co', '1')).rejects.toMatchObject({
      code: 'otp_expired',
    });
    await expect(client.signUp({ email: 'a@b.co', password: 'secreta123' })).rejects.toMatchObject({
      code: 'user_already_exists',
    });
  });

  it('recovers and changes the password', async () => {
    const { calls, client } = fakeCognito({
      ForgotPassword: { CodeDeliveryDetails: { DeliveryMedium: 'SMS', Destination: '+52***78' } },
      ConfirmForgotPassword: {},
      ChangePassword: {},
    });
    expect(await client.requestPasswordReset('ana@example.com')).toEqual({
      medium: 'SMS',
      destination: '+52***78',
    });
    await client.confirmPasswordReset('ana@example.com', '123456', 'nueva1234');
    expect(calls[1]?.body).toMatchObject({ ConfirmationCode: '123456', Password: 'nueva1234' });
    await client.changePassword('token', 'vieja1234', 'nueva1234');
    expect(calls[2]?.body).toEqual({
      AccessToken: 'token',
      PreviousPassword: 'vieja1234',
      ProposedPassword: 'nueva1234',
    });
  });

  it('enrolls TOTP and turns it on', async () => {
    const { calls, client } = fakeCognito({
      AssociateSoftwareToken: { SecretCode: 'SECRET' },
      VerifySoftwareToken: { Status: 'SUCCESS' },
      SetUserMFAPreference: {},
      GlobalSignOut: {},
    });
    expect(await client.startTotpEnrollment('token')).toEqual({ secret: 'SECRET' });
    await client.verifyTotpEnrollment('token', '123456');
    expect(calls.map((c) => c.operation)).toEqual([
      'AssociateSoftwareToken',
      'VerifySoftwareToken',
      'SetUserMFAPreference',
      // Sessions from before TOTP end.
      'GlobalSignOut',
    ]);
    expect(calls[2]?.body).toEqual({
      AccessToken: 'token',
      SoftwareTokenMfaSettings: { Enabled: true, PreferredMfa: true },
    });
  });

  it('does not turn TOTP on after a wrong first code', async () => {
    const failed = fakeCognito({ VerifySoftwareToken: { Status: 'ERROR' } });
    await expect(failed.client.verifyTotpEnrollment('token', '000000')).rejects.toMatchObject({
      code: 'mfa_verification_failed',
    });
    expect(failed.calls.map((c) => c.operation)).toEqual(['VerifySoftwareToken']);
    const noSecret = fakeCognito({ AssociateSoftwareToken: {} }).client;
    await expect(noSecret.startTotpEnrollment('token')).rejects.toMatchObject({
      code: 'unexpected_failure',
    });
  });

  it('verifies a phone with a texted code', async () => {
    const sms = { DeliveryMedium: 'SMS', Destination: '+52***78' };
    const { calls, client } = fakeCognito({
      UpdateUserAttributes: { CodeDeliveryDetailsList: [sms] },
      VerifyUserAttribute: {},
    });
    expect(await client.sendPhoneCode('token', '+5218112345678')).toMatchObject({ medium: 'SMS' });
    await client.verifyPhoneCode('token', '123456');
    expect(calls[1]?.body).toEqual({
      AccessToken: 'token',
      AttributeName: 'phone_number',
      Code: '123456',
    });

    const same = fakeCognito({
      UpdateUserAttributes: {},
      GetUserAttributeVerificationCode: { CodeDeliveryDetails: sms },
    });
    expect(await same.client.sendPhoneCode('token', '+5218112345678')).toMatchObject({
      medium: 'SMS',
    });
    expect(same.calls.map((c) => c.operation)).toEqual([
      'UpdateUserAttributes',
      'GetUserAttributeVerificationCode',
    ]);
  });
});

describe('session store', () => {
  function memory(initial: string | null = null): SessionStorage & { value: string | null } {
    return {
      value: initial,
      get() {
        return this.value;
      },
      set(value) {
        this.value = value;
      },
      remove() {
        this.value = null;
      },
    };
  }

  const stored = (expiresAt: number) =>
    JSON.stringify({
      accessToken: 'a',
      idToken: 'i',
      refreshToken: 'r',
      expiresAt,
      userId: USER_ID,
      aal: 'aal1',
    });

  function store(
    storage: SessionStorage,
    client: Partial<Record<'refresh' | 'revoke' | 'signOutEverywhere', unknown>>,
  ) {
    return createCognitoSessionStore({
      storage,
      now: () => 1_000,
      client: {
        refresh: vi.fn(),
        revoke: vi.fn(),
        signOutEverywhere: vi.fn(),
        ...client,
      } as never,
    });
  }

  it('returns a fresh session as is', async () => {
    const refresh = vi.fn();
    const s = store(memory(stored(5_000)), { refresh });
    expect(await s.current()).toMatchObject({ userId: USER_ID });
    expect(refresh).not.toHaveBeenCalled();
  });

  it('refreshes a token about to expire once, and tells the listeners', async () => {
    const next = sessionFrom({ AccessToken: access({ exp: 9_000 }) }, 'r');
    const refresh = vi.fn(async () => next);
    const storage = memory(stored(1_030));
    const s = store(storage, { refresh });
    const listener = vi.fn();
    s.subscribe(listener);
    const [a, b] = await Promise.all([s.current(), s.current()]);
    expect(a).toEqual(next);
    expect(b).toEqual(next);
    expect(refresh).toHaveBeenCalledTimes(1);
    expect(refresh).toHaveBeenCalledWith('r');
    expect(listener).toHaveBeenCalledWith(next);
    expect(JSON.parse(storage.value ?? '{}')).toMatchObject({ expiresAt: 9_000 });
  });

  it('ends the session when Cognito refuses the refresh token, not when offline', async () => {
    const revoked = memory(stored(900));
    const s = store(revoked, {
      refresh: async () => {
        throw toCognitoAuthError('NotAuthorizedException', 'Refresh Token has been revoked', 400);
      },
    });
    expect(await s.current()).toBeNull();
    expect(revoked.value).toBeNull();

    const offline = memory(stored(900));
    const o = store(offline, {
      refresh: async () => {
        throw new CognitoAuthError('network_error', 'NetworkError', 0, 'offline');
      },
    });
    await expect(o.current()).rejects.toMatchObject({ code: 'network_error' });
    expect(offline.value).not.toBeNull();
  });

  it('keeps the session on a rate limit or a Cognito outage', async () => {
    for (const [type, status] of [
      ['TooManyRequestsException', 429],
      ['InternalErrorException', 500],
    ] as const) {
      const storage = memory(stored(900));
      const s = store(storage, {
        refresh: async () => {
          throw toCognitoAuthError(type, 'try later', status);
        },
      });
      await expect(s.current()).rejects.toBeInstanceOf(CognitoAuthError);
      expect(storage.value).not.toBeNull();
    }
  });

  it('drops a refresh that finishes after a sign-out', async () => {
    const storage = memory(stored(900));
    let answer: (session: unknown) => void = () => undefined;
    const s = store(storage, {
      refresh: () => new Promise((resolve) => (answer = resolve)),
      revoke: async () => undefined,
    });
    const pending = s.current();
    await s.signOut();
    answer(JSON.parse(stored(9_000)));
    expect(await pending).toBeNull();
    expect(storage.value).toBeNull();
  });

  it('drops a failed refresh that finishes after another account signs in', async () => {
    const storage = memory(stored(900));
    let fail: (error: unknown) => void = () => undefined;
    const s = store(storage, {
      refresh: () => new Promise((_resolve, reject) => (fail = reject)),
    });
    const pending = s.current();
    const other = { ...JSON.parse(stored(9_000)), userId: '22222222-2222-4222-8222-222222222222' };
    await s.save(other);
    fail(toCognitoAuthError('NotAuthorizedException', 'revoked', 400));
    expect(await pending).toMatchObject({ userId: other.userId });
    expect(JSON.parse(storage.value ?? '{}')).toMatchObject({ userId: other.userId });
  });

  it('ignores a broken stored value', async () => {
    expect(await store(memory('{bad'), {}).current()).toBeNull();
    expect(await store(memory(JSON.stringify({ accessToken: 1 })), {}).peek()).toBeNull();
    expect(await store(memory(null), {}).refreshNow()).toBeNull();
  });

  it('signs out locally even when Cognito cannot be reached', async () => {
    const storage = memory(stored(5_000));
    const revoke = vi.fn(async () => {
      throw new Error('offline');
    });
    const s = store(storage, { revoke });
    const listener = vi.fn();
    const unsubscribe = s.subscribe(listener);
    await s.signOut();
    expect(revoke).toHaveBeenCalledWith('r');
    expect(storage.value).toBeNull();
    expect(listener).toHaveBeenCalledWith(null);
    unsubscribe();

    const everywhere = vi.fn(async () => undefined);
    const g = store(memory(stored(5_000)), { signOutEverywhere: everywhere });
    await g.signOut({ everywhere: true });
    expect(everywhere).toHaveBeenCalledWith('a');
  });
});

describe('Cognito accounts (AWS12)', () => {
  const metadata = {
    role: 'shipper',
    full_name: 'Ana Pérez',
    phone: '+528112345678',
    terms_version: '2026-11-10',
    pending_company: { kind: 'shipper', legalName: 'Ana SA' },
  };

  it('keeps the sign-up metadata in custom:signup and reads it back from the ID token', async () => {
    const { calls, client } = fakeCognito({ SignUp: { UserConfirmed: false } });
    await client.signUp({
      email: 'ana@example.com',
      password: 'secreta123',
      metadata: encodeSignupMetadata(metadata),
    });
    const attributes = calls[0]?.body.UserAttributes as { Name: string; Value: string }[];
    // No phone_number: the email gets the code; the phone is confirmed later.
    expect(attributes.map((a) => a.Name)).toEqual(['email', 'custom:signup']);
    const idToken = token({ 'custom:signup': attributes[1]?.Value });
    expect(signupMetadataFromIdToken(idToken)).toEqual(metadata);
    expect(signupMetadataFromIdToken(token({ 'custom:signup': 'not json' }))).toEqual({});
    expect(signupMetadataFromIdToken(undefined)).toEqual({});
  });

  it('drops a company too long for the attribute, never the account fields', () => {
    const long = { ...metadata, pending_company: { units: 'x'.repeat(3000) } };
    const encoded = encodeSignupMetadata(long);
    expect(encoded.length).toBeLessThanOrEqual(SIGNUP_METADATA_MAX_LENGTH);
    expect(JSON.parse(encoded)).toEqual({
      role: 'shipper',
      full_name: 'Ana Pérez',
      phone: '+528112345678',
      terms_version: '2026-11-10',
    });
    expect(JSON.parse(withoutPendingCompany(metadata))).not.toHaveProperty('pending_company');
  });

  it('syncs the account with the metadata of the ID token', async () => {
    const rpc = vi.fn(async () => ({ error: null }));
    await syncCognitoAccount({ rpc }, token({ 'custom:signup': JSON.stringify(metadata) }));
    expect(rpc).toHaveBeenCalledWith('cognito_sync_account', { p_metadata: metadata });
    await syncCognitoAccount({ rpc }, token({}));
    expect(rpc).toHaveBeenLastCalledWith('cognito_sync_account', { p_metadata: null });
  });

  it('maps the Pre sign-up refusal to a taken email', () => {
    expect(
      toCognitoAuthError(
        'UserLambdaValidationException',
        'PreSignUp failed with error ACCOUNT_IN_SUPABASE.',
        400,
      ).code,
    ).toBe('user_already_exists');
    expect(
      toCognitoAuthError(
        'UserLambdaValidationException',
        'PreSignUp failed with error SIGN_UP_UNAVAILABLE.',
        400,
      ).code,
    ).toBe('unexpected_failure');
  });

  it('reads the MFA methods of the account', async () => {
    const { calls, client } = fakeCognito({
      GetUser: {
        UserMFASettingList: ['SOFTWARE_TOKEN_MFA'],
        UserAttributes: [{ Name: 'email', Value: 'ana@example.com' }],
      },
      UpdateUserAttributes: {},
    });
    expect(await client.getUser('access')).toEqual({
      mfa: ['SOFTWARE_TOKEN_MFA'],
      attributes: { email: 'ana@example.com' },
    });
    await client.updateSignupMetadata('access', '{}');
    expect(calls[1]?.body).toEqual({
      AccessToken: 'access',
      UserAttributes: [{ Name: 'custom:signup', Value: '{}' }],
    });
  });
});

describe('syncCognitoAccountWithToken (AWS12)', () => {
  it('posts to the /rest/v1 route CloudFront forwards to PostgREST', async () => {
    const send = vi.fn(async () => new Response(null, { status: 204 }));
    const result = await syncCognitoAccountWithToken({
      url: 'https://data.example.com/',
      accessToken: 'access',
      idToken: null,
      fetch: send,
    });
    expect(result).toEqual({ error: null });
    expect(send).toHaveBeenCalledWith(
      'https://data.example.com/rest/v1/rpc/cognito_sync_account',
      expect.objectContaining({
        method: 'POST',
        headers: expect.objectContaining({ authorization: 'Bearer access' }),
        body: JSON.stringify({ p_metadata: null }),
      }),
    );
  });
});
