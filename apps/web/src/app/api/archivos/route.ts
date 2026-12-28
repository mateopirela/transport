import { createSignerCall } from '@transport/shared';

import { storageSignerUrl } from '@/lib/file-storage';
import { parseFileRequest } from '@/lib/files/requests';
import { isSameOriginJson, privateJson, readSmallJson } from '@/lib/http/browser-api';
import { createClient } from '@/lib/supabase/server';

/**
 * Signs and confirms the browser's uploads to S3 (AWS20). The storage signer
 * gets the session token of the httpOnly cookie from here, and Postgres
 * decides with it (RLS) whether the user may upload; the browser gets the
 * presigned PUT of that one file and nothing else. Closed while the files are
 * in Supabase Storage.
 */
export async function POST(request: Request): Promise<Response> {
  const signerUrl = storageSignerUrl();
  if (!signerUrl) return privateJson({ error: 'not_found' }, 404);
  if (!isSameOriginJson(request.headers)) return privateJson({ error: 'forbidden' }, 403);
  const input = parseFileRequest(await readSmallJson(request));
  if (!input) return privateJson({ error: 'invalid_request' }, 400);
  const supabase = await createClient();
  if (!supabase) return privateJson({ error: 'not_configured' }, 503);

  try {
    const { status, body } = await createSignerCall({ client: supabase, signerUrl })(input);
    if (status !== 200) {
      return privateJson(
        { error: typeof body.error === 'string' ? body.error : 'unavailable' },
        status,
      );
    }
    return privateJson(
      input.action === 'upload' ? { url: body.url, headers: body.headers } : { ok: true },
    );
  } catch {
    return privateJson({ error: 'unavailable' }, 502);
  }
}
