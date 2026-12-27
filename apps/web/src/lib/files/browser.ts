import { createSignerStorage, readSignerResponse, type FileStorage } from '@transport/shared';

import { fileStorage, filesOnAws } from '../file-storage';
import { BROWSER_API, postToServer } from '../http/browser-api';
import { createBrowserSupabase } from '../supabase/browser';

/**
 * Uploads from a Client Component. With the files on AWS (AWS20) this site's
 * server signs and confirms the upload with the session of the httpOnly
 * cookie, and the browser only PUTs the file to the signed S3 URL. Otherwise
 * it is the browser's Supabase client, as before. Null when neither is
 * configured.
 */
export function browserFileStorage(): FileStorage | null {
  if (filesOnAws()) {
    return createSignerStorage(async (payload) =>
      readSignerResponse(await postToServer(BROWSER_API.files, JSON.stringify(payload))),
    );
  }
  const supabase = createBrowserSupabase();
  return supabase ? fileStorage(supabase) : null;
}
