import type { CognitoSettings } from './backend';

/** Custom attribute with the sign-up form's choices (AWS12, infra/src/lambda/auth/claims.ts). */
export const SIGNUP_ATTRIBUTE = 'custom:signup';

// Access with Amazon Cognito (AWS7, docs/plan-aws.md §3): a small client of
// the user pools API for public app clients, the same in the web (server
// side) and the app. Every operation here is one Cognito allows without AWS
// credentials: sign-in with InitiateAuth (USER_PASSWORD_AUTH, the flow the
// Migrate user trigger needs), registration and its code, password recovery,
// TOTP and the session (refresh, sign-out).
//
// Errors come back with the codes of Supabase Auth (`invalid_credentials`,
// `weak_password`, `otp_expired`…), so the Spanish messages the apps already
// map (auth-errors, second-factor-errors, phone-verification) keep working.

/** The part of `fetch` this client uses (web, app and tests). */
export type CognitoFetch = (
  url: string,
  init: { method: 'POST'; headers: Record<string, string>; body: string },
) => Promise<{ ok: boolean; status: number; json(): Promise<unknown> }>;

/** A signed-in session. `userId` and `aal` are read from the access token for the UI only. */
export interface CognitoSession {
  readonly accessToken: string;
  readonly idToken: string;
  readonly refreshToken: string;
  /** Seconds since the epoch when the access token expires. */
  readonly expiresAt: number;
  /** The platform user id (the `app_user_id` claim of the pre token trigger). */
  readonly userId: string;
  readonly aal: 'aal1' | 'aal2';
}

export class CognitoAuthError extends Error {
  override readonly name = 'CognitoAuthError';
  constructor(
    /** A code of Supabase Auth with the same meaning (see the class comment above). */
    readonly code: string,
    /** Cognito's exception name, e.g. NotAuthorizedException. */
    readonly cognitoType: string,
    readonly status: number,
    message: string,
  ) {
    super(message);
  }
}

export type SignInResult =
  | { kind: 'signed_in'; session: CognitoSession }
  /** The account has TOTP on: ask for the code and call answerTotp. */
  | { kind: 'totp_required'; challenge: string; username: string }
  /** A migrated account with a weak password: it must set a new one (recovery flow). */
  | { kind: 'password_reset_required' };

/** Where Cognito sent a code (masked, e.g. "a***@e***"). */
export interface CodeDelivery {
  medium: 'EMAIL' | 'SMS' | null;
  destination: string | null;
}

/** Same message as the lock of Supabase's hooks, so isAccountLockedError() applies. */
const LOCKED = 'Account temporarily locked';

type Context = 'auth' | 'mfa' | 'code';

/** Cognito exception → Supabase Auth code. */
export function toCognitoAuthError(
  type: string,
  message: string,
  status: number,
  context: Context = 'auth',
): CognitoAuthError {
  const make = (code: string, text = message) => new CognitoAuthError(code, type, status, text);
  switch (type) {
    case 'NotAuthorizedException':
      if (/attempts exceeded/iu.test(message)) {
        return make(
          context === 'mfa' ? 'mfa_verification_rejected' : 'invalid_credentials',
          LOCKED,
        );
      }
      if (context === 'mfa' && /session/iu.test(message)) return make('mfa_challenge_expired');
      if (/refresh token|access token|revoked|expired/iu.test(message)) {
        return make('session_expired');
      }
      return make('invalid_credentials');
    case 'UserNotFoundException':
      return make('invalid_credentials');
    case 'UserNotConfirmedException':
      return make('email_not_confirmed');
    case 'PasswordResetRequiredException':
      return make('password_reset_required');
    case 'UsernameExistsException':
      return make('user_already_exists');
    case 'AliasExistsException':
      return make(context === 'code' ? 'phone_exists' : 'user_already_exists');
    case 'InvalidPasswordException':
      return make('weak_password');
    case 'CodeMismatchException':
      return make(context === 'mfa' ? 'mfa_verification_failed' : 'otp_expired');
    case 'ExpiredCodeException':
      return make(context === 'mfa' ? 'mfa_challenge_expired' : 'otp_expired');
    case 'EnableSoftwareTokenMFAException':
      return make('mfa_verification_failed');
    case 'TooManyFailedAttemptsException':
      return make(context === 'mfa' ? 'mfa_verification_rejected' : 'invalid_credentials', LOCKED);
    case 'LimitExceededException':
    case 'TooManyRequestsException':
      return make('over_request_rate_limit');
    case 'CodeDeliveryFailureException':
      return make(context === 'code' ? 'sms_send_failed' : 'over_email_send_rate_limit');
    case 'InvalidParameterException':
      return make('validation_failed');
    case 'UserLambdaValidationException':
      // The Pre sign-up trigger (AWS12): the email still has an account in
      // Supabase, which moves at sign-in; anything else is a failed check.
      return make(
        /ACCOUNT_IN_SUPABASE/u.test(message) ? 'user_already_exists' : 'unexpected_failure',
      );
    default:
      return make('unexpected_failure');
  }
}

// ---------------------------------------------------------------------------
// Tokens
// ---------------------------------------------------------------------------

const B64 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_';

/** The payload of a JWT, without checking its signature (PostgREST does that). */
export function decodeJwtPayload(token: string): Record<string, unknown> | null {
  const part = token.split('.')[1];
  if (!part) return null;
  const bytes: number[] = [];
  let buffer = 0;
  let bits = 0;
  for (const char of part.replace(/[=]+$/u, '').replace(/\+/gu, '-').replace(/\//gu, '_')) {
    const value = B64.indexOf(char);
    if (value < 0) return null;
    buffer = (buffer << 6) | value;
    bits += 6;
    if (bits >= 8) {
      bits -= 8;
      bytes.push((buffer >> bits) & 0xff);
    }
  }
  try {
    // UTF-8 without TextDecoder (not in every React Native runtime).
    const text = decodeURIComponent(
      bytes.map((b) => `%${b.toString(16).padStart(2, '0')}`).join(''),
    );
    const payload: unknown = JSON.parse(text);
    return payload && typeof payload === 'object' ? (payload as Record<string, unknown>) : null;
  } catch {
    return null;
  }
}

interface AuthenticationResult {
  AccessToken?: string;
  IdToken?: string;
  RefreshToken?: string;
}

/** A session from Cognito's AuthenticationResult; a refresh keeps the old refresh token. */
export function sessionFrom(result: AuthenticationResult, refreshToken?: string): CognitoSession {
  const accessToken = result.AccessToken ?? '';
  const claims = decodeJwtPayload(accessToken);
  const refresh = result.RefreshToken ?? refreshToken ?? '';
  const userId = claims?.app_user_id;
  const expiresAt = claims?.exp;
  if (!claims || typeof userId !== 'string' || typeof expiresAt !== 'number' || !refresh) {
    // A pool without the pre token trigger, or a broken answer: no session.
    throw new CognitoAuthError('unexpected_failure', 'InvalidToken', 500, 'Invalid Cognito token');
  }
  return {
    accessToken,
    idToken: result.IdToken ?? '',
    refreshToken: refresh,
    expiresAt,
    userId,
    aal: claims.aal === 'aal2' ? 'aal2' : 'aal1',
  };
}

/** The otpauth:// link authenticator apps read from a QR (TOTP enrollment). */
export function totpUri(secret: string, account: string, issuer = 'Transport'): string {
  const label = `${encodeURIComponent(issuer)}:${encodeURIComponent(account)}`;
  return `otpauth://totp/${label}?secret=${encodeURIComponent(secret)}&issuer=${encodeURIComponent(issuer)}`;
}

// ---------------------------------------------------------------------------
// Client
// ---------------------------------------------------------------------------

export interface SignUpInput {
  email: string;
  password: string;
  fullName?: string;
  /**
   * E.164; becomes the account's phone_number (Cognito would then text the
   * sign-up code to it). The apps leave it out: the email gets the sign-up
   * code and the phone is confirmed afterwards (D15-E4, AWS12).
   */
  phone?: string;
  /** The sign-up form's choices, already encoded (encodeSignupMetadata). */
  metadata?: string;
}

/** What GetUser says about the signed-in account. */
export interface CognitoUserInfo {
  /** The MFA methods turned on (e.g. SOFTWARE_TOKEN_MFA). */
  mfa: readonly string[];
  attributes: Readonly<Record<string, string>>;
}

export function createCognitoClient(settings: CognitoSettings, fetchImpl: CognitoFetch) {
  const endpoint = `https://cognito-idp.${settings.region}.amazonaws.com/`;
  const { clientId } = settings;

  async function call<T>(operation: string, body: object, context: Context = 'auth'): Promise<T> {
    let response: Awaited<ReturnType<CognitoFetch>>;
    try {
      response = await fetchImpl(endpoint, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/x-amz-json-1.1',
          'X-Amz-Target': `AWSCognitoIdentityProviderService.${operation}`,
        },
        body: JSON.stringify(body),
      });
    } catch {
      throw new CognitoAuthError('network_error', 'NetworkError', 0, 'Cognito is unreachable');
    }
    const payload = (await response.json().catch(() => ({}))) as Record<string, unknown>;
    if (!response.ok) {
      const rawType = typeof payload.__type === 'string' ? payload.__type : 'UnknownError';
      const type = rawType.slice(rawType.lastIndexOf('#') + 1);
      const message =
        typeof payload.message === 'string'
          ? payload.message
          : typeof payload.Message === 'string'
            ? payload.Message
            : type;
      throw toCognitoAuthError(type, message, response.status, context);
    }
    return payload as T;
  }

  const delivery = (details: unknown): CodeDelivery => {
    const d = (details ?? {}) as { DeliveryMedium?: unknown; Destination?: unknown };
    return {
      medium: d.DeliveryMedium === 'EMAIL' || d.DeliveryMedium === 'SMS' ? d.DeliveryMedium : null,
      destination: typeof d.Destination === 'string' ? d.Destination : null,
    };
  };

  interface AuthAnswer {
    AuthenticationResult?: AuthenticationResult;
    ChallengeName?: string;
    Session?: string;
    ChallengeParameters?: Record<string, string>;
  }

  return {
    /** Email (or the synthetic email of an operator, or an E.164 phone) and password. */
    async signIn(username: string, password: string): Promise<SignInResult> {
      let answer: AuthAnswer;
      try {
        answer = await call<AuthAnswer>('InitiateAuth', {
          ClientId: clientId,
          AuthFlow: 'USER_PASSWORD_AUTH',
          AuthParameters: { USERNAME: username, PASSWORD: password },
        });
      } catch (error) {
        if (error instanceof CognitoAuthError && error.code === 'password_reset_required') {
          return { kind: 'password_reset_required' };
        }
        throw error;
      }
      if (answer.AuthenticationResult) {
        return { kind: 'signed_in', session: sessionFrom(answer.AuthenticationResult) };
      }
      if (answer.ChallengeName === 'SOFTWARE_TOKEN_MFA' && answer.Session) {
        return {
          kind: 'totp_required',
          challenge: answer.Session,
          username: answer.ChallengeParameters?.USER_ID_FOR_SRP ?? username,
        };
      }
      // No other challenge is configured (no SMS MFA, no admin-created users).
      throw new CognitoAuthError(
        'unexpected_failure',
        answer.ChallengeName ?? 'UnknownChallenge',
        500,
        'Unsupported sign-in challenge',
      );
    },

    /** The 6 digits of the authenticator app after signIn returned totp_required. */
    async answerTotp(challenge: string, username: string, code: string): Promise<CognitoSession> {
      const answer = await call<AuthAnswer>(
        'RespondToAuthChallenge',
        {
          ClientId: clientId,
          ChallengeName: 'SOFTWARE_TOKEN_MFA',
          Session: challenge,
          ChallengeResponses: { USERNAME: username, SOFTWARE_TOKEN_MFA_CODE: code },
        },
        'mfa',
      );
      if (!answer.AuthenticationResult) {
        throw new CognitoAuthError('mfa_challenge_expired', 'NoResult', 400, 'No session');
      }
      return sessionFrom(answer.AuthenticationResult);
    },

    async refresh(refreshToken: string): Promise<CognitoSession> {
      const answer = await call<AuthAnswer>('InitiateAuth', {
        ClientId: clientId,
        AuthFlow: 'REFRESH_TOKEN_AUTH',
        AuthParameters: { REFRESH_TOKEN: refreshToken },
      });
      if (!answer.AuthenticationResult) {
        throw new CognitoAuthError('session_expired', 'NoResult', 400, 'No session');
      }
      return sessionFrom(answer.AuthenticationResult, refreshToken);
    },

    /** Registration; Cognito emails a code that confirmSignUp checks. */
    async signUp(input: SignUpInput): Promise<{ confirmed: boolean; delivery: CodeDelivery }> {
      const attributes = [
        { Name: 'email', Value: input.email },
        ...(input.fullName ? [{ Name: 'name', Value: input.fullName }] : []),
        ...(input.phone ? [{ Name: 'phone_number', Value: input.phone }] : []),
        ...(input.metadata ? [{ Name: SIGNUP_ATTRIBUTE, Value: input.metadata }] : []),
      ];
      const answer = await call<{ UserConfirmed?: boolean; CodeDeliveryDetails?: unknown }>(
        'SignUp',
        {
          ClientId: clientId,
          Username: input.email,
          Password: input.password,
          UserAttributes: attributes,
        },
      );
      return {
        confirmed: answer.UserConfirmed === true,
        delivery: delivery(answer.CodeDeliveryDetails),
      };
    },

    async confirmSignUp(username: string, code: string): Promise<void> {
      await call(
        'ConfirmSignUp',
        { ClientId: clientId, Username: username, ConfirmationCode: code },
        'code',
      );
    },

    async resendSignUpCode(username: string): Promise<CodeDelivery> {
      const answer = await call<{ CodeDeliveryDetails?: unknown }>(
        'ResendConfirmationCode',
        { ClientId: clientId, Username: username },
        'code',
      );
      return delivery(answer.CodeDeliveryDetails);
    },

    /** Password recovery: Cognito sends a code to the verified phone or email. */
    async requestPasswordReset(username: string): Promise<CodeDelivery> {
      const answer = await call<{ CodeDeliveryDetails?: unknown }>(
        'ForgotPassword',
        { ClientId: clientId, Username: username },
        'code',
      );
      return delivery(answer.CodeDeliveryDetails);
    },

    async confirmPasswordReset(username: string, code: string, password: string): Promise<void> {
      await call(
        'ConfirmForgotPassword',
        { ClientId: clientId, Username: username, ConfirmationCode: code, Password: password },
        'code',
      );
    },

    async changePassword(accessToken: string, previous: string, proposed: string): Promise<void> {
      await call('ChangePassword', {
        AccessToken: accessToken,
        PreviousPassword: previous,
        ProposedPassword: proposed,
      });
    },

    /** TOTP enrollment, step 1: the secret for the authenticator app (show totpUri as a QR). */
    async startTotpEnrollment(accessToken: string): Promise<{ secret: string }> {
      const answer = await call<{ SecretCode?: string }>(
        'AssociateSoftwareToken',
        { AccessToken: accessToken },
        'mfa',
      );
      if (!answer.SecretCode) {
        throw new CognitoAuthError('unexpected_failure', 'NoSecret', 500, 'No TOTP secret');
      }
      return { secret: answer.SecretCode };
    },

    /**
     * TOTP enrollment, step 2: checks the first code, turns TOTP on and signs
     * the account out of every device (GlobalSignOut revokes all its refresh
     * tokens), so no session from before TOTP stays alive. Tokens only carry
     * aal2 after a sign-in with the code (the pre token trigger gives aal1 to
     * refreshed tokens), so the person signs in again. The caller drops the
     * local session after this resolves.
     */
    async verifyTotpEnrollment(accessToken: string, code: string, deviceName = 'Autenticador') {
      const answer = await call<{ Status?: string }>(
        'VerifySoftwareToken',
        { AccessToken: accessToken, UserCode: code, FriendlyDeviceName: deviceName },
        'mfa',
      );
      if (answer.Status !== 'SUCCESS') {
        throw new CognitoAuthError('mfa_verification_failed', 'VerifyFailed', 400, 'Wrong code');
      }
      await call(
        'SetUserMFAPreference',
        {
          AccessToken: accessToken,
          SoftwareTokenMfaSettings: { Enabled: true, PreferredMfa: true },
        },
        'mfa',
      );
      await call('GlobalSignOut', { AccessToken: accessToken });
    },

    /** Phone verification (D15-E4): Cognito texts a code to the new phone. */
    async sendPhoneCode(accessToken: string, phone: string): Promise<CodeDelivery> {
      const answer = await call<{ CodeDeliveryDetailsList?: unknown[] }>(
        'UpdateUserAttributes',
        { AccessToken: accessToken, UserAttributes: [{ Name: 'phone_number', Value: phone }] },
        'code',
      );
      // With keepOriginal the update waits for the code; a phone already
      // verified with the same number sends nothing: ask Cognito again.
      const first = answer.CodeDeliveryDetailsList?.[0];
      if (first) return delivery(first);
      const resent = await call<{ CodeDeliveryDetails?: unknown }>(
        'GetUserAttributeVerificationCode',
        { AccessToken: accessToken, AttributeName: 'phone_number' },
        'code',
      );
      return delivery(resent.CodeDeliveryDetails);
    },

    async verifyPhoneCode(accessToken: string, code: string): Promise<void> {
      await call(
        'VerifyUserAttribute',
        { AccessToken: accessToken, AttributeName: 'phone_number', Code: code },
        'code',
      );
    },

    /** The account's MFA methods and attributes (the second factor screen). */
    async getUser(accessToken: string): Promise<CognitoUserInfo> {
      const answer = await call<{
        UserMFASettingList?: unknown;
        UserAttributes?: { Name?: unknown; Value?: unknown }[];
      }>('GetUser', { AccessToken: accessToken });
      const attributes: Record<string, string> = {};
      for (const { Name, Value } of answer.UserAttributes ?? []) {
        if (typeof Name === 'string' && typeof Value === 'string') attributes[Name] = Value;
      }
      const mfa = Array.isArray(answer.UserMFASettingList)
        ? answer.UserMFASettingList.filter((m): m is string => typeof m === 'string')
        : [];
      return { mfa, attributes };
    },

    /** Rewrites the sign-up's choices (the pending company, once registered). */
    async updateSignupMetadata(accessToken: string, metadata: string): Promise<void> {
      await call('UpdateUserAttributes', {
        AccessToken: accessToken,
        UserAttributes: [{ Name: SIGNUP_ATTRIBUTE, Value: metadata }],
      });
    },

    /** Signs out every device of the account (Supabase's signOut() scope "global"). */
    async signOutEverywhere(accessToken: string): Promise<void> {
      // Retried once: if it still fails, the error reaches the caller, which
      // shows it and keeps asking the person to sign in again.
      try {
        await call('GlobalSignOut', { AccessToken: accessToken });
      } catch {
        await call('GlobalSignOut', { AccessToken: accessToken });
      }
    },

    /** Revokes this device's refresh token (Supabase's signOut() default scope). */
    async revoke(refreshToken: string): Promise<void> {
      await call('RevokeToken', { ClientId: clientId, Token: refreshToken });
    },
  };
}

export type CognitoClient = ReturnType<typeof createCognitoClient>;
