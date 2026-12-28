import { carrierTripsCopy, loadMatchingCopy, type AssignableUnit } from '@transport/shared';
import { act } from 'react';
import { create, type ReactTestInstance, type ReactTestRenderer } from 'react-test-renderer';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

import type { AssignmentOptions } from '../lib/carrier-trips-api';
import type { Supabase } from '../lib/supabase';
import { ThemeProvider } from '../theme';
import { useTripAssignment } from './trip-assign-form';
import { Button } from './ui';

/*
 * The unit of a trip matches the load (Y4): one known not to match says why
 * and is not sent; one the server refuses leaves the choice as it was.
 */

const assignTrip = vi.hoisted(() => vi.fn());
vi.mock('../lib/carrier-trips-api', () => ({ assignTrip }));

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const consoleError = console.error;
beforeAll(() => {
  vi.spyOn(console, 'error').mockImplementation((...args: unknown[]) => {
    if (String(args[0]).includes('react-test-renderer is deprecated')) return;
    consoleError(...args);
  });
});
afterAll(() => vi.restoreAllMocks());

let renderer: ReactTestRenderer | undefined;
const onAssigned = vi.fn(async () => undefined);
beforeEach(() => {
  assignTrip.mockReset();
  assignTrip.mockResolvedValue(undefined);
  onAssigned.mockClear();
});
afterEach(() => {
  act(() => renderer?.unmount());
  renderer = undefined;
});

const copy = carrierTripsCopy.assign;
const { assign } = loadMatchingCopy;

const unit = (id: string, name: string, over: Partial<AssignableUnit> = {}) => ({
  id,
  name,
  kind: 'trailer' as const,
  unitType: 'dry_van' as const,
  expiredDocuments: false,
  documentIssue: null,
  conflicts: null,
  currentOperatorId: null,
  otherTrips: 0,
  ...over,
});

const PEDRO: AssignmentOptions['operators'][number] = {
  id: 'pedro',
  name: 'Pedro López',
  hasAccount: true,
  licenseType: 'E',
  licenseCurrent: true,
  documentIssue: null,
  otherTrips: 0,
};
const FLATBED = unit('flatbed', 'PL-01', { conflicts: ['body', 'length'] });
const VAN = unit('van', 'CS53-01');

/** The section, with the action the screen puts in its bottom bar. */
function Form({
  units,
  current = { vehicleId: null, operatorId: null },
}: {
  units: AssignmentOptions['units'];
  current?: { vehicleId: string | null; operatorId: string | null };
}) {
  const form = useTripAssignment({
    client: {} as Supabase,
    tripId: 'trip',
    status: 'pending_assignment',
    loadUnitType: 'dry_van',
    loadRequirements: [],
    current,
    options: {
      units,
      operators: [PEDRO],
      offeredUnitId: null,
      licensePairs: { B: ['trailer'], C: [], E: ['trailer'] },
    },
    onAssigned,
  });
  return (
    <>
      {form.section}
      {form.action ? <Button {...form.action} /> : null}
    </>
  );
}

const tree = (units: AssignmentOptions['units']) => (
  <ThemeProvider>
    <Form units={units} />
  </ThemeProvider>
);
async function render(units: AssignmentOptions['units']): Promise<ReactTestInstance> {
  const made = await act(async () => create(tree(units)));
  renderer = made;
  return made.root;
}

const texts = (root: ReactTestInstance) =>
  root
    .findAll((n) => String(n.type) === 'Text')
    .flatMap((n) => n.children.filter((c): c is string => typeof c === 'string'));
const pressable = (root: ReactTestInstance, label: string) =>
  root.findAll((n) => String(n.type) === 'Pressable' && texts(n).includes(label))[0];
const press = (root: ReactTestInstance, label: string) =>
  act(async () => (pressable(root, label) as ReactTestInstance).props.onPress());

const blocked = (root: ReactTestInstance) => pressable(root, copy.submit)?.props.disabled;

const flatbedLabel = `PL-01 · ${assign.tag(['body', 'length'])}`;

describe('the unit of a trip and what its load asks', () => {
  it('marks the unit that does not match, says why and does not let it through', async () => {
    const root = await render([FLATBED, VAN]);
    expect(pressable(root, 'CS53-01')).toBeDefined();
    await press(root, flatbedLabel);
    expect(texts(root)).toContain(assign.refused(['body', 'length']));
    expect(blocked(root)).toBe(true);
    await press(root, 'CS53-01');
    expect(texts(root)).not.toContain(assign.refused(['body', 'length']));
    expect(blocked(root)).toBe(false);
  });

  it('does not start from the only unit when it does not match, and says that none does', async () => {
    const root = await render([FLATBED]);
    expect(texts(root)).toContain(assign.noneFits);
    expect(texts(root)).not.toContain(assign.refused(['body', 'length']));
    expect(blocked(root)).toBe(true);
  });

  it('keeps the choice when the server refuses it, says why once and reads the units again', async () => {
    assignTrip.mockRejectedValue({
      code: '22023',
      message: 'vehicle not found: it does not match the load (length)',
    });
    const root = await render([VAN, unit('other', 'CS53-02')]);
    await press(root, 'CS53-01');
    await press(root, copy.submit);
    await press(root, copy.confirm);
    expect(assignTrip.mock.calls[0]?.slice(1)).toEqual(['trip', 'van', 'pedro']);
    const refused = assign.refused(['length']);
    expect(texts(root)).toContain(refused);
    expect(onAssigned).toHaveBeenCalledTimes(1);

    // The trip came back with the unit marked: still the chosen one, one message.
    await act(async () =>
      renderer?.update(tree([{ ...VAN, conflicts: ['length'] }, unit('other', 'CS53-02')])),
    );
    expect(texts(root).filter((text) => text === refused)).toHaveLength(1);
    const chosen = pressable(root, `CS53-01 · ${assign.tag(['length'])}`);
    expect(chosen?.props.accessibilityState).toMatchObject({ checked: true });
    expect(blocked(root)).toBe(true);

    // It was said of that unit: with another one it is gone.
    await press(root, 'CS53-02');
    expect(texts(root)).not.toContain(refused);
    expect(blocked(root)).toBe(false);
  });

  it('does not say of one unit what the server refused of another', async () => {
    let refuse: (reason: unknown) => void = () => undefined;
    assignTrip.mockReturnValue(new Promise((_, reject) => (refuse = reject)));
    const root = await render([VAN, unit('other', 'CS53-02')]);
    await press(root, 'CS53-01');
    await press(root, copy.submit);
    await press(root, copy.confirm);
    // Changed while the server answers.
    await press(root, 'CS53-02');
    await act(async () =>
      refuse({ code: '22023', message: 'vehicle not found: it does not match the load (length)' }),
    );
    expect(texts(root)).not.toContain(assign.refused(['length']));
    expect(blocked(root)).toBe(false);
  });
});
