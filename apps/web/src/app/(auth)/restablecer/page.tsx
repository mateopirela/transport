import { authCopy } from '@transport/shared';
import type { Metadata } from 'next';

import { AuthCard } from '@/components/auth-card';
import { ResetPasswordForm } from '@/components/auth-forms';
import { paths } from '@/lib/routing';
import { cognitoAccountFlows } from '@/lib/auth/cognito';
import { requireAccess } from '@/lib/session';

const c = authCopy.resetPassword;

export const metadata: Metadata = { title: c.title };

/**
 * Reached from the recovery email link, which signs the user in first. With
 * Cognito (AWS12) recovery happens on /recuperar/codigo; here a signed-in
 * account changes its password, which asks for the current one.
 */
export default async function ResetPasswordPage() {
  await requireAccess(paths.resetPassword);
  return (
    <AuthCard title={c.title} description={c.description}>
      <ResetPasswordForm askCurrent={cognitoAccountFlows()} />
    </AuthCard>
  );
}
