import { authCopy } from '@transport/shared';
import type { Metadata } from 'next';
import { cookies } from 'next/headers';
import Link from 'next/link';

import { AuthCard } from '@/components/auth-card';
import { RecoveryCodeForm } from '@/components/auth-forms';
import { Notice } from '@/components/ui/notice';
import { COGNITO_COOKIES, decodePending } from '@/lib/auth/cognito-cookies';
import { paths } from '@/lib/routing';

const c = authCopy.recoveryCode;

export const metadata: Metadata = { title: c.title };

/**
 * AWS12 (Cognito): the code of the recovery email and the new password. The
 * email it went to waits in an httpOnly cookie set by /recuperar, with
 * whether Cognito sent the code by SMS (an account with a confirmed phone).
 */
export default async function RecoveryCodePage() {
  const pending = decodePending((await cookies()).get(COGNITO_COOKIES.recovery)?.value);
  return (
    <AuthCard
      title={c.title}
      description={pending ? c.description(pending.destination ?? pending.email) : c.noPending}
      footer={
        <Link
          href={paths.forgotPassword}
          className="font-semibold text-accent-text hover:underline"
        >
          {c.restart}
        </Link>
      }
    >
      {pending ? (
        <RecoveryCodeForm bySms={pending.bySms} />
      ) : (
        <Notice tone="info">{c.noPending}</Notice>
      )}
    </AuthCard>
  );
}
