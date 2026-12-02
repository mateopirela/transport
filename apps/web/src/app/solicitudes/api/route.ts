import { createRequestSchema } from '@transport/pipeline';
import { pipelineCopy } from '@transport/shared';
import { NextResponse, type NextRequest } from 'next/server';

import { startPipeline } from '@/lib/pipeline/orchestrator';
import { listClientRequests } from '@/lib/pipeline/queries';
import { getViewer } from '@/lib/session';
import { createClient } from '@/lib/supabase/server';

const c = pipelineCopy.api;

/** POST: the signed-in account submits a change request. */
export async function POST(request: NextRequest) {
  const viewer = await getViewer();
  if (!viewer) return NextResponse.json({ error: c.unauthenticated }, { status: 401 });

  const supabase = await createClient();
  if (!supabase) return NextResponse.json({ error: c.unavailable }, { status: 503 });

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: c.invalidBody }, { status: 400 });
  }

  const parsed = createRequestSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json({ error: pipelineCopy.newRequest.descriptionHint }, { status: 422 });
  }

  const { data: row, error } = await supabase
    .from('pipeline_requests')
    .insert({
      submitted_by: viewer.userId,
      description: parsed.data.description,
      priority: parsed.data.priority,
    })
    .select('*')
    .single();

  if (error) {
    // PT429: the account's hourly limit of change requests (create_pipeline_request).
    if (error.code === 'PT429') {
      return NextResponse.json({ error: c.rateLimited }, { status: 429 });
    }
    return NextResponse.json({ error: c.createFailed }, { status: 500 });
  }

  // The request is saved either way; if the orchestrator cannot be started now
  // it stays pending and the recovery job starts it later.
  try {
    await startPipeline(row.id);
  } catch (startError) {
    console.error('[solicitudes] Could not start the pipeline:', startError);
  }
  return NextResponse.json(row, { status: 201 });
}

/** GET: the signed-in client's pipeline requests, paginated. */
export async function GET(request: NextRequest) {
  const viewer = await getViewer();
  if (!viewer) return NextResponse.json({ error: c.unauthenticated }, { status: 401 });

  const supabase = await createClient();
  if (!supabase) return NextResponse.json({ error: c.unavailable }, { status: 503 });

  const params = new URL(request.url).searchParams;
  const page = Math.max(1, Math.trunc(Number(params.get('page') ?? '1')) || 1);
  const perPage = Math.min(
    50,
    Math.max(1, Math.trunc(Number(params.get('per_page') ?? '20')) || 20),
  );

  const { rows, total, error } = await listClientRequests(supabase, viewer.userId, {
    page,
    perPage,
  });
  if (error) return NextResponse.json({ error: c.listFailed }, { status: 500 });
  return NextResponse.json({ rows, total, page, perPage });
}
