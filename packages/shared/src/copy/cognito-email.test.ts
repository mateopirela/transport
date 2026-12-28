import { describe, expect, it } from 'vitest';

import { PLATFORM_NAME } from './brokered';
import {
  COGNITO_CODE_PLACEHOLDER,
  COGNITO_USERNAME_PLACEHOLDER,
  cognitoEmail,
  type CognitoEmailKind,
} from './cognito-email';

const KINDS: CognitoEmailKind[] = [
  'code',
  'confirmation',
  'verification',
  'recovery',
  'invitation',
];

describe('cognito emails (AWS19)', () => {
  it('keeps Cognito code placeholder in every email', () => {
    for (const kind of KINDS) {
      const email = cognitoEmail(kind);
      expect(email.subject.trim()).not.toBe('');
      expect(email.html).toContain(COGNITO_CODE_PLACEHOLDER);
      // Cognito's limit for an email message.
      expect(email.html.length).toBeLessThan(20_000);
    }
  });

  it('puts the username in the invitation only', () => {
    expect(cognitoEmail('invitation').html).toContain(COGNITO_USERNAME_PLACEHOLDER);
    for (const kind of KINDS.filter((k) => k !== 'invitation')) {
      expect(cognitoEmail(kind).html).not.toContain(COGNITO_USERNAME_PLACEHOLDER);
    }
  });

  it('uses the parameters the trigger passes', () => {
    const email = cognitoEmail('invitation', '{####}', 'ana@example.com');
    expect(email.html).toContain('ana@example.com');
    expect(cognitoEmail('recovery', 'CODE-X').html).toContain('CODE-X');
  });

  it('tells each case apart and names the platform', () => {
    const subjects = new Set(KINDS.map((kind) => cognitoEmail(kind).subject));
    expect(subjects.size).toBe(KINDS.length);
    expect(cognitoEmail('invitation').subject).toContain(PLATFORM_NAME);
    expect(cognitoEmail('recovery').html).toContain('una hora');
  });

  it('keeps the generic code email free of any one case', () => {
    // Cognito's own sender uses it for confirmation, a new email and recovery.
    const { subject, html } = cognitoEmail('code');
    expect(subject).toContain(PLATFORM_NAME);
    expect(html).not.toMatch(/registr|contraseña|nuevo correo|vence/iu);
  });

  it('has no links: the codes are written in the web or the app', () => {
    for (const kind of KINDS) expect(cognitoEmail(kind).html).not.toMatch(/<a\s|https?:\/\//u);
  });
});
