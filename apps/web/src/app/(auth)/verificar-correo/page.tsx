import { authCopy } from '@transport/shared';
import type { Metadata } from 'next';
import { cookies } from 'next/headers';
import Link from 'next/link';

import { AuthCard } from '@/components/auth-card';
import { SignUpCodeForm } from '@/components/auth-forms';
import { cognitoAccountFlows } from '@/lib/auth/cognito';
import { COGNITO_COOKIES, decodePending } from '@/lib/auth/cognito-cookies';
import { paths } from '@/lib/routing';

const c = authCopy.checkEmail;

export const metadata: Metadata = { title: c.title };

/**
 * After a sign-up. Supabase emails a link; with Cognito (AWS12) the email
 * brings a 6-digit code typed here, for the sign-up waiting in this
 * browser's httpOnly cookie.
 */
export default async function CheckEmailPage() {
  const back = (
    <p className="text-subhead">
      <Link href={paths.signIn} className="font-semibold text-accent-text hover:underline">
        {c.back}
      </Link>
    </p>
  );
  if (!cognitoAccountFlows()) {
    return (
      <AuthCard title={c.title} description={c.description}>
        {back}
      </AuthCard>
    );
  }
  const code = authCopy.emailCode;
  const pending = decodePending((await cookies()).get(COGNITO_COOKIES.signUp)?.value);
  return (
    <AuthCard
      title={code.title}
      description={pending ? code.description(pending.email) : code.noPending}
      footer={back}
    >
      {pending && <SignUpCodeForm />}
    </AuthCard>
  );
}
