import type { CustomMessageTriggerEvent } from 'aws-lambda';
import {
  cognitoEmail,
  type CognitoEmailKind,
} from '../../../../packages/shared/src/copy/cognito-email.ts';

/**
 * Custom message trigger (AWS19): the email of each Cognito event in Spanish,
 * with the texts of packages/shared/src/copy/cognito-email.ts. The user pool
 * has it only when it sends through SES (EmailSendingAccount DEVELOPER):
 * Cognito takes emailSubject and emailMessage from a trigger only then.
 *
 * Cognito uses one verification template for the sign-up confirmation, a new
 * email address and the password recovery, so without this trigger the three
 * would say the same. The trigger only changes the email subject and body;
 * the SMS keep the user pool's template (the wording of the Supabase SMS
 * hook). Events it does not know (email MFA, which the pool does not use)
 * keep Cognito's message.
 *
 * It reads nothing and calls nothing: no permissions beyond its logs.
 */

const KIND_BY_TRIGGER: Readonly<Record<string, CognitoEmailKind>> = {
  CustomMessage_SignUp: 'confirmation',
  CustomMessage_ResendCode: 'confirmation',
  CustomMessage_UpdateUserAttribute: 'verification',
  CustomMessage_VerifyUserAttribute: 'verification',
  CustomMessage_ForgotPassword: 'recovery',
  CustomMessage_AdminCreateUser: 'invitation',
};

export function emailKind(triggerSource: string): CognitoEmailKind | null {
  return Object.hasOwn(KIND_BY_TRIGGER, triggerSource)
    ? (KIND_BY_TRIGGER[triggerSource] ?? null)
    : null;
}

export const handler = async (
  event: CustomMessageTriggerEvent,
): Promise<CustomMessageTriggerEvent> => {
  const kind = emailKind(event.triggerSource);
  // The placeholders Cognito replaces after the trigger: never the code itself.
  const { codeParameter, usernameParameter } = event.request;
  if (!kind || !codeParameter) return event;
  // The invitation must carry the username placeholder too, or Cognito
  // rejects the message; without it, Cognito's template is kept.
  if (kind === 'invitation' && !usernameParameter) return event;
  const email = cognitoEmail(kind, codeParameter, usernameParameter ?? undefined);
  event.response.emailSubject = email.subject;
  event.response.emailMessage = email.html;
  return event;
};
