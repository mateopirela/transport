import { z } from 'zod';

import { validationMessages as m } from '../copy/validation';
import {
  COMPANY_INVITATION_KINDS,
  COMPANY_REVIEW_DECISIONS,
  DOCUMENT_REVIEW_DECISIONS,
} from '../logistics-verification';
import { enumField, formError, onlyWhenValid, optionalText, uuidField } from './common';

// Forms of the verification and the invitations of the Directorio (L9). The
// RPCs repeat every check.

/** Calendar date (YYYY-MM-DD) that exists. */
const calendarDate = z.iso.date({ error: m.date });

/** Logística's decision on a document (input of `logistics_review_document`). */
export const logisticsDocumentReviewSchema = z
  .object(
    {
      documentId: uuidField,
      companyId: uuidField,
      decision: enumField(DOCUMENT_REVIEW_DECISIONS),
      notes: optionalText(2000),
      expiresOn: calendarDate.optional(),
    },
    formError,
  )
  .refine((v) => v.decision === 'approve' || v.notes !== undefined, {
    error: m.reasonRequired,
    path: ['notes'],
    ...onlyWhenValid,
  });
export type LogisticsDocumentReviewInput = z.output<typeof logisticsDocumentReviewSchema>;

/** Logística's decision on a company (input of `logistics_review_company`). */
export const logisticsCompanyReviewSchema = z
  .object(
    {
      companyId: uuidField,
      decision: enumField(COMPANY_REVIEW_DECISIONS),
      notes: optionalText(2000),
    },
    formError,
  )
  .refine((v) => v.decision === 'approve' || v.notes !== undefined, {
    error: m.reasonRequired,
    path: ['notes'],
    ...onlyWhenValid,
  });
export type LogisticsCompanyReviewInput = z.output<typeof logisticsCompanyReviewSchema>;

/** Invite a client or a carrier: the kind, a name to show on the link and how long it lives (1 to 720 hours). */
export const companyInviteSchema = z.object(
  {
    kind: enumField(COMPANY_INVITATION_KINDS),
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
export type CompanyInviteInput = z.output<typeof companyInviteSchema>;
