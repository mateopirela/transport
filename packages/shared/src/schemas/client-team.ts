import { z } from 'zod';

import { CLIENT_PERMISSIONS } from '../client-permissions';
import { clientAdminTransferCopy } from '../copy/client-admin-transfer';
import { checkPasswordsMatch, newPasswordField, passwordConfirmationField } from './password';
import {
  emailField,
  enumList,
  formError,
  onlyWhenValid,
  requiredText,
  termsAcceptedField,
  uuidField,
} from './common';

// Forms of the team of a client company (N8). The RPCs repeat every check.

/** Invite an employee: their name and the permissions they will have on joining. */
export const clientEmployeeInviteSchema = z.object(
  {
    inviteeName: requiredText(200),
    permissions: enumList(CLIENT_PERMISSIONS).default([]),
  },
  formError,
);
export type ClientEmployeeInviteInput = z.infer<typeof clientEmployeeInviteSchema>;

/** The full set of permissions an employee should have (set_client_employee_permissions). */
export const clientEmployeePermissionsSchema = z.object(
  {
    userId: uuidField,
    permissions: enumList(CLIENT_PERMISSIONS).default([]),
  },
  formError,
);
export type ClientEmployeePermissionsInput = z.infer<typeof clientEmployeePermissionsSchema>;

/** The employee's account from the link: an email and a password (JP, df1ca502). */
export const clientEmployeeSignUpSchema = z
  .object(
    {
      email: emailField,
      password: newPasswordField,
      passwordConfirmation: passwordConfirmationField,
      acceptTerms: termsAcceptedField,
    },
    formError,
  )
  .superRefine(checkPasswordsMatch, onlyWhenValid);
export type ClientEmployeeSignUpValues = z.output<typeof clientEmployeeSignUpSchema>;

const transferErrors = clientAdminTransferCopy.errors;

/** The main administrator transfers the administration (N9): to whom, and their password again. */
export const clientAdminTransferSchema = z.object(
  {
    userId: uuidField,
    password: z
      .string({ error: transferErrors.passwordRequired })
      .min(1, { error: transferErrors.passwordRequired }),
  },
  formError,
);

const checkedField = z.literal('on', { error: transferErrors.unverified });

/** Logística or the admin changes the main administrator of a client (N9). */
export const clientAdminRecoverySchema = z.object(
  {
    companyId: uuidField,
    userId: z.uuid({ error: transferErrors.self }),
    /** The administrator the screen showed; missing when there was none. */
    expectedPrincipal: uuidField.optional(),
    identity: checkedField,
    representation: checkedField,
    reason: z
      .string({ error: transferErrors.reason })
      .trim()
      .min(10, { error: transferErrors.reason })
      .max(1000, { error: transferErrors.reason }),
  },
  formError,
);

/** The link for a new person in charge who has no account yet (N9). */
export const clientRecoveryInviteSchema = z.object(
  { companyId: uuidField, inviteeName: requiredText(200) },
  formError,
);
