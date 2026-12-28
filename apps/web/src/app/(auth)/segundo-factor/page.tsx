import { authErrors, secondFactorCopy } from '@transport/shared';
import type { Metadata } from 'next';

import { SignOutButton } from '@/components/app-shell';
import { AuthCard } from '@/components/auth-card';
import { TotpChallengeForm, TotpEnrollmentForm } from '@/components/second-factor-forms';
import { Notice } from '@/components/ui/notice';
import { WebPushSession } from '@/components/web-push/web-push-session';
import { paths, safeNextPath } from '@/lib/routing';
import { cognitoAccess, webAuthBackend } from '@/lib/auth/cognito';
import { requireAccess } from '@/lib/session';
import { createClient } from '@/lib/supabase/server';

const c = secondFactorCopy;

export const metadata: Metadata = { title: c.pageTitle };

/**
 * R5 (D46): an admin who signed in with the password (aal1) confirms the
 * session with an authenticator app before the panel. Without a verified
 * factor (the first sign-in, Mateo's in production) it enrolls one here, so
 * nobody is locked out; with one, it types the code.
 */
export default async function SecondFactorPage({ searchParams }: PageProps<'/segundo-factor'>) {
  const viewer = await requireAccess(paths.secondFactor);
  const { next } = await searchParams;
  const nextPath = safeNextPath(typeof next === 'string' ? next : null);

  if (webAuthBackend() === 'cognito') return <CognitoSecondFactor next={nextPath} />;

  const supabase = await createClient();
  const factors = supabase ? await supabase.auth.mfa.listFactors() : null;
  const enrolled = (factors?.data?.totp.length ?? 0) > 0;
  const failed = !factors || factors.error !== null;
  const screen = enrolled ? c.challenge : c.enroll;

  return (
    <AuthCard
      title={screen.title}
      description={screen.description}
      footer={
        <>
          {enrolled && <p>{c.challenge.lostDevice}</p>}
          <SignOutButton variant="link" />
        </>
      }
    >
      {/* M4: another account's notices stop here, before the code. */}
      <WebPushSession userId={viewer.userId} keep={false} vapidKey={null} />
      {failed ? (
        <Notice tone="error">{authErrors.generic}</Notice>
      ) : enrolled ? (
        <TotpChallengeForm next={nextPath} />
      ) : (
        <TotpEnrollmentForm next={nextPath} />
      )}
    </AuthCard>
  );
}

/**
 * AWS12 (Cognito): the code is typed while signing in (/login/codigo), so
 * an account here without aal2 either has no authenticator app yet (it adds
 * one) or has one and signed in some other way, e.g. a refreshed session,
 * which is always aal1 (infra/src/lambda/auth/pre-token-generation.ts): it
 * signs in again.
 */
async function CognitoSecondFactor({ next }: { next: string | null }) {
  const access = await cognitoAccess();
  const session = await access?.sessions.current().catch(() => null);
  const user =
    access && session ? await access.client.getUser(session.accessToken).catch(() => null) : null;
  const enrolled = user?.mfa.includes('SOFTWARE_TOKEN_MFA') ?? false;
  return (
    <AuthCard
      title={enrolled ? c.challenge.title : c.enroll.title}
      description={enrolled ? c.cognito.signInAgain : c.enroll.description}
      footer={
        <>
          <p>{c.cognito.lostDevice}</p>
          <SignOutButton variant="link" />
        </>
      }
    >
      {!user ? (
        <Notice tone="error">{authErrors.generic}</Notice>
      ) : enrolled ? (
        <SignOutButton variant="plain" className="w-full" />
      ) : (
        <TotpEnrollmentForm next={next} />
      )}
    </AuthCard>
  );
}
