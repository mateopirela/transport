import type { NextRequest } from 'next/server';

import { requireClientPermission } from '@/lib/client/access';
import { invoiceDownload } from '@/lib/freight/invoice-download';

/**
 * The client downloads Fulmis' CFDI of its trips (I5). The member must hold `view_payments`
 * (employees without it are redirected, like the wallet page). RLS decides which invoice; see invoiceDownload.
 */
export async function GET(request: NextRequest) {
  await requireClientPermission('view_payments');
  return invoiceDownload(request);
}
