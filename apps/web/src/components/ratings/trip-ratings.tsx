import { formatDate, ratingsCopy, type RatingQuestion } from '@transport/shared';

import { RatingForm } from './rating-form';
import { Stars } from './stars';

const c = ratingsCopy.given;

/** What the viewer rates in a finished trip (N7), or what they already sent. Nothing before that. */
export function TripRatings({
  tripId,
  questions,
}: {
  tripId: string;
  questions: readonly RatingQuestion[];
}) {
  return questions.map(({ subject, options }) => {
    const rated = options.find((option) => option.given !== null);
    if (!rated?.given) {
      return <RatingForm key={subject} tripId={tripId} subject={subject} options={options} />;
    }
    return (
      <section
        key={subject}
        className="space-y-2 border bg-cell p-4"
        data-testid={`rated-${subject}`}
      >
        <h2 className="text-headline text-text">{c.title[subject]}</h2>
        <div className="flex flex-wrap items-center justify-between gap-2">
          <p className="min-w-0 text-subhead text-text">{rated.subjectName}</p>
          <Stars value={rated.given.stars} />
        </div>
        {rated.given.comment && (
          <p className="text-subhead wrap-anywhere whitespace-pre-line text-text">
            {rated.given.comment}
          </p>
        )}
        <p className="text-footnote text-text-dim">{c.at(formatDate(rated.given.at))}</p>
      </section>
    );
  });
}
