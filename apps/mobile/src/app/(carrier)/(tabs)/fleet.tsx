import {
  appAdjustmentsCopy,
  documentGateCopy,
  documentsBlockUnit,
  fleetCopy,
  formatDate,
  formatDateTime,
  managerCompanyCopy,
  mobileNavCopy,
  unitTypeLabels,
  vehicleKindLabels,
  vehicleReadinessLabels,
  type VehicleReadiness,
} from '@transport/shared';
import { useLocalSearchParams, useRouter } from 'expo-router';
import { useState } from 'react';

import { CoordinatorsSection } from '../../../components/company-sections';
import { StatusRow } from '../../../components/status-row';
import {
  Button,
  ChipTabs,
  Footnote,
  Group,
  LoadError,
  Screen,
  Segmented,
  Skeleton,
  TextCell,
  type PillTone,
} from '../../../components/ui';
import { loadManagerCompany } from '../../../lib/company-api';
import {
  listOperators,
  listVehicles,
  loadCompanyContext,
  ownerDocumentIssue,
  type OperatorSummary,
  type VehicleSummary,
} from '../../../lib/fleet-api';
import {
  ALL_BUSINESS_UNITS,
  businessUnitFilters,
  fleetSection,
  fleetSectionsFor,
  inBusinessUnit,
  type FleetSection,
} from '../../../lib/fleet-view';
import { useCarrierData, type CarrierContext } from '../../../lib/use-carrier';

const sections = managerCompanyCopy.fleetSections;
const unitsCopy = fleetCopy.units;
const operatorsCopy = fleetCopy.operators;

/** As on the web (ReadinessPill): a problem when the unit cannot work, done when it is free. */
const READINESS_TONES: Record<VehicleReadiness, PillTone> = {
  pending_release: 'problem',
  expired_documents: 'problem',
  missing_documents: 'problem',
  unset: 'inactive',
  scheduled: 'progress',
  available: 'done',
};

/** The units with their availability and the operators with what their documents block (R4, D45). */
async function loadFleet({ client, companyId }: CarrierContext) {
  const [context, operators] = await Promise.all([
    loadCompanyContext(client, companyId),
    listOperators(client, companyId),
  ]);
  return {
    vehicles: await listVehicles(client, context),
    operators: operators.map((operator) => ({
      ...operator,
      documentIssue: ownerDocumentIssue(
        context,
        { type: 'operator', id: operator.id },
        operator.full_name,
      ),
    })),
  };
}

type Fleet = Awaited<ReturnType<typeof loadFleet>>;

function describeUnit(vehicle: VehicleSummary): string {
  const parts = [vehicleKindLabels[vehicle.kind]];
  if (vehicle.unit_type) parts.push(unitTypeLabels[vehicle.unit_type]);
  if (vehicle.fleet_number) parts.push(vehicle.fleet_number);
  if (vehicle.businessUnitName) parts.push(fleetCopy.businessUnit(vehicle.businessUnitName));
  return parts.join(' · ');
}

/** Where and from when a unit is free, when it can take loads. */
function whereFree(vehicle: VehicleSummary): string | null {
  if (!vehicle.availability || documentsBlockUnit(vehicle.readiness)) return null;
  return fleetCopy.availability.current(
    vehicle.availability.city,
    vehicle.availability.state,
    formatDateTime(vehicle.availability.available_from),
  );
}

/** Whether the operator already uses the app, was invited or not yet. */
function operatorPill(operator: OperatorSummary): { label: string; tone: PillTone } {
  if (operator.profile_id) return { label: operatorsCopy.linked, tone: 'done' };
  if (operator.invitation) {
    return {
      label: operatorsCopy.invited(formatDate(operator.invitation.expires_at)),
      tone: 'pending',
    };
  }
  return { label: operatorsCopy.notInvited, tone: 'inactive' };
}

/**
 * "Flota" (T3, D52): the company's trucks, operators and coordinators in one
 * tab, each in its section. The Gerente sees the whole company and a
 * Coordinador only their business units (RLS, D19); "Coordinadores" is the
 * Gerente's. "Unidad de negocio" appears here (each row names its own, and a
 * filter narrows the lists when there are several) and in Mi Empresa, nowhere
 * else (D19-E2). The primary of each section sits by the title: adding a
 * unit (the Gerente's, G1a.2), inviting an operator (the Gerente and the
 * Coordinador, D43) or, among the coordinators, issuing their invitation.
 * `?seccion=operadores` opens a section.
 */
export default function FleetTab() {
  const router = useRouter();
  const { seccion } = useLocalSearchParams<{ seccion?: string }>();
  const { carrier, state, reload } = useCarrierData(loadFleet);
  const isManager = carrier?.isManager === true;
  const [section, setSection] = useState<FleetSection>(() => fleetSection(seccion, isManager));
  // A link to another section opened over this tab: go there.
  const [requested, setRequested] = useState(seccion);
  if (requested !== seccion) {
    setRequested(seccion);
    setSection(fleetSection(seccion, isManager));
  }
  const shown = section === 'coordinators' && !isManager ? 'units' : section;
  const [unit, setUnit] = useState(ALL_BUSINESS_UNITS);

  const primary =
    shown === 'units' ? (
      // Adding units is the manager's (G1a.2).
      isManager ? (
        <Button
          label={unitsCopy.add}
          size="small"
          icon="add"
          onPress={() => router.push('/vehicle/new')}
        />
      ) : null
    ) : shown === 'operators' ? (
      <Button
        label={managerCompanyCopy.operators.invite}
        size="small"
        icon="add"
        onPress={() => router.push('/invite-operator')}
      />
    ) : null;

  return (
    <Screen title={mobileNavCopy.fleet} right={primary}>
      <Segmented
        label={appAdjustmentsCopy.fleet.sectionsLabel}
        value={shown}
        options={fleetSectionsFor(isManager).map((value) => ({ value, label: sections[value] }))}
        onChange={setSection}
      />
      {shown === 'coordinators' ? (
        carrier ? (
          <Coordinators carrier={carrier} />
        ) : null
      ) : state.status === 'loading' ? (
        <Skeleton />
      ) : state.status === 'error' ? (
        <LoadError onRetry={() => void reload()} />
      ) : (
        <FleetLists section={shown} fleet={state.data} unit={unit} onUnit={setUnit} />
      )}
    </Screen>
  );
}

/** The units or the operators, narrowed to a business unit when there are several. */
function FleetLists({
  section,
  fleet,
  unit,
  onUnit,
}: {
  section: 'units' | 'operators';
  fleet: Fleet;
  unit: string;
  onUnit: (unit: string) => void;
}) {
  const router = useRouter();
  const filters = businessUnitFilters([...fleet.vehicles, ...fleet.operators]);
  const filter =
    filters.length > 0 ? (
      <ChipTabs
        label={sections.filterLabel}
        value={filters.some((f) => f.id === unit) ? unit : ALL_BUSINESS_UNITS}
        options={[
          { value: ALL_BUSINESS_UNITS, label: sections.filterAll },
          ...filters.map((f) => ({ value: f.id, label: f.name })),
        ]}
        onChange={onUnit}
      />
    ) : null;

  if (section === 'units') {
    const vehicles = inBusinessUnit(fleet.vehicles, unit, filters);
    return (
      <>
        {filter}
        <Group>
          {vehicles.length === 0 ? <TextCell tone="dim">{unitsCopy.empty}</TextCell> : null}
          {vehicles.map((vehicle) => (
            <StatusRow
              key={vehicle.id}
              strong
              title={vehicle.plate}
              // R4 (D45): what keeps it from travelling, by name.
              lines={[describeUnit(vehicle), vehicle.documentIssue ?? whereFree(vehicle)]}
              pill={{
                label: vehicleReadinessLabels[vehicle.readiness],
                tone: READINESS_TONES[vehicle.readiness],
              }}
              onPress={() => router.push({ pathname: '/vehicle/[id]', params: { id: vehicle.id } })}
            />
          ))}
        </Group>
      </>
    );
  }

  const operators = inBusinessUnit(fleet.operators, unit, filters);
  return (
    <>
      {filter}
      <Group>
        {operators.length === 0 ? <TextCell tone="dim">{operatorsCopy.empty}</TextCell> : null}
        {operators.map((operator) => (
          <StatusRow
            key={operator.id}
            title={operator.full_name}
            lines={[
              operator.phone ?? operator.email,
              operator.businessUnitName ? fleetCopy.businessUnit(operator.businessUnitName) : null,
              // R4 (D45): whether the documents let them travel and, if not, why.
              operator.documentIssue
                ? `${documentGateCopy.fleet.cannotTravel}. ${operator.documentIssue}`
                : documentGateCopy.fleet.canTravel,
            ]}
            pill={operatorPill(operator)}
            onPress={() => router.push({ pathname: '/operator/[id]', params: { id: operator.id } })}
          />
        ))}
      </Group>
      {/* Registering a row first and inviting it from its screen stays at hand (B18). */}
      <Button
        label={operatorsCopy.add}
        variant="secondary"
        onPress={() => router.push('/operator/new')}
      />
      <Footnote>{appAdjustmentsCopy.fleet.addOperatorHint}</Footnote>
    </>
  );
}

const loadCompany = ({ client, companyId }: CarrierContext) =>
  loadManagerCompany(client, companyId);

/**
 * "Coordinadores" (D52), the Gerente's: who coordinates each business unit,
 * with the same rows and the same invitation as Mi Empresa (G4), which every
 * manager RPC checks again.
 */
function Coordinators({ carrier }: { carrier: CarrierContext }) {
  const { state, reload } = useCarrierData(loadCompany);
  if (state.status === 'loading') return <Skeleton rows={3} />;
  if (state.status === 'error') return <LoadError onRetry={() => void reload()} />;
  return <CoordinatorsSection carrier={carrier} company={state.data} onChanged={reload} inFleet />;
}
