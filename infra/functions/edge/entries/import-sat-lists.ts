// Lambda entry of the Edge Function `import-sat-lists` (AWS9). The logic is the same
// handler.ts as on Supabase; ../runtime.ts adapts the Lambda event.
import { handleImport } from '../../../../supabase/functions/import-sat-lists/handler.ts';
import { edgeLambda } from '../lambda.ts';

export const handler = edgeLambda('import-sat-lists', handleImport);
