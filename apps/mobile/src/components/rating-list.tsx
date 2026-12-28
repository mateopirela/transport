import { financeMonthLabel, formatDate, ratingsCopy, tripFolio } from '@transport/shared';

import type { CompanyRatings, StaffRating, TripRating } from '../lib/ratings-api';
import { Stars } from './rating-stars';
import { Button, Cell, Empty, Footnote, Group, GroupLabel, SectionHeader, TextCell } from './ui';

const c = ratingsCopy;

/** People with the average of their stars and how many ratings it comes from. */
export function PeopleRatings({
  title,
  empty,
  people,
}: {
  title: string;
  empty: string;
  people: readonly StaffRating[];
}) {
  return (
    <>
      <GroupLabel>{title}</GroupLabel>
      <Group>
        {people.length === 0 ? (
          <TextCell tone="dim">{empty}</TextCell>
        ) : (
          people.map(({ id, name, summary }) => (
            <Cell
              key={id}
              icon="person"
              title={name}
              lines={2}
              value={summary ? `★ ${c.short(summary.average, summary.count)}` : c.none}
            />
          ))
        )}
      </Group>
    </>
  );
}

/** The rated trips, newest first: who (`nameOf`), the stars, the comment, the trip and the date. */
export function TripRatingRows({
  ratings,
  nameOf,
}: {
  ratings: readonly TripRating[];
  nameOf?: (personId: string | null) => string;
}) {
  return (
    <Group>
      {ratings.map((rating) => {
        const when = `${c.staff.trip(tripFolio(rating.tripId) ?? '')} · ${formatDate(rating.createdAt)}`;
        return (
          <Cell
            key={rating.id}
            title={nameOf ? nameOf(rating.personId) : when}
            lines={2}
            subtitle={[rating.comment, nameOf ? when : null].filter(Boolean).join('\n')}
            subtitleLines={12}
            trailing={<Stars value={rating.stars} />}
          />
        );
      })}
    </Group>
  );
}

/**
 * "Calificación de tu empresa" (Q3), for the Gerente only: the average the
 * clients see and what they said, by month, without who or on which trip.
 */
export function CompanyRatingSection({
  rating,
  onOlder,
}: {
  rating: CompanyRatings;
  onOlder: () => void;
}) {
  const { summary, latest, more, notShown } = rating;
  return (
    <>
      <SectionHeader title={c.company.title} />
      {summary ? (
        <Group>
          <Cell icon="star" title={c.summaryLabel(summary.average, summary.count)} lines={2} />
          {latest.length === 0 ? (
            <TextCell tone="dim">{c.company.noneShared}</TextCell>
          ) : (
            latest.map((item, i) => (
              // The rows carry no id on purpose, and nothing here keeps state.
              <Cell
                key={i}
                title={financeMonthLabel(item.month)}
                subtitle={item.comment ?? c.staff.noComment}
                // 0: the whole comment, whatever its length.
                subtitleLines={0}
                trailing={<Stars value={item.stars} />}
              />
            ))
          )}
        </Group>
      ) : (
        <Empty title={c.company.empty} body={c.company.emptyHint} />
      )}
      <Footnote>
        {notShown > 0
          ? `${c.company.description} ${c.company.notShown(notShown)}`
          : c.company.description}
      </Footnote>
      {more ? <Button label={c.staff.older} variant="secondary" onPress={onOlder} /> : null}
    </>
  );
}
