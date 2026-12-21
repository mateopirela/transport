import { logisticsVerificationCopy, uuidField } from '@transport/shared';
import { NextResponse } from 'next/server';

import { fileStorage } from '@/lib/file-storage';
import { getViewer } from '@/lib/session';
import { createClient } from '@/lib/supabase/server';

/** Signed URLs live just long enough to open the file. */
const SIGNED_URL_SECONDS = 60;

const UNAVAILABLE = logisticsVerificationCopy.file.fileUnavailable;

/**
 * Document viewer of Logística (L9): redirects to a short-lived signed URL of
 * the file in the private `documents` bucket. The RPC checks that the caller
 * is the principal or an employee with `directory.verify` (second factor
 * included) and writes the consult to the audit log (L-D4); the bucket policy
 * lets the same callers read the object. Anyone else gets a 404.
 */
export async function GET(
  _request: Request,
  ctx: RouteContext<'/logistica/directorio/documentos/[id]/archivo'>,
) {
  const { id } = await ctx.params;
  const documentId = uuidField.safeParse(id);
  const viewer = await getViewer();
  const supabase = await createClient();
  if (
    !documentId.success ||
    !supabase ||
    (viewer?.role !== 'logistics' && viewer?.role !== 'logistics_employee') ||
    viewer.aal !== 'aal2'
  ) {
    return new NextResponse(UNAVAILABLE, { status: 404 });
  }
  const { data: path, error } = await supabase.rpc('logistics_document_file', {
    p_document_id: documentId.data,
  });
  if (error || !path) return new NextResponse(UNAVAILABLE, { status: 404 });

  const { data, error: signError } = await fileStorage(supabase)
    .from('documents')
    .createSignedUrl(path, SIGNED_URL_SECONDS);
  if (signError) return new NextResponse(UNAVAILABLE, { status: 404 });

  const response = NextResponse.redirect(data.signedUrl);
  response.headers.set('Cache-Control', 'no-store');
  response.headers.set('Referrer-Policy', 'no-referrer');
  return response;
}
