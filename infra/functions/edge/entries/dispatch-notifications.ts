// Lambda entry of the Edge Function `dispatch-notifications` (AWS9). The logic is the same
// handler.ts as on Supabase; ../runtime.ts adapts the Lambda event.
import { handleDispatch } from '../../../../supabase/functions/dispatch-notifications/handler.ts';
import { edgeLambda } from '../lambda.ts';

export const handler = edgeLambda('dispatch-notifications', handleDispatch);
