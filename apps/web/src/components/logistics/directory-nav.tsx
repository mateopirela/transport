import { logisticsVerificationCopy } from '@transport/shared';

import { Segmented, type SegmentedItem } from '@/components/ui/segmented';
import { paths } from '@/lib/routing';

type Section = 'companies' | 'verification' | 'invitations';

/**
 * The sections of the Directorio (L8, L9): the list of companies, the queue of
 * the manual verification and the invitations. Each one is drawn only for who
 * holds its permission; with a single one there is nothing to choose.
 */
export function DirectoryNav({
  current,
  canView,
  canVerify,
  canInvite,
}: {
  current: Section;
  canView: boolean;
  canVerify: boolean;
  canInvite: boolean;
}) {
  const c = logisticsVerificationCopy.nav;
  const items: SegmentedItem<Section>[] = [];
  if (canView)
    items.push({ value: 'companies', label: c.companies, href: paths.logisticsDirectory });
  if (canVerify) {
    items.push({ value: 'verification', label: c.verification, href: paths.logisticsVerification });
  }
  if (canInvite) {
    items.push({
      value: 'invitations',
      label: c.invitations,
      href: paths.logisticsCompanyInvitations,
    });
  }
  if (items.length < 2) return null;
  return (
    <div className="mb-6">
      <Segmented label={c.label} value={current} items={items} />
    </div>
  );
}
