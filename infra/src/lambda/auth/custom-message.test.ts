import type { CustomMessageTriggerEvent } from 'aws-lambda';
import { describe, expect, it } from 'vitest';
import { cognitoEmailCopy } from '../../../../packages/shared/src/copy/cognito-email.ts';
import { emailKind, handler } from './custom-message.js';

function event(
  triggerSource: string,
  request: Partial<CustomMessageTriggerEvent['request']> = {},
): CustomMessageTriggerEvent {
  return {
    version: '1',
    triggerSource,
    region: 'us-east-1',
    userPoolId: 'us-east-1_pool',
    userName: 'user',
    callerContext: { awsSdkVersion: 'x', clientId: 'client' },
    request: {
      userAttributes: { email: 'ana@example.com' },
      codeParameter: '{####}',
      usernameParameter: null,
      ...request,
    },
    response: { smsMessage: null, emailMessage: null, emailSubject: null },
  } as CustomMessageTriggerEvent;
}

describe('emailKind', () => {
  it('maps each Cognito event to its email', () => {
    expect(emailKind('CustomMessage_SignUp')).toBe('confirmation');
    expect(emailKind('CustomMessage_ResendCode')).toBe('confirmation');
    expect(emailKind('CustomMessage_UpdateUserAttribute')).toBe('verification');
    expect(emailKind('CustomMessage_VerifyUserAttribute')).toBe('verification');
    expect(emailKind('CustomMessage_ForgotPassword')).toBe('recovery');
    expect(emailKind('CustomMessage_AdminCreateUser')).toBe('invitation');
  });

  it('knows nothing else, not even inherited keys', () => {
    expect(emailKind('CustomMessage_Authentication')).toBeNull();
    expect(emailKind('toString')).toBeNull();
    expect(emailKind('')).toBeNull();
  });
});

describe('handler', () => {
  it('writes the recovery email with the code placeholder', async () => {
    const result = await handler(event('CustomMessage_ForgotPassword'));
    expect(result.response.emailSubject).toBe(cognitoEmailCopy.recovery.subject);
    expect(result.response.emailMessage).toContain('{####}');
    expect(result.response.smsMessage).toBeNull();
  });

  it('writes the invitation with the username placeholder', async () => {
    const result = await handler(
      event('CustomMessage_AdminCreateUser', { usernameParameter: '{username}' }),
    );
    expect(result.response.emailSubject).toBe(cognitoEmailCopy.invitation.subject);
    expect(result.response.emailMessage).toContain('{username}');
    expect(result.response.emailMessage).toContain('{####}');
  });

  it('keeps Cognito message when a placeholder is missing', async () => {
    const invitation = await handler(event('CustomMessage_AdminCreateUser'));
    expect(invitation.response.emailMessage).toBeNull();
    const noCode = await handler(event('CustomMessage_SignUp', { codeParameter: '' }));
    expect(noCode.response.emailMessage).toBeNull();
  });

  it('leaves unknown events untouched', async () => {
    const result = await handler(event('CustomMessage_Authentication'));
    expect(result.response.emailSubject).toBeNull();
    expect(result.response.emailMessage).toBeNull();
  });
});
