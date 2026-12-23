import { formatDate, ratingsCopy, tripFolio } from '@transport/shared';

import type { StaffRating, TripRating } from '../lib/ratings-api';
import { Stars } from './rating-stars';
import { Cell, Group, GroupLabel, TextCell } from './ui';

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
