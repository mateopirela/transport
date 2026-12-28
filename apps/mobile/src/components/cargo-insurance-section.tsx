import {
  cargoInsuranceCopy as c,
  coverageConfirmation,
  formatDate,
  formatDateTime,
  type CargoInsuranceState,
} from '@transport/shared';

import { Cell, Footnote, Group, SectionHeader, type PillTone } from './ui';

const tones: Record<CargoInsuranceState['kind'], PillTone> = {
  trip_policy: 'done',
  annual_policy: 'done',
  missing: 'pending',
  not_required: 'inactive',
};

/** The line that says how the trip is (or is not) insured. */
export function cargoInsuranceText(state: CargoInsuranceState): string {
  switch (state.kind) {
    case 'trip_policy':
      return c.state.trip_policy(formatDateTime(state.uploadedAt));
    case 'annual_policy':
      return c.state.annual_policy(formatDate(state.expiresAt));
    case 'missing':
      return c.state.missing;
    case 'not_required':
      return c.state.not_required;
  }
}

/**
 * "Seguro de la mercancía" in the trip of the carrier staff (I1, D35-E1):
 * whether the shipper proved the insurance, and whether the trip may leave
 * without it. The policy itself is the shipper's: never shown here.
 */
export function CargoInsuranceSection({ state }: { state: CargoInsuranceState }) {
  const missing = state.kind === 'missing';
  const confirmation = coverageConfirmation(state);
  const detail = missing
    ? state.blocksDeparture
      ? c.blocks
      : c.warnsOnly
    : confirmation === 'pending'
      ? c.confirmation.pending
      : confirmation
        ? c.confirmation.confirmed(formatDateTime(confirmation.confirmedAt))
        : null;
  return (
    <>
      <SectionHeader title={c.title} />
      <Footnote>{c.carrierHelp}</Footnote>
      <Group>
        <Cell
          title={cargoInsuranceText(state)}
          subtitle={detail}
          subtitleLines={0}
          pill={
            confirmation === 'pending'
              ? { label: c.confirmation.pill, tone: 'pending' }
              : { label: c.pill[state.kind], tone: tones[state.kind] }
          }
          lines={2}
        />
      </Group>
    </>
  );
}
