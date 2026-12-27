import { z } from 'zod';

import { PRIORITIES } from './types';

/** A new change request submitted from /solicitudes or the floating button. */
export const createRequestSchema = z.object({
  description: z.string().trim().min(10).max(5000),
  priority: z.enum(PRIORITIES),
});
export type CreateRequestInput = z.infer<typeof createRequestSchema>;

/** The plan the planner agent returns; estimatedChanges is recomputed from files. */
export const planOutputSchema = z
  .object({
    files: z
      .array(
        z.object({
          path: z.string().min(1),
          action: z.enum(['create', 'modify', 'delete']),
          description: z.string().min(1),
        }),
      )
      .min(1),
    approach: z.string().min(1),
    complexity: z.enum(['trivial', 'low', 'medium', 'high']),
    risks: z.array(z.string()),
  })
  .transform((plan) => ({ ...plan, estimatedChanges: plan.files.length }));
