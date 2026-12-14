// Lambda entry of the Edge Function `redeem-invitation` (AWS9). The logic is the same
// handler.ts as on Supabase; ../runtime.ts adapts the Lambda event.
import {
  CORS_HEADERS,
  handleRedeem,
} from '../../../../supabase/functions/redeem-invitation/handler.ts';
import { edgeLambda } from '../lambda.ts';

export const handler = edgeLambda('redeem-invitation', handleRedeem, CORS_HEADERS);
