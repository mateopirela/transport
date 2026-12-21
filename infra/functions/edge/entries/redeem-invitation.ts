// Lambda entry of the Edge Function `redeem-invitation` (AWS9). The logic is the same
// handler.ts as on Supabase; ../runtime.ts adapts the Lambda event.
// Invitation kinds (including `client_employee`, which links the redeemer to the
// inviting client company) are resolved inside handleRedeem, so this entry needs no
// kind-specific wiring: it must stay a thin adapter over the shared handler.
import {
  CORS_HEADERS,
  handleRedeem,
} from '../../../../supabase/functions/redeem-invitation/handler.ts';
import { edgeLambda } from '../lambda.ts';

export const handler = edgeLambda('redeem-invitation', handleRedeem, CORS_HEADERS);
