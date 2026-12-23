import { ratingsCopy, type RatingOption, type RatingQuestion } from '@transport/shared';
import { act, type ReactElement } from 'react';
import { create, type ReactTestInstance, type ReactTestRenderer } from 'react-test-renderer';
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';

import type { Supabase } from '../lib/supabase';
import { RatingSection } from './rating-section';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

// react-test-renderer warns that it is deprecated on every render; nothing else is silenced.
const consoleError = console.error;
beforeAll(() => {
  vi.spyOn(console, 'error').mockImplementation((...args: unknown[]) => {
    if (String(args[0]).includes('react-test-renderer is deprecated')) return;
    consoleError(...args);
  });
});
afterAll(() => vi.restoreAllMocks());

let renderer: ReactTestRenderer | undefined;

async function render(element: ReactElement): Promise<ReactTestInstance> {
  const made = await act(async () => create(element));
  renderer = made;
  return made.root;
}

afterEach(() => {
  act(() => renderer?.unmount());
  renderer = undefined;
});

const TRIP = '5eed0008-0000-4000-8000-000000000003';
const ANDREA = '5eed0001-0000-4000-8000-000000000011';
const HECTOR = '5eed0001-0000-4000-8000-000000000012';

const option = (id: string, name: string, given: RatingOption['given'] = null): RatingOption => ({
  subject: 'coordinator',
  subjectId: id,
  subjectName: name,
  given,
  canRate: given === null,
});
const question = (...options: RatingOption[]): RatingQuestion => ({
  subject: 'coordinator',
  options,
});

const reads = (root: ReactTestInstance, text: string) =>
  root.findAll((n) => String(n.type) === 'Text' && n.children.includes(text)).length > 0;

async function press(root: ReactTestInstance, match: (props: Record<string, unknown>) => boolean) {
  const target = root.findAll((n) => typeof n.props.onPress === 'function' && match(n.props))[0];
  if (!target) throw new Error('Nothing to press');
  await act(async () => {
    await (target.props.onPress as () => unknown)();
  });
}
const send = (root: ReactTestInstance) =>
  press(
    root,
    (p) => p.label === ratingsCopy.form.send || p.accessibilityLabel === ratingsCopy.form.send,
  );

function client(error: unknown = null) {
  const rpc = vi.fn(() => Promise.resolve({ data: null, error }));
  return { rpc, supabase: { rpc } as unknown as Supabase };
}

describe('RatingSection', () => {
  it('says who will read it and asks for the stars before sending', async () => {
    const { rpc, supabase } = client();
    const root = await render(
      <RatingSection
        client={supabase}
        tripId={TRIP}
        question={question(option(ANDREA, 'Andrea Cavazos'))}
        onRated={vi.fn()}
      />,
    );
    expect(reads(root, ratingsCopy.form.question.coordinator('Andrea Cavazos'))).toBe(true);
    expect(reads(root, `${ratingsCopy.form.audience.coordinator} ${ratingsCopy.form.final}`)).toBe(
      true,
    );
    await send(root);
    expect(rpc).not.toHaveBeenCalled();
    expect(reads(root, ratingsCopy.errors.chooseStars)).toBe(true);
  });

  it('sends the stars of the only person and asks the screen to read again', async () => {
    const { rpc, supabase } = client();
    const onRated = vi.fn(() => Promise.resolve());
    const root = await render(
      <RatingSection
        client={supabase}
        tripId={TRIP}
        question={question(option(ANDREA, 'Andrea Cavazos'))}
        onRated={onRated}
      />,
    );
    await press(root, (p) => p.testID === 'star-4');
    await send(root);
    expect(rpc).toHaveBeenCalledWith(
      'rate_trip',
      expect.objectContaining({
        p_trip_id: TRIP,
        p_subject: 'coordinator',
        p_subject_id: ANDREA,
        p_stars: 4,
      }),
    );
    expect(onRated).toHaveBeenCalledOnce();
  });

  it('with several coordinators, asks which one', async () => {
    const { rpc, supabase } = client();
    const root = await render(
      <RatingSection
        client={supabase}
        tripId={TRIP}
        question={question(option(ANDREA, 'Andrea Cavazos'), option(HECTOR, 'Héctor Ibarra'))}
        onRated={vi.fn()}
      />,
    );
    await press(root, (p) => p.testID === 'star-5');
    await send(root);
    expect(rpc).not.toHaveBeenCalled();
    expect(reads(root, ratingsCopy.errors.choosePerson)).toBe(true);
  });

  it('explains a second rating and keeps the server text out', async () => {
    const { supabase } = client({
      code: '55000',
      details: 'rating_already_given',
      message: 'raw server text',
    });
    const onRated = vi.fn();
    const root = await render(
      <RatingSection
        client={supabase}
        tripId={TRIP}
        question={question(option(ANDREA, 'Andrea Cavazos'))}
        onRated={onRated}
      />,
    );
    await press(root, (p) => p.testID === 'star-1');
    await send(root);
    expect(reads(root, ratingsCopy.errors.alreadyRated)).toBe(true);
    expect(reads(root, 'raw server text')).toBe(false);
    expect(onRated).not.toHaveBeenCalled();
  });

  it('once rated, shows what was sent and no form', async () => {
    const { supabase } = client();
    const root = await render(
      <RatingSection
        client={supabase}
        tripId={TRIP}
        question={question(
          option(ANDREA, 'Andrea Cavazos', {
            stars: 3,
            comment: 'Avisó tarde.',
            at: '2026-12-20T12:00:00Z',
          }),
        )}
        onRated={vi.fn()}
      />,
    );
    expect(reads(root, 'Avisó tarde.')).toBe(true);
    expect(root.findAll((n) => n.props.testID === 'star-1')).toHaveLength(0);
  });
});
