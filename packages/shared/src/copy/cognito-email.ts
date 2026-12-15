// Emails that Amazon Cognito sends (AWS19): the sign-up confirmation, a
// verification code for a new email address, password recovery and the
// invitation of an account created by an admin. Cognito fills two
// placeholders: the code (`{####}`) and, in the invitation, the username
// (`{username}`). With SES (EmailSendingAccount DEVELOPER), the Custom
// message trigger of the user pool (infra/src/lambda/auth/custom-message.ts)
// picks the email by the event that sends it. Cognito takes a trigger's email
// only with DEVELOPER, so with its own sender the user pool's templates go
// out: the generic `code` email for confirmation, a new email and recovery
// (one template for the three), and the invitation
// (infra/src/stacks/auth-stack.ts).
//
// Same wording and look as the Supabase templates (supabase/templates/), with
// the code only: Cognito's links point to its own pages, not to the web. The
// validity of each code is Cognito's (24 hours to confirm or verify, 1 hour to
// recover the password) and the temporary password of an invitation lasts the
// days of `tempPasswordValidity` in the user pool.
import { PLATFORM_NAME } from './brokered';

/** Placeholder Cognito replaces with the code (or the temporary password). */
export const COGNITO_CODE_PLACEHOLDER = '{####}';
/** Placeholder Cognito replaces with the username in the invitation. */
export const COGNITO_USERNAME_PLACEHOLDER = '{username}';

export type CognitoEmailKind = 'code' | 'confirmation' | 'verification' | 'recovery' | 'invitation';

export interface CognitoEmail {
  subject: string;
  /** HTML body. Cognito accepts up to 20,000 characters. */
  html: string;
}

/** Days the temporary password of an invitation lasts (tempPasswordValidity). */
export const COGNITO_INVITATION_DAYS = 3;

export const cognitoEmailCopy = {
  /**
   * The user pool's verification template, which Cognito's own sender uses
   * for confirmation, a new email and recovery alike, so it names none.
   */
  code: {
    subject: `Tu código de ${PLATFORM_NAME}`,
    title: `Tu código de ${PLATFORM_NAME}`,
    intro: `Escribe este código en ${PLATFORM_NAME} para continuar:`,
    expiry: 'Si no lo pediste, ignora este mensaje: tu cuenta sigue igual.',
  },
  confirmation: {
    subject: 'Confirma tu correo',
    title: 'Confirma tu correo',
    intro: `Gracias por registrarte en ${PLATFORM_NAME}. Para activar tu cuenta, escribe este código donde la creaste:`,
    expiry: 'El código vence en 24 horas. Si no creaste esta cuenta, ignora este mensaje.',
  },
  verification: {
    subject: 'Confirma tu nuevo correo',
    title: 'Confirma tu nuevo correo',
    intro: `Para usar este correo en tu cuenta de ${PLATFORM_NAME}, escribe este código donde lo cambiaste:`,
    expiry: 'El código vence en 24 horas. Si no pediste este cambio, ignora este mensaje.',
  },
  recovery: {
    subject: 'Recupera tu contraseña',
    title: 'Recupera tu contraseña',
    intro:
      'Recibimos una solicitud para cambiar la contraseña de tu cuenta. Escribe este código donde la pediste:',
    expiry:
      'El código vence en una hora. Si no pediste el cambio, ignora este mensaje: tu contraseña sigue igual.',
  },
  invitation: {
    subject: `Te invitaron a ${PLATFORM_NAME}`,
    title: `Te invitaron a ${PLATFORM_NAME}`,
    intro: 'Ya tienes una cuenta. Para entrar la primera vez usa estos datos:',
    usernameLabel: 'Usuario:',
    passwordLabel: 'Contraseña temporal:',
    expiry: `Al entrar te pediremos una contraseña nueva. La temporal vence en ${COGNITO_INVITATION_DAYS} días.`,
  },
  footer: 'No compartas este código con nadie. Nadie del equipo te lo va a pedir.',
  /** SMS of an invitation to an account with a phone only. Without links. */
  invitationSms: `Tu usuario de ${PLATFORM_NAME} es {username} y tu contraseña temporal es {####}. Vence en ${COGNITO_INVITATION_DAYS} días.`,
} as const;

const BODY_STYLE = 'font-family: Arial, sans-serif; color: #131f33';
const CODE_STYLE =
  "font-family: 'Courier New', monospace; font-size: 32px; font-weight: bold; letter-spacing: 6px; margin: 16px 0";

function page(title: string, content: string): string {
  return [
    '<!doctype html>',
    '<html lang="es-MX">',
    `<body style="${BODY_STYLE}">`,
    `<h2>${title}</h2>`,
    content,
    `<p>${cognitoEmailCopy.footer}</p>`,
    '</body>',
    '</html>',
  ].join('\n');
}

function codeEmail(kind: Exclude<CognitoEmailKind, 'invitation'>, code: string): CognitoEmail {
  const copy = cognitoEmailCopy[kind];
  return {
    subject: copy.subject,
    html: page(
      copy.title,
      [
        `<p>${copy.intro}</p>`,
        `<p style="${CODE_STYLE}">${code}</p>`,
        `<p>${copy.expiry}</p>`,
      ].join('\n'),
    ),
  };
}

/**
 * The email of one kind. `code` and `username` are Cognito's placeholders
 * (the defaults) or, in the trigger, the ones the event brings.
 */
export function cognitoEmail(
  kind: CognitoEmailKind,
  code: string = COGNITO_CODE_PLACEHOLDER,
  username: string = COGNITO_USERNAME_PLACEHOLDER,
): CognitoEmail {
  if (kind !== 'invitation') return codeEmail(kind, code);
  const copy = cognitoEmailCopy.invitation;
  return {
    subject: copy.subject,
    html: page(
      copy.title,
      [
        `<p>${copy.intro}</p>`,
        `<p>${copy.usernameLabel} <strong>${username}</strong></p>`,
        `<p>${copy.passwordLabel}</p>`,
        `<p style="${CODE_STYLE}">${code}</p>`,
        `<p>${copy.expiry}</p>`,
      ].join('\n'),
    ),
  };
}
