// Lambda entry of the Edge Function `trip-route-path` (AWS9). The logic is the same
// handler.ts as on Supabase; ../runtime.ts adapts the Lambda event.
import {
  CORS_HEADERS,
  handleTripRoutePath,
} from '../../../../supabase/functions/trip-route-path/handler.ts';
import { edgeLambda } from '../lambda.ts';

export const handler = edgeLambda('trip-route-path', handleTripRoutePath, CORS_HEADERS);
