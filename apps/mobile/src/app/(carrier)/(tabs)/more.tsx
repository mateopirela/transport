import {
  canSeeCollections,
  carrierAppCopy,
  fleetCopy,
  freightCopy,
  managerCompanyCopy,
  ownerOperatorDocumentsCopy,
  ratingsCopy,
} from '@transport/shared';
import { useRouter, type Href } from 'expo-router';

import { AccountScreen } from '../../../components/account-screen';
import type { IconName } from '../../../components/icons';
import { Cell, Group, GroupLabel, groupInset } from '../../../components/ui';
import { useCarrier } from '../../../lib/use-carrier';
import { useSession } from '../../../providers/session';

const COMPANY_DOCUMENTS: [string, Href, IconName] = [
  fleetCopy.onboarding.companyDocuments,
  '/company-documents',
  'documents',
];
// A hombre-camión sees all their documents in one screen (I2, D16-E2).
const MY_DOCUMENTS: [string, Href, IconName] = [
  ownerOperatorDocumentsCopy.title,
  '/my-documents',
  'documents',
];
// What Fulmis pays the carrier for each trip (I3, D34-E1).
const COLLECTIONS: [string, Href, IconName] = [
  freightCopy.collections.title,
  '/collections',
  'wallet',
];
// The operators live in the Flota tab with the units and the coordinators (D52).
const ROUTES: [string, Href, IconName] = [fleetCopy.onboarding.routes, '/routes', 'route'];
// The stars of the coordinators and the operators (N7).
const RATINGS: [string, Href, IconName] = [ratingsCopy.nav, '/ratings', 'star'];
const MY_COMPANY: [string, Href, IconName] = [managerCompanyCopy.title, '/my-company', 'company'];

/** One group of "Más": its short label over its rows, each opening its screen. */
function LinkGroup({ label, links }: { label: string; links: [string, Href, IconName][] }) {
  const router = useRouter();
  return (
    <>
      <GroupLabel>{label}</GroupLabel>
      <Group inset={groupInset.icon}>
        {links.map(([title, href, icon]) => (
          <Cell
            key={title}
            icon={icon}
            role="link"
            title={title}
            onPress={() => router.push(href)}
          />
        ))}
      </Group>
    </>
  );
}

/**
 * "Más", in groups (V8): "Empresa" ("Mi empresa" for the Gerente, G4; the
 * company documents, or "Mis documentos" for a hombre-camión, I2; the usual
 * routes, B18) and "Dinero" with "Cobranza" (I3), which only the Gerente has
 * (D53: Postgres refuses it to a Coordinador too), then "Ayuda" and the
 * account. There is no subscription for anyone (D24-E2).
 */
export default function MoreTab() {
  const carrier = useCarrier();
  const ownerOperator = useSession().profile?.isOwnerOperator === true;
  const documents = ownerOperator ? MY_DOCUMENTS : COMPANY_DOCUMENTS;
  const manager = carrier?.isManager === true;
  const collections = canSeeCollections(useSession().profile?.role);
  const groups = carrierAppCopy.more.groups;
  return (
    <AccountScreen>
      <LinkGroup
        label={groups.company}
        links={manager ? [MY_COMPANY, documents, ROUTES, RATINGS] : [documents, ROUTES, RATINGS]}
      />
      {collections ? <LinkGroup label={groups.money} links={[COLLECTIONS]} /> : null}
    </AccountScreen>
  );
}
