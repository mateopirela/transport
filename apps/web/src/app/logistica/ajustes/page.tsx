import { redirect } from "next/navigation";
import { logisticsOwnerCopy } from "@transport/shared";
import { requireLogisticsOwner } from "@/lib/logistics/access";
import { getPlatformSettings } from "@/lib/admin/settings";
import { SupportSettingsForms } from "@/components/admin/support-settings-forms";
import { CsfCheckSetting } from "@/components/admin/csf-check-setting";
import { PhoneVerificationSetting } from "@/components/admin/phone-verification-setting";

export const dynamic = "force-dynamic";

export default async function LogisticaAjustesPage() {
  // Only the Logistics owner (JP) may manage platform settings from here.
  // The database RPCs enforce the same rule; this guard only shapes the UI.
  const access = await requireLogisticsOwner();
  if (!access.ok) {
    redirect("/logistica");
  }

  const settings = await getPlatformSettings();
  const copy = logisticsOwnerCopy.settings;

  return (
    <div className="space-y-8">
      <header className="space-y-1">
        <h1 className="text-2xl font-semibold">{copy.title}</h1>
        <p className="text-sm text-muted-foreground">{copy.description}</p>
      </header>

      <section className="space-y-4">
        <SupportSettingsForms settings={settings} />
      </section>

      <section className="space-y-4">
        <CsfCheckSetting settings={settings} />
      </section>

      <section className="space-y-4">
        <PhoneVerificationSetting settings={settings} />
      </section>
    </div>
  );
}