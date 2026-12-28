import { authCopy, validationMessages } from '@transport/shared';
import { act, type ReactElement } from 'react';
import { create, type ReactTestInstance, type ReactTestRenderer } from 'react-test-renderer';
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';

import { BusinessUnitNamesField, businessUnitNameErrors } from './business-unit-names';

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
afterEach(() => {
  act(() => renderer?.unmount());
  renderer = undefined;
});

async function render(element: ReactElement): Promise<ReactTestInstance> {
  const made = await act(async () => create(element));
  renderer = made;
  return made.root;
}

const copy = authCopy.businessUnits;
const is = (node: ReactTestInstance, name: string) => node.type === name;
const texts = (root: ReactTestInstance) =>
  root
    .findAll((n) => is(n, 'Text'))
    .flatMap((n) => n.children.filter((c) => typeof c === 'string'));
const button = (root: ReactTestInstance, label: string) =>
  root.find(
    (n) =>
      is(n, 'Pressable') &&
      n.findAll((t) => is(t, 'Text') && t.children.includes(label)).length > 0,
  );
const inputs = (root: ReactTestInstance) => root.findAll((n) => is(n, 'TextInput'));

describe('businessUnitNameErrors (D19-E1)', () => {
  it('has nothing to say about an empty list, empty rows or different names', () => {
    for (const names of [[], ['', '  '], ['Corredor Norte', 'Bajío', '']]) {
      expect(businessUnitNameErrors(names)).toEqual({ rows: {}, list: null });
    }
  });

  it('points at the row that repeats a name, case and spaces aside', () => {
    expect(businessUnitNameErrors(['Bajío', 'Norte', ' bajío '])).toEqual({
      rows: { 2: validationMessages.businessUnitDuplicate },
      list: null,
    });
  });

  it('points at a name that is too long', () => {
    expect(businessUnitNameErrors(['x'.repeat(81)]).rows[0]).toBe(validationMessages.tooLong(80));
  });

  it('says it about the whole list when there are too many', () => {
    const names = Array.from({ length: 11 }, (_, i) => `Unidad ${i + 1}`);
    expect(businessUnitNameErrors(names)).toEqual({
      rows: {},
      list: validationMessages.businessUnitsTooMany(10),
    });
  });
});

describe('BusinessUnitNamesField', () => {
  it('is optional: no field until the person adds one, and says it can wait', async () => {
    const onChange = vi.fn();
    const root = await render(<BusinessUnitNamesField names={[]} onChange={onChange} />);
    expect(inputs(root)).toHaveLength(0);
    expect(texts(root)).toEqual(expect.arrayContaining([copy.label, copy.hint]));
    act(() => button(root, copy.add).props.onPress());
    expect(onChange).toHaveBeenCalledWith(['']);
  });

  it('names each field by its position and edits or removes that row only', async () => {
    const onChange = vi.fn();
    const root = await render(
      <BusinessUnitNamesField names={['Corredor Norte', 'Bajío']} onChange={onChange} />,
    );
    expect(inputs(root).map((i) => i.props.accessibilityLabel)).toEqual([
      copy.nameLabel(1),
      copy.nameLabel(2),
    ]);
    act(() => inputs(root)[1]?.props.onChangeText('Occidente'));
    expect(onChange).toHaveBeenLastCalledWith(['Corredor Norte', 'Occidente']);
    act(() => button(root, copy.remove(1)).props.onPress());
    expect(onChange).toHaveBeenLastCalledWith(['Bajío']);
  });

  it('puts the error on the row that has it once the form said the list is wrong', async () => {
    const root = await render(
      <BusinessUnitNamesField
        names={['Bajío', 'bajío']}
        onChange={() => undefined}
        error={validationMessages.businessUnitDuplicate}
      />,
    );
    // Once, under its row: not again under the list.
    expect(texts(root).filter((t) => t === validationMessages.businessUnitDuplicate)).toHaveLength(
      1,
    );
  });

  it('says an error about the whole list under it', async () => {
    const names = Array.from({ length: 11 }, (_, i) => `Unidad ${i + 1}`);
    const root = await render(
      <BusinessUnitNamesField
        names={names}
        onChange={() => undefined}
        error={validationMessages.businessUnitsTooMany(10)}
      />,
    );
    expect(texts(root)).toContain(validationMessages.businessUnitsTooMany(10));
  });
});
