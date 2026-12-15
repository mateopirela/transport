'use client';

import { formatPhone, phoneVerificationCopy, uiCopy } from '@transport/shared';
import { useActionState, useEffect, useState } from 'react';

import { ActionForm, Field } from '@/components/auth-forms';
import { Button } from '@/components/ui/button';
import { Notice } from '@/components/ui/notice';
import { confirmPhoneCode, savePhone, sendPhoneCode, type PhoneCodeState } from '@/lib/auth/phone';
import type { FormState } from '@/lib/forms';

const c = phoneVerificationCopy;

/** Where to go once confirmed (a path from /confirmar-telefono?next=). */
function NextField({ next }: { next: string | null }) {
  return next ? <input type="hidden" name="next" value={next} /> : null;
}

/** "Reenviar código", with the wait between two messages counted down. */
function ResendButton({ waitSeconds, pending }: { waitSeconds: number; pending: boolean }) {
  const [left, setLeft] = useState(waitSeconds);
  const waiting = left > 0;
  useEffect(() => {
    if (!waiting) return;
    const timer = setInterval(() => setLeft((seconds) => Math.max(0, seconds - 1)), 1_000);
    return () => clearInterval(timer);
  }, [waiting]);
  return (
    <div className="space-y-1">
      <Button type="submit" variant="secondary" className="w-full" disabled={waiting || pending}>
        {pending ? c.resending : c.resend}
      </Button>
      {waiting && (
        <p className="text-center text-footnote text-text-dim tabular-nums">{c.resendIn(left)}</p>
      )}
    </div>
  );
}

/**
 * /confirmar-telefono (W3, D15-E4): an account without a phone types one; then
 * "Enviar código" sends the SMS and the six digits confirm it. A code already
 * on its way (`sent`) keeps its field after a reload. "Cambiar teléfono" goes
 * back to typing one, e.g. when another account confirmed it.
 */
export function PhoneConfirmation({
  phone,
  sent: alreadySent,
  waitSeconds,
  next,
  signsInWithPhone,
}: {
  /** The phone the code goes to (E.164), or null to capture one. */
  phone: string | null;
  sent: boolean;
  waitSeconds: number;
  next: string | null;
  /** An operator without an email: the phone they confirm is how they sign in (X7). */
  signsInWithPhone: boolean;
}) {
  const [changing, setChanging] = useState(phone === null);
  const save = async (prev: FormState, formData: FormData): Promise<FormState> => {
    const state = await savePhone(prev, formData);
    if (state.message) {
      setChanging(false);
      return {};
    }
    return state;
  };

  if (changing || phone === null) {
    return (
      <div className="space-y-3">
        <ActionForm action={save} submit={c.captureSubmit} pending={c.captureSubmit}>
          {(state) => (
            <>
              <NextField next={next} />
              <Field
                name="phone"
                type="tel"
                autoComplete="tel"
                label={c.captureLabel}
                state={state}
                required
              />
              {signsInWithPhone && (
                <p className="text-footnote text-text-dim">{c.signInPhoneChanges}</p>
              )}
            </>
          )}
        </ActionForm>
        {phone !== null && (
          <Button
            type="button"
            variant="plain"
            className="w-full"
            onClick={() => setChanging(false)}
          >
            {uiCopy.cancel}
          </Button>
        )}
      </div>
    );
  }
  return (
    <CodeStep
      // Another phone starts over: the code of the previous one is of no use.
      key={phone}
      phone={phone}
      alreadySent={alreadySent}
      waitSeconds={waitSeconds}
      next={next}
      onChange={() => setChanging(true)}
    />
  );
}

/** The state of "Enviar código" with the codes this screen sent. */
type SendState = PhoneCodeState & { sends: number };

function CodeStep({
  phone,
  alreadySent,
  waitSeconds,
  next,
  onChange,
}: {
  phone: string;
  alreadySent: boolean;
  waitSeconds: number;
  next: string | null;
  onChange: () => void;
}) {
  // `sends`: how many times this screen sent a code; each one restarts the
  // wait. It lives in the action's state so both change in the same render.
  const [state, send, sending] = useActionState<SendState, FormData>(
    async (prev, formData) => {
      const result = await sendPhoneCode(prev, formData);
      return result.sent
        ? { ...result, sends: prev.sends + 1 }
        : { error: result.error, waitSeconds: prev.waitSeconds, sends: prev.sends };
    },
    { sends: 0 },
  );
  const { sends } = state;
  const sent = alreadySent || sends > 0;
  const change = (
    <Button type="button" variant="plain" className="w-full" onClick={onChange}>
      {c.change}
    </Button>
  );

  if (!sent) {
    return (
      <div className="space-y-3">
        <form action={send} className="space-y-5">
          {state.error && <Notice tone="error">{state.error}</Notice>}
          <p className="text-callout text-text">{c.willSendTo(formatPhone(phone))}</p>
          <NextField next={next} />
          <Button type="submit" className="w-full" loading={sending}>
            {sending ? c.sending : c.send}
          </Button>
        </form>
        {change}
      </div>
    );
  }
  return (
    <div className="space-y-3">
      <p className="pb-2 text-callout text-text">{c.sentTo(formatPhone(phone))}</p>
      <ActionForm action={confirmPhoneCode} submit={c.submit} pending={c.pending}>
        {(codeState) => (
          <>
            <NextField next={next} />
            <Field
              name="code"
              label={c.codeLabel}
              state={codeState}
              inputMode="numeric"
              autoComplete="one-time-code"
              maxLength={7}
              required
              autoFocus
            />
          </>
        )}
      </ActionForm>
      <form action={send} className="space-y-3">
        {state.error && <Notice tone="error">{state.error}</Notice>}
        {/* Only after a second message: the first one is said above. */}
        {!state.error && sends > (alreadySent ? 0 : 1) && (
          <Notice tone="success">{c.resent}</Notice>
        )}
        <NextField next={next} />
        <ResendButton
          key={sends}
          waitSeconds={sends > 0 ? (state.waitSeconds ?? 0) : waitSeconds}
          pending={sending}
        />
      </form>
      {change}
    </div>
  );
}
