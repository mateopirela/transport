'use client';

import { logisticsTripsCopy } from '@transport/shared';
import { useActionState, useId } from 'react';

import { Notice } from '@/components/auth-forms';
import { Button } from '@/components/ui/button';
import { Field } from '@/components/ui/field';
import { Textarea } from '@/components/ui/textarea';
import type { FormState } from '@/lib/forms';
import { postTripMessageAction } from '@/lib/logistics/trip-actions';

const c = logisticsTripsCopy.chat;

/**
 * Logística steps into the chat of a trip that has an open incident (L-D8):
 * text only. Postgres checks who may (the principal or `trips.chats`) and that
 * the incident is still open; the participants see the message as the
 * platform's and get the permanent notice that Logística reads the chat.
 */
export function TripChatForm({ tripId }: { tripId: string }) {
  const id = useId();
  const [state, action, pending] = useActionState<FormState, FormData>(postTripMessageAction, {});
  return (
    <form action={action} className="space-y-3" noValidate>
      <input type="hidden" name="tripId" value={tripId} />
      {state.error && <Notice tone="error">{state.error}</Notice>}
      {state.message && <Notice tone="success">{state.message}</Notice>}
      <Field label={c.bodyLabel} htmlFor={`${id}-body`}>
        <Textarea
          key={state.message ?? 'draft'}
          id={`${id}-body`}
          name="body"
          rows={3}
          maxLength={4000}
          placeholder={c.bodyPlaceholder}
          defaultValue={state.values?.body}
        />
      </Field>
      <Button type="submit" variant="secondary" disabled={pending} loading={pending}>
        {pending ? c.sending : c.send}
      </Button>
    </form>
  );
}
