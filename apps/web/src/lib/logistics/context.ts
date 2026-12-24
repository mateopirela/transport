import 'server-only';

import type { LogisticsTab } from '@transport/shared';
import { notFound } from 'next/navigation';

import { createClient } from '../supabase/server';
import { requireLogisticsTab } from './access';

/**
 * Logística's client for one of its screens (access checked: the tabs the
 * account may open, L2; the data, by RLS and the RPCs).
 */
export async function logisticsContext(pathname: string, tabs: readonly LogisticsTab[]) {
  const { viewer, access } = await requireLogisticsTab(pathname, tabs);
  const supabase = await createClient();
  if (!supabase) notFound();
  // The effective permissions and the owner flag are resolved once in
  // `requireLogisticsTab` (from the database, `has_logistics_permission`), so
  // screens only reflect what RLS and the RPCs already enforce.
  const { permissions, isOwner } = access;
  return { supabase, viewer, access, permissions, isOwner };
}
