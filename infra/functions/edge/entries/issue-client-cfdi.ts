// Lambda entry of the Edge Function `issue-client-cfdi` (AWS9). The logic is the same
// handler.ts as on Supabase; ../runtime.ts adapts the Lambda event.
import {
  CORS_HEADERS,
  handleIssueClientCfdi,
} from '../../../../supabase/functions/issue-client-cfdi/handler.ts';
import { edgeLambda } from '../lambda.ts';

export const handler = edgeLambda('issue-client-cfdi', handleIssueClientCfdi, CORS_HEADERS);
