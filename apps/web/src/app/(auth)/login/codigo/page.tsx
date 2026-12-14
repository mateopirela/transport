import { authCopy, secondFactorCopy } from '@transport/shared';
import type { Metadata } from 'next';
import { cookies } from 'next/headers';
import Link from 'next/link';

import { AuthCard } from '@/components/auth-card';
import { TotpChallengeForm } from '@/components/second-factor-forms';
import { Notice } from '@/components/ui/notice';
import { COGNITO_COOKIES } from '@/lib/auth/cognito-cookies';
import { paths, safeNextPath } from '@/lib/routing';

const c = secondFactorCopy;

export const metadata: Metadata = { title: c.pageTitle };

/**
 * AWS12 (D46, Cognito): the admin or Logística typed the password and
 * Cognito asks for the authenticator code before it issues the session. The
 * challenge waits 3 minutes in an httpOnly cookie (lib/auth/cognito.ts).
 */
export default async function SignInCodePage({ searchParams }: PageProps<'/login/codigo'>) {
  const { next } = await searchParams;
  const nextPath = safeNextPath(typeof next === 'string' ? next : null);
  const challenge = (await cookies()).get(COGNITO_COOKIES.challenge)?.value;
  return (
    <AuthCard
      title={c.challenge.title}
      description={c.challenge.description}
      footer={
        <>
          <p>{c.cognito.lostDevice}</p>
          <Link href={paths.signIn} className="font-semibold text-accent-text hover:underline">
            {authCopy.checkEmail.back}
          </Link>
        </>
      }
    >
      {challenge ? (
        <TotpChallengeForm next={nextPath} />
      ) : (
        <Notice tone="info">{authCopy.signInCode.noChallenge}</Notice>
      )}
    </AuthCard>
  );
}
