import { z } from 'zod';

import { CLIENT_PERMISSIONS } from '../client-permissions';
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
