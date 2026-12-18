import { describe, expect, it, vi } from 'vitest';
import { createInvitedAccounts, invitedAccountsFromEnv } from './cognito-accounts.ts';

const POOL = 'us-east-1_Abc123';
const EMAIL = '528110000013@tel.transport.invalid';
const USER_ID = 'a2000000-0000-4000-8000-000000000001';
const SUB = 'b2000000-0000-4000-8000-000000000001';

interface Sent {
  operation: string;
  input: Record<string, unknown>;
}

function fake(answer: unknown) {
  const sent: Sent[] = [];
  const send = vi.fn((command: { constructor: { name: string }; input: unknown }) => {
    sent.push({
      operation: command.constructor.name.replace(/Command$/u, ''),
      input: command.input as Record<string, unknown>,
    });
    return answer instanceof Error ? Promise.reject(answer) : Promise.resolve(answer);
  });
  return { accounts: createInvitedAccounts({ send } as never, POOL), sent };
}

function failure(name: string, message = name): Error {
  return Object.assign(new Error(message), { name });
}

describe('createInvitedAccounts', () => {
  it('creates a closed account, silently, with the platform id, asking the trigger to look in Supabase', async () => {
    const { accounts, sent } = fake({ User: { Username: SUB } });
    const username = await accounts.create({
      email: EMAIL,
      userId: USER_ID,
      fullName: 'Iván',
      checkSupabase: true,
    });
    expect(username).toBe(SUB);
    expect(sent).toEqual([
      {
        operation: 'AdminCreateUser',
        input: {
          UserPoolId: POOL,
          Username: EMAIL,
          MessageAction: 'SUPPRESS',
          UserAttributes: [
            { Name: 'email', Value: EMAIL },
            { Name: 'email_verified', Value: 'true' },
            { Name: 'custom:app_user_id', Value: USER_ID },
            { Name: 'name', Value: 'Iván' },
          ],
          ClientMetadata: { transport_flow: 'operator_invitation' },
        },
      },
    ]);
  });

  it('does not ask for that check when an operator moves from Supabase', async () => {
    const { accounts, sent } = fake({ User: { Username: SUB } });
    await accounts.create({ email: EMAIL, userId: USER_ID, checkSupabase: false });
    expect(sent[0]?.input).not.toHaveProperty('ClientMetadata');
  });

  it.each([
    [failure('UsernameExistsException'), 'exists'],
    [
      failure('UserLambdaValidationException', 'PreSignUp failed with error ACCOUNT_IN_SUPABASE.'),
      'in_supabase',
    ],
    [
      failure('UserLambdaValidationException', 'PreSignUp failed with error SIGN_UP_UNAVAILABLE.'),
      'unavailable',
    ],
    [failure('TooManyRequestsException'), 'unavailable'],
    [failure('TimeoutError'), 'unavailable'],
    [failure('InvalidPasswordException'), 'password_rejected'],
  ])('tells %s apart (%s), without its message', async (error, reason) => {
    error.message += ` for ${EMAIL}`;
    const { accounts } = fake(error);
    const thrown = await accounts
      .create({ email: EMAIL, userId: USER_ID, checkSupabase: true })
      .then(
        () => null,
        (e: unknown) => e as Error,
      );
    expect(thrown).toMatchObject({ name: 'AccountError', reason });
    expect(thrown?.message).not.toContain(EMAIL);
    expect(thrown?.cause).toBeUndefined();
  });

  it('finds an account with the id of its tokens, or null', async () => {
    const createdAt = new Date('2026-12-15T00:00:00Z');
    const attributes = [{ Name: 'sub', Value: SUB }];
    const own = { Username: SUB, UserCreateDate: createdAt, UserAttributes: attributes };
    expect(await fake(own).accounts.find(EMAIL)).toEqual({
      username: SUB,
      userId: SUB,
      createdAt: createdAt.getTime(),
    });
    const migrated = {
      ...own,
      UserAttributes: [...attributes, { Name: 'custom:app_user_id', Value: USER_ID.toUpperCase() }],
    };
    expect((await fake(migrated).accounts.find(EMAIL))?.userId).toBe(USER_ID);
    expect(await fake(failure('UserNotFoundException')).accounts.find(EMAIL)).toBeNull();
    await expect(fake({ Username: SUB }).accounts.find(EMAIL)).rejects.toMatchObject({
      reason: 'unavailable',
    });
  });

  it('finds an account whose sign-in changed to another phone (X7)', async () => {
    const user = {
      Username: SUB,
      Attributes: [{ Name: 'custom:app_user_id', Value: USER_ID }],
    };
    const { accounts, sent } = fake({ Users: [user] });
    expect(await accounts.findMoved(USER_ID)).toBe(SUB);
    expect(sent).toEqual([
      {
        operation: 'ListUsers',
        input: { UserPoolId: POOL, Filter: `preferred_username = "${USER_ID}"` },
      },
    ]);
    expect(await fake({ Users: [] }).accounts.findMoved(USER_ID)).toBeNull();
  });

  it('sets a permanent password, ends sessions and deletes by the username of Cognito', async () => {
    const { accounts, sent } = fake({});
    await accounts.setPassword(SUB, 'camion2026');
    await accounts.signOutEverywhere(SUB);
    await accounts.remove(SUB);
    expect(sent).toEqual([
      {
        operation: 'AdminSetUserPassword',
        input: { UserPoolId: POOL, Username: SUB, Password: 'camion2026', Permanent: true },
      },
      { operation: 'AdminUserGlobalSignOut', input: { UserPoolId: POOL, Username: SUB } },
      { operation: 'AdminDeleteUser', input: { UserPoolId: POOL, Username: SUB } },
    ]);
  });

  it('disables an account by the username of Cognito so it cannot sign in again', async () => {
    const { accounts, sent } = fake({});
    await accounts.disable(SUB);
    expect(sent).toEqual([
      { operation: 'AdminDisableUser', input: { UserPoolId: POOL, Username: SUB } },
    ]);
  });

  it('takes a disable of an account that is already gone as done, and hides other failures', async () => {
    await expect(
      fake(failure('UserNotFoundException')).accounts.disable(SUB),
    ).resolves.toBeUndefined();
    const thrown = await fake(failure('NotAuthorizedException', `denied for ${EMAIL}`))
      .accounts.disable(SUB)
      .then(
        () => null,
        (e: unknown) => e as Error,
      );
    expect(thrown).toMatchObject({ name: 'AccountError' });
    expect(thrown?.message).not.toContain(EMAIL);
    expect(thrown?.cause).toBeUndefined();
  });

  it('does not let a failed sign-out pass as done', async () => {
    await expect(
      fake(failure('InternalErrorException')).accounts.signOutEverywhere(SUB),
    ).rejects.toMatchObject({ name: 'AccountError', reason: 'unavailable' });
  });

  it('takes an account that is already gone as deleted', async () => {
    await expect(
      fake(failure('UserNotFoundException')).accounts.remove(SUB),
    ).resolves.toBeUndefined();
    await expect(
      fake(failure('InternalErrorException')).accounts.remove(SUB),
    ).rejects.toMatchObject({ reason: 'unavailable' });
  });
});

describe('invitedAccountsFromEnv', () => {
  it('needs the user pool CDK sets', () => {
    expect(invitedAccountsFromEnv({ COGNITO_USER_POOL_ID: POOL }, 'us-east-1')).not.toBeNull();
    expect(invitedAccountsFromEnv({}, 'us-east-1')).toBeNull();
    expect(invitedAccountsFromEnv({ COGNITO_USER_POOL_ID: 'x' }, 'us-east-1')).toBeNull();
  });
});
