import {
  adminPanelCopy,
  adminSettingsCopy,
  appVersionSettingsCopy,
  centsToPesosInput,
  directPublishingCopy,
  freightCopy,
  freightInvoicesCopy,
  phoneVerificationCopy,
  quickPayCopy,
  routeDeviationCopy,
  waveWWebCopy,
} from '@transport/shared';
import type { Metadata } from 'next';
import type { ReactNode } from 'react';

import { DirectPublishingSetting } from '@/components/admin/direct-publishing-setting';
import { PhoneVerificationSetting } from '@/components/admin/phone-verification-setting';
import {
  AppVersionSettingsForms,
  FulmisSettingsForms,
  RouteDeviationSettingsForms,
  SupportSettingsForms,
} from '@/components/admin/support-settings-forms';
import { QuickPaySettingsForm } from '@/components/admin/quick-pay-forms';
import { CommissionSettingForm } from '@/components/freight/admin-freight-forms';
import { PageSection } from '@/components/page-section';
import { PageHeader } from '@/components/ui/page-header';
import {
  loadAppRequirements,
  loadDirectPublishingSetting,
  loadPhoneVerificationSetting,
} from '@/lib/admin/queries';
import { loadFulmisFiscalData } from '@/lib/freight/invoices';
import { loadCommissionSetting, loadQuickPayAdmin } from '@/lib/freight/queries';
import { paths } from '@/lib/routing';
import { requireAccess } from '@/lib/session';
import { createClient } from '@/lib/supabase/server';
import { loadSupportSettings } from '@/lib/support/queries';
import { loadRouteDeviationThresholds } from '@/lib/trips/route-deviation';

const c = adminSettingsCopy;
const s = adminPanelCopy.settings;

export const metadata: Metadata = { title: c.title };

/** The sections of the page, in order, with their anchors. */
const SECTIONS = [
  { id: 'soporte', title: c.sections.support },
  { id: 'telefono', title: waveWWebCopy.phoneSetting.section },
  { id: 'publicacion-directa', title: directPublishingCopy.section },
  { id: 'datos-fiscales', title: s.fiscal },
  { id: 'comision', title: s.commission },
  { id: 'pago-rapido', title: s.quickPay },
  { id: 'desvios', title: routeDeviationCopy.settings.section },
  { id: 'version-app', title: appVersionSettingsCopy.section },
] as const;

/** One section of the settings: its anchor, its title and line, and its forms in a cell. */
function SettingsSection({
  id,
  title,
  description,
  children,
}: {
  id: string;
  title: string;
  description?: ReactNode;
  children: ReactNode;
}) {
  return (
    <PageSection id={id} title={title} description={description}>
      <div className="space-y-6 border bg-cell p-5">{children}</div>
    </PageSection>
  );
}

/**
 * Admin: every setting of the platform in one page with sections
 * (docs/plan-fulmis.md §2 V5). The pilot's support (I2, D41); Fulmis' fiscal
 * data (I5), with which the CFDI of the freight are validated; the general
 * commission (I3); and the quick pay fee and limit (I4). The subscription's
 * section is gone (T2, D24-E2); T5 adds the thresholds of the route deviation; X3, the
 * switch of the clients' direct publishing (D39-E1); AWS17, the minimum version of the app. Every change that moves money asks first,
 * and every change is an RPC that checks the admin and is audited.
 */
export default async function AdminSettingsPage() {
  await requireAccess(paths.adminSettings);
  const supabase = await createClient();
  const [
    support,
    phoneVerification,
    directPublishing,
    fulmis,
    commissionBps,
    quickPay,
    deviationKm,
    appRequirements,
  ] = await Promise.all([
    loadSupportSettings(),
    supabase ? loadPhoneVerificationSetting(supabase) : false,
    supabase ? loadDirectPublishingSetting(supabase) : false,
    supabase
      ? loadFulmisFiscalData(supabase)
      : { rfc: null, legalName: null, taxRegime: null, zip: null },
    supabase ? loadCommissionSetting(supabase) : null,
    supabase ? loadQuickPayAdmin(supabase) : null,
    supabase ? loadRouteDeviationThresholds(supabase) : null,
    supabase ? loadAppRequirements(supabase) : null,
  ]);
  return (
    <>
      <PageHeader title={c.title} description={s.description} />
      <div className="grid gap-10 lg:grid-cols-[11rem_minmax(0,1fr)] lg:items-start">
        <nav aria-label={s.sectionsLabel} className="lg:sticky lg:top-6">
          <ul className="flex flex-wrap gap-x-5 gap-y-2 lg:flex-col">
            {SECTIONS.map((section) => (
              <li key={section.id}>
                <a
                  href={`#${section.id}`}
                  className="rounded-sm text-subhead text-text-dim hover:text-text focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-text"
                >
                  {section.title}
                </a>
              </li>
            ))}
          </ul>
        </nav>

        <div className="max-w-3xl min-w-0 space-y-12">
          <SettingsSection id="soporte" title={c.sections.support} description={c.supportHelp}>
            <SupportSettingsForms whatsapp={support.whatsapp} hours={support.hours} />
          </SettingsSection>

          <SettingsSection
            id="telefono"
            title={phoneVerificationCopy.setting.title}
            description={phoneVerificationCopy.setting.description}
          >
            <PhoneVerificationSetting on={phoneVerification} />
          </SettingsSection>

          <SettingsSection
            id="publicacion-directa"
            title={directPublishingCopy.section}
            description={directPublishingCopy.description}
          >
            <DirectPublishingSetting on={directPublishing} />
          </SettingsSection>

          <SettingsSection
            id="datos-fiscales"
            title={freightInvoicesCopy.settings.section}
            description={freightInvoicesCopy.settings.help}
          >
            <FulmisSettingsForms fulmis={fulmis} />
          </SettingsSection>

          <SettingsSection
            id="comision"
            title={freightCopy.admin.settings}
            description={s.commissionHelp}
          >
            <CommissionSettingForm commissionBps={commissionBps} />
          </SettingsSection>

          {quickPay && (
            <SettingsSection
              id="pago-rapido"
              title={quickPayCopy.admin.settings}
              description={s.quickPayHelp}
            >
              <QuickPaySettingsForm
                feeBps={quickPay.feeBps}
                limitPesos={
                  quickPay.limitCents === null ? '' : centsToPesosInput(quickPay.limitCents)
                }
              />
            </SettingsSection>
          )}

          {deviationKm && (
            <SettingsSection
              id="desvios"
              title={routeDeviationCopy.settings.section}
              description={routeDeviationCopy.settings.help}
            >
              <RouteDeviationSettingsForms thresholdKm={deviationKm} />
            </SettingsSection>
          )}

          {appRequirements && (
            <SettingsSection
              id="version-app"
              title={appVersionSettingsCopy.section}
              description={appVersionSettingsCopy.description}
            >
              <AppVersionSettingsForms requirements={appRequirements} />
            </SettingsSection>
          )}
        </div>
      </div>
    </>
  );
}
