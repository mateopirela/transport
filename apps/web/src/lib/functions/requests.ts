import { FREIGHT_INVOICE_FUNCTIONS, uuidField } from '@transport/shared';
import { z } from 'zod';

// The Edge Functions a Client Component may call with the user's session on
// AWS (AWS20), each with the only body its screen sends. Every function checks
// the token, the user's rights and its rate limit again.

const UUID = '[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}';
const invoicePath = (extension: 'xml' | 'pdf') =>
  z.string().regex(new RegExp(`^${UUID}/[a-z_]{1,40}/${UUID}\\.${extension}$`, 'u'));
// Sizes out of range are told by the function, with its message.
const size = z.int().nonnegative();

/** The two steps of a CFDI upload through S3 (uploadCfdiDirect, AWS14). */
const cfdiStep = z.discriminatedUnion('step', [
  z.strictObject({
    step: z.literal('sign'),
    tripId: uuidField,
    xmlSize: size,
    pdfSize: size.optional(),
  }),
  z.strictObject({
    step: z.literal('submit'),
    tripId: uuidField,
    xmlPath: invoicePath('xml'),
    pdfPath: invoicePath('pdf').optional(),
  }),
]);

const functionRequest = z.discriminatedUnion('name', [
  z.strictObject({
    name: z.literal('trip-route-path'),
    // A trip's road, or the one of a load without a trip (X13).
    body: z.union([z.strictObject({ tripId: uuidField }), z.strictObject({ loadId: uuidField })]),
  }),
  z.strictObject({
    name: z.enum([
      FREIGHT_INVOICE_FUNCTIONS.carrier_to_fulmis,
      FREIGHT_INVOICE_FUNCTIONS.fulmis_to_client,
    ]),
    body: cfdiStep,
  }),
]);

export type FunctionRequest = z.infer<typeof functionRequest>;

/** The call, or null when it is not one of the list. */
export function parseFunctionRequest(input: unknown): FunctionRequest | null {
  const parsed = functionRequest.safeParse(input);
  return parsed.success ? parsed.data : null;
}
