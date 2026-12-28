import {
  authCopy,
  clientTeamCopy,
  formatDateTime,
  invitationTokenField,
  logisticsCopy,
  logisticsVerificationCopy,
} from '@transport/shared';
import type { Metadata } from 'next';
import Link from 'next/link';

import { SignOutButton } from '@/components/app-shell';
import { AuthCard } from '@/components/auth-card';
import {
  ClientEmployeeSignUpForm,
  CoordinatorSignUpForm,
  JoinClientTeamForm,
  JoinCompanyForm,
  JoinTeamForm,
  LinkCompanyForm,
  LogisticsEmployeeSignUpForm,
} from '@/components/auth-forms';
import { RedeemForm } from '@/components/invitation-forms';
import { buttonVariants } from '@/components/ui/button';
import { Notice } from '@/components/ui/notice';
import { invitationPath, paths } from '@/lib/routing';
import { getViewer } from '@/lib/session';
import { createClient } from '@/lib/supabase/server';

const c = authCopy.invitation;

export const metadata: Metadata = { title: c.title };

/**
 * /invitacion/[token] (G1b, G2): what an invitation link opens on the web.
 * The preview (invitation_preview, public by design: the token is the
 * credential) tells the kind. A Coordinador creates their account here and,
 * back from the confirmation email, joins the company; an operator link
 * creates the phone account through the Edge Function; an access reset
 * replaces the password. Unknown, used and expired links all look the same.
 */
export default async function InvitationPage({ params }: PageProps<'/invitacion/[token]'>) {
  const { token } = await params;
  const parsed = invitationTokenField.safeParse(token);
  const supabase = await createClient();
  const preview =
    supabase && parsed.success
      ? ((await supabase.rpc('invitation_preview', { p_token: parsed.data })).data?.[0] ?? null)
      : null;

  if (!preview || !parsed.success) {
    return (
      <AuthCard title={c.invalidTitle} description={c.invalidDescription}>
        <Notice tone="error">{c.errors.invalid}</Notice>
      </AuthCard>
    );
  }

  // The facts of the invitation, as rows of a group (label left, value right).
  const row = 'flex flex-wrap items-baseline justify-between gap-x-4 gap-y-0.5 px-4 py-3';
  const details = (
    <dl className="divide-y divide-separator border bg-cell text-subhead">
      {/* Empty for the internal unit, which no screen names (D19-E1). */}
      {preview.business_unit_names.length > 0 && (
        <div className={row}>
          <dt className="text-text-dim">
            {preview.kind === 'coordinator' ? c.coordinator.units : c.operator.unit}
          </dt>
          <dd className="text-text">{preview.business_unit_names.join(', ')}</dd>
        </div>
      )}
      {preview.inviter_name && (
        <div className={row}>
          <dt className="text-text-dim">{c.inviterLabel}</dt>
          <dd className="text-text">{preview.inviter_name}</dd>
        </div>
      )}
      <div className={row}>
        <dt className="text-text-dim">{c.expiresLabel}</dt>
        <dd className="text-text tabular-nums">{formatDateTime(preview.expires_at)}</dd>
      </div>
    </dl>
  );

  if (preview.kind === 'logistics_employee') {
    // L2 (L-D7): the employee of Logística creates their account here, joins
    // the team and then enrolls the second factor. Their link names no company.
    const e = logisticsCopy.employeeInvitation;
    const viewer = await getViewer();
    const canJoin = viewer?.role === 'logistics_employee';
    return (
      <AuthCard
        title={c.title}
        wide={!viewer}
        description={canJoin ? e.joinDescription : e.description(preview.inviter_name)}
        footer={viewer ? <SignOutButton variant="link" /> : undefined}
      >
        {details}
        {canJoin ? (
          <JoinTeamForm token={parsed.data} />
        ) : viewer ? (
          <Notice tone="info">{e.wrongAccount}</Notice>
        ) : (
          <LogisticsEmployeeSignUpForm token={parsed.data} name={preview.invitee_name} />
        )}
      </AuthCard>
    );
  }

  if (preview.kind === 'client_employee') {
    // N8: an employee of a client creates their account with an email and a
    // password and, back from the confirmation email, joins the company.
    const e = clientTeamCopy.landing;
    const viewer = await getViewer();
    const canJoin = viewer?.role === 'shipper' && !viewer.company && !viewer.client;
    return (
      <AuthCard
        title={c.title}
        description={
          canJoin
            ? e.joinDescription(preview.company_legal_name)
            : e.description(preview.company_legal_name)
        }
        footer={
          viewer ? (
            <SignOutButton variant="link" />
          ) : (
            <Link
              href={`${paths.signIn}?next=${encodeURIComponent(invitationPath(parsed.data))}`}
              className={buttonVariants({ variant: 'link' })}
            >
              {e.signIn}
            </Link>
          )
        }
      >
        {details}
        {canJoin ? (
          <JoinClientTeamForm token={parsed.data} />
        ) : viewer ? (
          <Notice tone="info">{e.wrongAccount}</Notice>
        ) : (
          <ClientEmployeeSignUpForm token={parsed.data} />
        )}
      </AuthCard>
    );
  }

  if (preview.kind === 'client_company' || preview.kind === 'carrier_company') {
    // L9: Logística invites a client or a carrier to register its company. The
    // link is the way in to the usual registration; once the company exists,
    // the same link ties it to the invitation.
    const e = logisticsVerificationCopy.invitations.landing;
    const viewer = await getViewer();
    const expectedRole = preview.kind === 'client_company' ? 'shipper' : 'manager';
    const canLink = viewer?.role === expectedRole && Boolean(viewer.company);
    return (
      <AuthCard
        title={c.title}
        description={
          canLink ? e.joinDescription : e.description(preview.inviter_name, preview.kind)
        }
        footer={viewer ? <SignOutButton variant="link" /> : undefined}
      >
        {details}
        {canLink ? (
          <LinkCompanyForm token={parsed.data} />
        ) : viewer ? (
          <Notice tone="info">{e.wrongAccount}</Notice>
        ) : (
          <div className="space-y-3">
            <Link href={paths.signUp} className={buttonVariants({ className: 'w-full' })}>
              {e.createAccount}
            </Link>
            <Link
              href={paths.signIn}
              className={buttonVariants({ variant: 'secondary', className: 'w-full' })}
            >
              {e.haveAccount}
            </Link>
            <p className="text-footnote text-text-dim">{e.afterSignUp}</p>
          </div>
        )}
      </AuthCard>
    );
  }

  if (preview.kind === 'coordinator') {
    const viewer = await getViewer();
    const canJoin = viewer?.role === 'coordinator' && !viewer.company;
    return (
      <AuthCard
        title={c.title}
        wide={!viewer}
        description={
          canJoin
            ? c.coordinator.joinDescription(preview.company_legal_name)
            : c.coordinator.description(preview.company_legal_name)
        }
        footer={viewer ? <SignOutButton variant="link" /> : undefined}
      >
        {details}
        {canJoin ? (
          <JoinCompanyForm token={parsed.data} />
        ) : viewer ? (
          <Notice tone="info">{c.coordinator.wrongAccount}</Notice>
        ) : (
          <CoordinatorSignUpForm token={parsed.data} name={preview.invitee_name} />
        )}
      </AuthCard>
    );
  }

  const kind = preview.kind;
  return (
    <AuthCard
      title={c.title}
      wide={kind === 'operator'}
      description={
        kind === 'operator'
          ? c.operator.description(preview.company_legal_name)
          : c.reset.description(preview.company_legal_name)
      }
    >
      {details}
      <RedeemForm token={parsed.data} kind={kind} />
    </AuthCard>
  );
}
