// Lambda entry of the Edge Function `shared-document-url` (AWS9). The logic is the same
// handler.ts as on Supabase; ../runtime.ts adapts the Lambda event.
import {
  CORS_HEADERS,
  handleSharedDocumentUrl,
} from '../../../../supabase/functions/shared-document-url/handler.ts';
import { edgeLambda } from '../lambda.ts';

export const handler = edgeLambda('shared-document-url', handleSharedDocumentUrl, CORS_HEADERS);
