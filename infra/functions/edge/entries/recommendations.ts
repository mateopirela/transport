// Lambda entry of the Edge Function `recommendations` (AWS9). The logic is the same
// handler.ts as on Supabase; ../runtime.ts adapts the Lambda event.
import {
  CORS_HEADERS,
  handleRecommendations,
} from '../../../../supabase/functions/recommendations/handler.ts';
import { edgeLambda } from '../lambda.ts';

export const handler = edgeLambda('recommendations', handleRecommendations, CORS_HEADERS);
