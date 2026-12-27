import { logisticsOwnerCopy, parseActivityCategory, uuidField } from '@transport/shared';
import type { Metadata } from 'next';
import { notFound } from 'next/navigation';

import { ActivityList } from '@/components/logistics/activity-list';
import { loadEmployeeActivity } from '@/lib/logistics/activity';
import { logisticsContext } from '@/lib/logistics/context';
import { logisticsEmployeeActivityPath } from '@/lib/routing';

const c = logisticsOwnerCopy.activity;

export const metadata: Metadata = { title: c.title(c.unnamed) };

/**
 * The history of an employee of Logística (L3): what they did with prices,
 * offers, documents, cancellations and assignments. Read from the audit log
 * by an RPC that only the principal passes; the team tab (L2) links here.
 */
export default async function LogisticsEmployeeActivityPage({
  params,
  searchParams,
}: PageProps<'/logistica/equipo/[id]/actividad'>) {
  const { id } = await params;
  if (!uuidField.safeParse(id).success) notFound();
  const query = await searchParams;
  const category = parseActivityCategory(query.tipo);
  const before = typeof query.antes === 'string' ? query.antes : undefined;
  const { supabase } = await logisticsContext(logisticsEmployeeActivityPath(id), ['team']);
  const result = await loadEmployeeActivity(supabase, id, { category, before });
  if (result.kind === 'forbidden' || result.kind === 'not_found') notFound();
  return <ActivityList employeeId={id} category={category} result={result} />;
}
