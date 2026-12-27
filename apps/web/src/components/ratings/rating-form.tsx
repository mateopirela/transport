'use client';

import {
  MAX_RATING_COMMENT,
  ratingsCopy,
  STAR_VALUES,
  type RatingOption,
  type RatingSubject,
} from '@transport/shared';
import { Star } from 'lucide-react';
import { startTransition, useActionState, useId, useState } from 'react';

import { Button } from '@/components/ui/button';
import { ErrorText, Field, fieldHelpId } from '@/components/ui/field';
import { Notice } from '@/components/ui/notice';
import { Select } from '@/components/ui/select';
import { Textarea } from '@/components/ui/textarea';
import { rateTripAction } from '@/lib/ratings/actions';
import { cn } from '@/lib/utils';

const c = ratingsCopy.form;

/** Five radio buttons drawn as stars: the arrows move between them, like any group. */
function StarPicker({
  value,
  onChange,
  error,
  id,
}: {
  value: number;
  onChange: (stars: number) => void;
  error?: string;
  id: string;
}) {
  return (
    <fieldset aria-describedby={error ? fieldHelpId(id) : undefined}>
      <legend className="text-label text-text-dim">{c.stars}</legend>
      <div className="-ml-2 flex">
        {STAR_VALUES.map((star) => (
          <label
            key={star}
            className="flex size-11 cursor-pointer items-center justify-center rounded-sm has-focus-visible:outline-2 has-focus-visible:-outline-offset-2 has-focus-visible:outline-text"
          >
            <input
              type="radio"
              name="stars"
              value={star}
              checked={value === star}
              onChange={() => onChange(star)}
              className="sr-only"
              aria-label={ratingsCopy.stars(star)}
            />
            <Star
              aria-hidden
              className={cn(
                'size-7 transition-colors',
                star <= value ? 'fill-current text-text' : 'text-control',
              )}
            />
          </label>
        ))}
      </div>
      {error && <ErrorText id={fieldHelpId(id)}>{error}</ErrorText>}
    </fieldset>
  );
}

/**
 * Rates the carrier, the coordinator or the operator of a finished trip (N7):
 * 1 to 5 stars and an optional comment, once. It says who will read it before
 * it is sent. With several coordinators in the trip, the Gerente picks one.
 */
export function RatingForm({
  tripId,
  subject,
  options,
}: {
  tripId: string;
  subject: RatingSubject;
  options: readonly RatingOption[];
}) {
  const id = useId();
  const [state, action, pending] = useActionState(rateTripAction, {});
  const [stars, setStars] = useState(0);
  const only = options.length === 1 ? options[0] : undefined;
  const personError = state.fieldErrors?.subjectId;
  const commentError = state.fieldErrors?.comment;
  return (
    <form
      action={action}
      // Sent by hand so a rejected form keeps the stars and the person: React resets a form after its action.
      onSubmit={(event) => {
        event.preventDefault();
        const data = new FormData(event.currentTarget);
        startTransition(() => action(data));
      }}
      className="space-y-4 border bg-cell p-4"
      noValidate
      data-testid={`rate-${subject}`}
    >
      <div className="space-y-1">
        <h2 className="text-headline text-text">{c.title[subject]}</h2>
        <p className="text-subhead text-text-dim">
          {only ? c.question[subject](only.subjectName) : c.chooseCoordinator}
        </p>
      </div>
      {state.error && <Notice tone="error">{state.error}</Notice>}
      <input type="hidden" name="tripId" value={tripId} />
      <input type="hidden" name="subject" value={subject} />
      {/* Goes with the text below that says the Gerente of the carrier reads it (Q3). */}
      {subject === 'carrier' && <input type="hidden" name="sharedWithCarrier" value="true" />}
      {only ? (
        <input type="hidden" name="subjectId" value={only.subjectId} />
      ) : (
        <Field label={c.coordinator} htmlFor={`${id}-person`} error={personError}>
          <Select
            id={`${id}-person`}
            name="subjectId"
            defaultValue={state.values?.subjectId ?? ''}
            aria-invalid={personError ? true : undefined}
            aria-describedby={personError ? fieldHelpId(`${id}-person`) : undefined}
          >
            <option value="" />
            {options.map((option) => (
              <option key={option.subjectId} value={option.subjectId}>
                {option.subjectName}
              </option>
            ))}
          </Select>
        </Field>
      )}
      <StarPicker
        id={`${id}-stars`}
        value={stars}
        onChange={setStars}
        error={stars === 0 ? state.fieldErrors?.stars : undefined}
      />
      <Field label={c.comment} htmlFor={`${id}-comment`} error={commentError}>
        <Textarea
          id={`${id}-comment`}
          name="comment"
          rows={3}
          maxLength={MAX_RATING_COMMENT}
          defaultValue={state.values?.comment}
          aria-invalid={commentError ? true : undefined}
          aria-describedby={commentError ? fieldHelpId(`${id}-comment`) : undefined}
        />
      </Field>
      <p className="text-footnote text-text-dim">
        {c.audience[subject]} {c.final}
      </p>
      <Button
        type="submit"
        variant="secondary"
        className="w-full"
        disabled={pending}
        loading={pending}
      >
        {pending ? c.sending : c.send}
      </Button>
    </form>
  );
}
