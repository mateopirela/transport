import { z } from 'zod';

import { validationMessages as m } from '../copy/validation';
import { LOGISTICS_PERMISSIONS } from '../logistics-permissions';
import { MAX_AMOUNT_CENTS } from '../money';
import { enumList, formError, optionalText, uuidField } from './common';

// Forms of the team of Logística (L1). The RPCs repeat every check.

/** Invite an employee: a name to show on the link, and how long it lives (1 to 720 hours). */
export const logisticsEmployeeInviteSchema = z.object(
  {
    inviteeName: optionalText(200),
    validForHours: z.coerce
      .number({ error: m.wholeNumber })
      .int({ error: m.wholeNumber })
      .min(1, { error: m.positiveNumber })
      .max(720, { error: m.numberTooHigh(720) })
      .default(168),
  },
  formError,
);
export type LogisticsEmployeeInviteInput = z.infer<typeof logisticsEmployeeInviteSchema>;

/** The full set of permissions an employee should have (set_logistics_employee_permissions). */
export const logisticsEmployeePermissionsSchema = z.object(
  {
    userId: uuidField,
    permissions: enumList(LOGISTICS_PERMISSIONS).default([]),
  },
  formError,
);
export type LogisticsEmployeePermissionsInput = z.infer<typeof logisticsEmployeePermissionsSchema>;

const limitCentsField = z.coerce
  .number({ error: m.amount })
  .int({ error: m.wholeNumber })
  .min(0, { error: m.amount })
  .max(MAX_AMOUNT_CENTS, { error: m.amountTooHigh });

/** How far an employee may move the carrier rate, and their own minimum margin (null: the global one). */
export const logisticsEmployeeLimitsSchema = z.object(
  {
    userId: uuidField,
    rateChangeLimitCents: limitCentsField,
    minMarginCents: z.preprocess(
      (value) => (value === '' || value === undefined ? null : value),
      limitCentsField.nullable(),
    ),
  },
  formError,
);
export type LogisticsEmployeeLimitsInput = z.infer<typeof logisticsEmployeeLimitsSchema>;
