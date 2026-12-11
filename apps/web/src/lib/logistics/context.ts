import 'server-only';

import { notFound } from 'next/navigation';

import { requireAccess } from '../session';
import { createClient } from '../supabase/server';

/** Logística's client for one of its screens (access checked; the data, by RLS and the RPCs). */
export async function logisticsContext(pathname: string) {
  const viewer = await requireAccess(pathname);
  const supabase = await createClient();
  if (!supabase) notFound();
  return { supabase, viewer };
}
