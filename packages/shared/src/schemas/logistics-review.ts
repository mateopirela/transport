import { z } from 'zod';

import { REVIEW_REASON_MAX_LENGTH } from '../logistics-review';

export const reviewDecisionValues = ['approve', 'reject', 'request_correction'] as const;
export const inviteAccountKindValues = ['client', 'carrier'] as const;

export const REVIEW_REASON_MIN_LENGTH = 5;

const PHONE_PATTERN = /^\+?[0-9\s-]{10,15}$/;

const optionalTrimmed = z
  .string()
  .trim()
  .optional()
  .transform((value) => (value === undefined || value === '' ? undefined : value));

export const reviewDecisionSchema = z.enum(reviewDecisionValues);

export const reviewDocumentSchema = z
  .object({
    documentId: z.string().uuid('Documento no válido.'),
    decision: reviewDecisionSchema,
    reason: optionalTrimmed,
  })
  .superRefine((value, ctx) => {
    const reasonRequired = value.decision !== 'approve';

    if (reasonRequired && !value.reason) {
      ctx.addIssue({
        code: 'custom',
        path: ['reason'],
        message: 'El motivo es obligatorio.',
      });
      return;
    }

    if (value.reason && value.reason.length > REVIEW_REASON_MAX_LENGTH) {
      ctx.addIssue({
        code: 'custom',
        path: ['reason'],
        message: `El motivo no puede exceder ${REVIEW_REASON_MAX_LENGTH} caracteres.`,
      });
      return;
    }

    if (reasonRequired && value.reason && value.reason.length < REVIEW_REASON_MIN_LENGTH) {
      ctx.addIssue({
        code: 'custom',
        path: ['reason'],
        message: `El motivo debe tener al menos ${REVIEW_REASON_MIN_LENGTH} caracteres.`,
      });
    }
  });

export const inviteAccountSchema = z
  .object({
    kind: z.enum(inviteAccountKindValues),
    email: optionalTrimmed.transform((value) => value?.toLowerCase()),
    phone: optionalTrimmed,
  })
  .superRefine((value, ctx) => {
    if (!value.email && !value.phone) {
      ctx.addIssue({
        code: 'custom',
        path: ['email'],
        message: 'Ingresa un correo o un teléfono.',
      });
      return;
    }

    if (value.email && !z.string().email().safeParse(value.email).success) {
      ctx.addIssue({
        code: 'custom',
        path: ['email'],
        message: 'Correo no válido.',
      });
    }

    if (value.phone && !PHONE_PATTERN.test(value.phone)) {
      ctx.addIssue({
        code: 'custom',
        path: ['phone'],
        message: 'Teléfono no válido.',
      });
    }
  });

export type ReviewDecisionValue = z.infer<typeof reviewDecisionSchema>;
export type ReviewDocumentInput = z.infer<typeof reviewDocumentSchema>;
export type InviteAccountInput = z.infer<typeof inviteAccountSchema>;
