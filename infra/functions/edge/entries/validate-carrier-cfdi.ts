// Lambda entry of the Edge Function `validate-carrier-cfdi` (AWS9). The logic is the same
// handler.ts as on Supabase; ../runtime.ts adapts the Lambda event.
import {
  CORS_HEADERS,
  handleValidateCarrierCfdi,
} from '../../../../supabase/functions/validate-carrier-cfdi/handler.ts';
import { edgeLambda } from '../lambda.ts';

export const handler = edgeLambda('validate-carrier-cfdi', handleValidateCarrierCfdi, CORS_HEADERS);
