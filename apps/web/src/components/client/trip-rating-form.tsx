"use client";

import { useActionState, useState } from "react";
import { clientTeamCopy, TRIP_RATING_MAX_COMMENT_LENGTH } from "@transport/shared";

import { rateTripAction, type RateTripState } from "@/lib/client/rating-actions";

type TripRatingFormProps = {
  tripId: string;
  /** Existing rating, when the trip was already rated (form becomes read-only). */
  existingRating?: {
    stars: number;
    comment: string | null;
  } | null;
  /** Disable the form when the member lacks permission. */
  disabled?: boolean;
};

const STARS = [1, 2, 3, 4, 5] as const;

const initialState: RateTripState = { ok: false };

export function TripRatingForm({ tripId, existingRating = null, disabled = false }: TripRatingFormProps) {
  const copy = clientTeamCopy.rating;
  const [state, formAction, pending] = useActionState(rateTripAction, initialState);
  const [selected, setSelected] = useState<number>(existingRating?.stars ?? 0);
  const [hovered, setHovered] = useState<number>(0);
  const [comment, setComment] = useState<string>(existingRating?.comment ?? "");

  const alreadyRated = existingRating !== null || state.ok;
  const locked = alreadyRated || disabled || pending;
  const visibleStars = hovered || selected;

  if (alreadyRated) {
    const stars = existingRating?.stars ?? selected;
    return (
      <section
        aria-labelledby="trip-rating-title"
        className="rounded-lg border border-neutral-200 bg-white p-4"
      >
        <h2 id="trip-rating-title" className="text-base font-semibold">
          {copy.title}
        </h2>
        <p className="mt-2 text-sm text-neutral-700" role="status">
          {copy.thanks}
        </p>
        <p className="mt-2 text-lg text-amber-500" aria-label={copy.starsLabel(stars)}>
          {STARS.map((value) => (
            <span key={value} aria-hidden="true">
              {value <= stars ? "★" : "☆"}
            </span>
          ))}
        </p>
        {(existingRating?.comment ?? comment) ? (
          <p className="mt-2 text-sm text-neutral-600">{existingRating?.comment ?? comment}</p>
        ) : null}
      </section>
    );
  }

  return (
    <section
      aria-labelledby="trip-rating-title"
      className="rounded-lg border border-neutral-200 bg-white p-4"
    >
      <h2 id="trip-rating-title" className="text-base font-semibold">
        {copy.title}
      </h2>
      <p className="mt-1 text-sm text-neutral-600">{copy.description}</p>

      <form action={formAction} className="mt-4 space-y-4">
        <input type="hidden" name="tripId" value={tripId} />

        <fieldset disabled={locked} className="space-y-2">
          <legend className="text-sm font-medium">{copy.starsQuestion}</legend>
          <div className="flex items-center gap-1" onMouseLeave={() => setHovered(0)}>
            {STARS.map((value) => {
              const filled = value <= visibleStars;
              return (
                <label
                  key={value}
                  className="cursor-pointer text-3xl leading-none text-amber-500 focus-within:outline focus-within:outline-2 focus-within:outline-offset-2"
                  onMouseEnter={() => setHovered(value)}
                >
                  <input
                    type="radio"
                    name="stars"
                    value={value}
                    checked={selected === value}
                    onChange={() => setSelected(value)}
                    className="sr-only"
                    aria-label={copy.starsLabel(value)}
                    required
                  />
                  <span aria-hidden="true">{filled ? "★" : "☆"}</span>
                </label>
              );
            })}
          </div>
        </fieldset>

        <div className="space-y-1">
          <label htmlFor="trip-rating-comment" className="text-sm font-medium">
            {copy.commentLabel}
          </label>
          <textarea
            id="trip-rating-comment"
            name="comment"
            rows={3}
            maxLength={TRIP_RATING_MAX_COMMENT_LENGTH}
            value={comment}
            onChange={(event) => setComment(event.target.value)}
            disabled={locked}
            placeholder={copy.commentPlaceholder}
            className="w-full rounded-md border border-neutral-300 px-3 py-2 text-sm"
          />
          <p className="text-xs text-neutral-500">
            {comment.length}/{TRIP_RATING_MAX_COMMENT_LENGTH}
          </p>
        </div>

        {state.error ? (
          <p role="alert" className="text-sm text-red-600">
            {state.error}
          </p>
        ) : null}

        {disabled ? <p className="text-sm text-neutral-500">{copy.noPermission}</p> : null}

        <button
          type="submit"
          disabled={locked || selected === 0}
          className="rounded-md bg-neutral-900 px-4 py-2 text-sm font-medium text-white disabled:opacity-50"
        >
          {pending ? copy.submitting : copy.submit}
        </button>
      </form>
    </section>
  );
}