import { carrierTripsCopy } from '@transport/shared';

import { Cell, Footnote, Group, SectionHeader } from './ui';

const c = carrierTripsCopy.clientDetails;

/**
 * What the client wrote for the contracted carrier (N2): the requirements, and
 * the notes for the manager, which Postgres sends to the manager only
 * (trip_load_details). Nothing when there is nothing to read.
 */
export function ClientDetailsSection({
  details,
}: {
  details: { requirements: string | null; managerNotes: string | null };
}) {
  const { requirements, managerNotes } = details;
  if (!requirements && !managerNotes) return null;
  return (
    <>
      <SectionHeader title={c.title} />
      <Group>
        {requirements ? (
          <Cell title={c.requirements} subtitle={requirements} subtitleLines={0} />
        ) : null}
        {managerNotes ? (
          <Cell title={c.managerNotes} subtitle={managerNotes} subtitleLines={0} />
        ) : null}
      </Group>
      {managerNotes ? <Footnote>{c.managerNotesHint}</Footnote> : null}
    </>
  );
}
