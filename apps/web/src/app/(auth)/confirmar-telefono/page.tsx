import {
  authErrors,
  phoneVerificationCopy,
  supportCopy,
  supportRoleLabel,
  supportWhatsappUrl,
} from '@transport/shared';
import type { Metadata } from 'next';

import { SignOutButton } from '@/components/app-shell';
import { AuthCard } from '@/components/auth-card';
import { PhoneConfirmation } from '@/components/phone-confirmation';
import { Notice } from '@/components/ui/notice';
import { textLink } from '@/components/page-section';
import { phoneCodeProgress, readPhoneStatus, signsInWithPhone } from '@/lib/auth/phone-status';
import { paths, safeNextPath } from '@/lib/routing';
import { requireAccess } from '@/lib/session';
import { createClient } from '@/lib/supabase/server';
import { loadSupportSettings } from '@/lib/support/queries';

const c = phoneVerificationCopy;

export const metadata: Metadata = { title: c.title };

/**
 * W3 (D15-E4): with the setting on, an account confirms its phone with a code
 * by SMS before its panel; then it goes on to where it was going. The
 * platform's staff never gets here (it has the second factor).
 */
export default async function ConfirmPhonePage({ searchParams }: PageProps<'/confirmar-telefono'>) {
  const viewer = await requireAccess(paths.confirmPhone);
  const { next } = await searchParams;
  const supabase = await createClient();
  const [status, support, byPhone] = await Promise.all([
    supabase ? readPhoneStatus(supabase) : null,
    loadSupportSettings(),
    supabase ? signsInWithPhone(supabase) : false,
  ]);
  const phone = viewer.phoneStep === 'capture' ? null : (status?.phone ?? null);
  const progress =
    supabase && phone ? await phoneCodeProgress(supabase, phone) : { sent: false, waitSeconds: 0 };
  const help = supportWhatsappUrl({
    whatsapp: support.whatsapp,
    roleLabel: supportRoleLabel(viewer.role, viewer.company?.isOwnerOperator === true),
  });
  return (
    <AuthCard
      title={phone ? c.title : c.captureTitle}
      description={c.captureDescription}
      footer={
        <>
          {help && (
            <p>
              <a href={help} target="_blank" rel="noopener noreferrer" className={textLink}>
                {supportCopy.help}
              </a>
            </p>
          )}
          <SignOutButton variant="link" />
        </>
      }
    >
      {status ? (
        <PhoneConfirmation
          phone={phone}
          sent={progress.sent}
          waitSeconds={progress.waitSeconds}
          signsInWithPhone={byPhone}
          next={safeNextPath(typeof next === 'string' ? next : null)}
        />
      ) : (
        <Notice tone="error">{authErrors.generic}</Notice>
      )}
    </AuthCard>
  );
}
