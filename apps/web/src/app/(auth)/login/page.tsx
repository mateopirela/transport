import { accessSecurityCopy, authCopy, authErrors, secondFactorCopy } from '@transport/shared';
import type { Metadata } from 'next';
import Link from 'next/link';

import { AuthCard } from '@/components/auth-card';
import { InvitationEntry, SignInForm } from '@/components/auth-forms';
import { Notice } from '@/components/ui/notice';
import { paths, safeNextPath, SECOND_FACTOR_ENROLLED_PARAM } from '@/lib/routing';
import { SESSION_END_PARAM, sessionEndFromParam } from '@/lib/session-limits';

const c = authCopy.signIn;

export const metadata: Metadata = { title: c.title };

export default async function SignInPage({ searchParams }: PageProps<'/login'>) {
  const params = await searchParams;
  const next = safeNextPath(typeof params.next === 'string' ? params.next : null) ?? undefined;
  // R5 (D46): why the last session ended (inactivity or its maximum length).
  const sessionEnd = sessionEndFromParam(params[SESSION_END_PARAM]);
  return (
    <AuthCard
      title={c.title}
      description={c.description}
      footer={
        <>
          <p>
            <Link
              href={paths.forgotPassword}
              className="font-semibold text-accent-text hover:underline"
            >
              {c.forgotPassword}
            </Link>
          </p>
          <InvitationEntry />
          <p>
            {c.noAccount}{' '}
            <Link href={paths.signUp} className="font-semibold text-accent-text hover:underline">
              {c.signUpLink}
            </Link>
          </p>
        </>
      }
    >
      {params.error === 'enlace' && <Notice tone="error">{authErrors.linkInvalid}</Notice>}
      {sessionEnd && <Notice tone="info">{accessSecurityCopy.session[sessionEnd]}</Notice>}
      {/* AWS12 (Cognito): after the email code, and after adding the authenticator app. */}
      {params.confirmado === '1' && <Notice tone="success">{authCopy.emailCode.confirmed}</Notice>}
      {params[SECOND_FACTOR_ENROLLED_PARAM] === '1' && (
        <Notice tone="success">{secondFactorCopy.cognito.enrolled}</Notice>
      )}
      <SignInForm next={next} />
    </AuthCard>
  );
}
