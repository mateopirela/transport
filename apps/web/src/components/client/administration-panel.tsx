import { clientAdminTransferCopy } from '@transport/shared';

import {
  InviteSuccessorForm,
  RecoverAdministrationForm,
} from '@/components/client/admin-transfer-forms';
import { Panel } from '@/components/ui/panel';
import type { Supabase } from '@/lib/viewer';

const c = clientAdminTransferCopy.recovery;

/**
 * Who administers a client company and how the platform changes it (N9), for
 * the principal of Logística and the admin. client_administration refuses
 * anybody else in Postgres.
 */
export async function ClientAdministrationPanel({
  supabase,
  company,
}: {
  supabase: Supabase;
  company: { id: string; legalName: string };
}) {
  const { data, error } = await supabase.rpc('client_administration', {
    p_company_id: company.id,
  });
  // An archived company has nothing to recover.
  if (error?.code === 'P0002') return null;
  if (error) throw new Error(`client_administration failed: ${error.message}`);
  const label = (row: { full_name: string | null; email: string | null }) =>
    [row.full_name ?? c.unnamed, row.email].filter(Boolean).join(' · ');
  const principal = data.find((row) => row.is_principal);
  const candidates = data
    .filter((row) => !row.is_principal && row.active && row.email_confirmed)
    .map((row) => ({ userId: row.user_id, label: label(row) }));

  return (
    <Panel title={c.title}>
      <div className="max-w-2xl space-y-6 p-5">
        <div className="space-y-2">
          <p className="text-subhead text-text">
            {principal ? (
              <>
                <span className="text-text-dim">{c.current}: </span>
                {label(principal)}
              </>
            ) : (
              c.none
            )}
          </p>
          <p className="text-subhead text-text-dim">{c.description}</p>
        </div>
        {candidates.length > 0 ? (
          <RecoverAdministrationForm
            // Another administrator is another form: nothing typed carries over.
            key={principal?.user_id ?? 'none'}
            companyId={company.id}
            principal={
              principal
                ? { userId: principal.user_id, name: principal.full_name ?? c.unnamed }
                : null
            }
            candidates={candidates}
          />
        ) : (
          <p className="text-subhead text-text">{c.noCandidates}</p>
        )}
        <div className="space-y-4 border-t pt-5">
          <h3 className="text-headline font-bold text-text">{c.invite.title}</h3>
          <p className="text-subhead text-text-dim">{c.invite.description}</p>
          <InviteSuccessorForm companyId={company.id} companyName={company.legalName} />
        </div>
      </div>
    </Panel>
  );
}
