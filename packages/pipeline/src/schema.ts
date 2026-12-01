import { z } from 'zod';

import { PRIORITIES } from './types';

/** A new change request submitted from /solicitudes or the floating button. */
export const createRequestSchema = z.object({
  description: z.string().trim().min(10).max(5000),
  priority: z.enum(PRIORITIES),
});
export type CreateRequestInput = z.infer<typeof createRequestSchema>;
