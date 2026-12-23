import {
  formatDate,
  MAX_RATING_COMMENT,
  rateTripSchema,
  ratingsCopy,
  type RatingQuestion,
} from '@transport/shared';
import { useState } from 'react';

import { validateForm, type FieldErrors } from '../lib/forms';
import { rateTrip, ratingErrorMessage } from '../lib/ratings-api';
import type { Supabase } from '../lib/supabase';
import { ChoiceCell } from './choice-cell';
import { StarPicker, Stars } from './rating-stars';
import {
  Button,
  Cell,
  ControlCell,
  FieldCell,
  Footnote,
  Group,
  Notice,
  SectionHeader,
  TextCell,
} from './ui';

const c = ratingsCopy;

/**
 * Rates the coordinator or the operator of a finished trip (N7): 1 to 5 stars
 * and an optional comment, once, saying who will read it; then, what was
 * sent. With several coordinators in the trip, the Gerente picks one.
 */
export function RatingSection({
  client,
  tripId,
  question,
  onRated,
}: {
  client: Supabase;
  tripId: string;
  question: RatingQuestion;
  onRated: () => Promise<void>;
}) {
  const { subject, options } = question;
  const only = options.length === 1 ? options[0] : undefined;
  const [stars, setStars] = useState(0);
  const [comment, setComment] = useState('');
  const [personId, setPersonId] = useState<string>();
  const [errors, setErrors] = useState<FieldErrors>({});
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const rated = options.find((option) => option.given !== null);
  if (rated?.given) {
    return (
      <>
        <SectionHeader title={c.given.title[subject]} />
        <Group>
          <Cell
            title={rated.subjectName}
            trailing={<Stars value={rated.given.stars} />}
            lines={2}
          />
          {rated.given.comment ? <TextCell>{rated.given.comment}</TextCell> : null}
        </Group>
        <Footnote>{c.given.at(formatDate(rated.given.at))}</Footnote>
      </>
    );
  }

  async function send() {
    const parsed = validateForm(rateTripSchema, {
      tripId,
      subject,
      subjectId: only?.subjectId ?? personId,
      stars,
      comment,
    });
    setErrors(parsed.ok ? {} : parsed.errors);
    setError(null);
    if (!parsed.ok) return;
    setBusy(true);
    try {
      await rateTrip(client, parsed.data);
      await onRated();
    } catch (cause) {
      setError(ratingErrorMessage(cause));
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      <SectionHeader title={c.form.title[subject]} />
      {error ? <Notice tone="danger">{error}</Notice> : null}
      <Group>
        <TextCell>
          {only ? c.form.question[subject](only.subjectName) : c.form.chooseCoordinator}
        </TextCell>
        {only ? null : (
          <ChoiceCell
            label={c.form.coordinator}
            options={options.map((o) => ({ value: o.subjectId, label: o.subjectName }))}
            value={personId}
            onChange={setPersonId}
            error={errors.subjectId}
          />
        )}
        <ControlCell label={c.form.stars} error={stars === 0 ? errors.stars : undefined}>
          <StarPicker value={stars} onChange={setStars} disabled={busy} />
        </ControlCell>
        <FieldCell
          label={c.form.comment}
          value={comment}
          onChangeText={setComment}
          error={errors.comment}
          multiline
          maxLength={MAX_RATING_COMMENT}
        />
      </Group>
      <Footnote>{`${c.form.audience[subject]} ${c.form.final}`}</Footnote>
      <Button
        label={c.form.send}
        variant="secondary"
        onPress={() => void send()}
        loading={busy}
        disabled={busy}
      />
    </>
  );
}
