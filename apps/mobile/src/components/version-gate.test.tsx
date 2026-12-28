import { appUpdateCopy as c } from '@transport/shared';
import { act, type ComponentProps } from 'react';
import { create, type ReactTestRenderer } from 'react-test-renderer';
import { AppState, Linking } from 'react-native';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

import { VERSION_CHECK_INTERVAL_MS } from '../lib/app-version';
import { ThemeProvider } from '../theme';
import { VersionGate } from './version-gate';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const consoleError = console.error;
beforeAll(() => {
  vi.spyOn(console, 'error').mockImplementation((...args: unknown[]) => {
    if (String(args[0]).includes('react-test-renderer is deprecated')) return;
    consoleError(...args);
  });
});
afterAll(() => vi.restoreAllMocks());

const url = 'https://testflight.apple.com/join/AbC123';
let answer: () => Promise<{ data: unknown; error: unknown }>;
const rpc = vi.fn(() => ({ abortSignal: () => answer() }));
const client = { rpc } as unknown as ComponentProps<typeof VersionGate>['client'];

let renderer: ReactTestRenderer | undefined;
let appState: ((state: string) => void) | undefined;

beforeEach(() => {
  vi.useFakeTimers();
  rpc.mockClear();
  vi.spyOn(AppState, 'addEventListener').mockImplementation(((
    _type: string,
    listener: (state: string) => void,
  ) => {
    appState = listener;
    return { remove: () => undefined };
  }) as unknown as typeof AppState.addEventListener);
});
afterEach(() => {
  act(() => renderer?.unmount());
  renderer = undefined;
  vi.useRealTimers();
});

const requires =
  (minVersion: string | null, updateUrl: string | null = null) =>
  () =>
    Promise.resolve({ data: { minVersion, updateUrl }, error: null });

/** The app at 0.1.0 (test/stubs/constants.ts) behind the gate; its text once it settles. */
async function open(): Promise<string> {
  await act(async () => {
    renderer = create(
      <ThemeProvider>
        <VersionGate client={client}>PANTALLAS</VersionGate>
      </ThemeProvider>,
    );
    await vi.advanceTimersByTimeAsync(0);
  });
  return shown();
}
const shown = () => JSON.stringify(renderer?.toJSON());
const button = (label: string) =>
  renderer?.root.findAll(
    (node) =>
      (node.type as unknown) === 'Pressable' &&
      node.findAll((n) => (n.type as unknown) === 'Text' && n.props.children === label).length > 0,
  )[0];
const press = (label: string) => settle(() => (button(label)?.props.onPress as () => void)());
const settle = (run: () => void) =>
  act(async () => {
    run();
    await vi.advanceTimersByTimeAsync(0);
  });

describe('VersionGate (AWS17)', () => {
  it('shows the app with a version that is new enough', async () => {
    answer = requires('0.1.0');
    expect(await open()).toContain('PANTALLAS');
  });

  it('replaces the whole app with the update when the version is older', async () => {
    answer = requires('0.2.0', url);
    const text = await open();
    expect(text).not.toContain('PANTALLAS');
    expect(text).toContain(c.title);
    expect(text).toContain(c.version('0.1.0', '0.2.0'));
    const openURL = vi.spyOn(Linking, 'openURL');
    await press(c.update);
    expect(openURL).toHaveBeenCalledWith(url);
  });

  it('says where to look when there is no link or it does not open', async () => {
    answer = requires('0.2.0');
    expect(await open()).toContain(c.noLink.ios);
    expect(button(c.update)).toBeUndefined();
    act(() => renderer?.unmount());

    answer = requires('0.2.0', url);
    expect(await open()).not.toContain(c.noLink.ios);
    vi.spyOn(Linking, 'openURL').mockRejectedValueOnce(new Error('no handler'));
    await press(c.update);
    expect(shown()).toContain(c.noLink.ios);
  });

  it('keeps the app open without an answer, and the block once it is known', async () => {
    answer = () => Promise.reject(new Error('offline'));
    expect(await open()).toContain('PANTALLAS');
    // Without an answer it asks again as soon as the app comes back.
    answer = requires('0.2.0');
    await settle(() => appState?.('active'));
    expect(shown()).not.toContain('PANTALLAS');
    answer = () => Promise.reject(new Error('offline'));
    await press(c.retry);
    expect(shown()).not.toContain('PANTALLAS');
    // The minimum was set by mistake and removed: the app opens again.
    answer = requires(null);
    await press(c.retry);
    expect(shown()).toContain('PANTALLAS');
  });

  it('asks again while it stays open, not on every return', async () => {
    answer = requires(null);
    await open();
    await settle(() => appState?.('active'));
    expect(rpc).toHaveBeenCalledTimes(1);
    answer = requires('0.2.0');
    await act(() => vi.advanceTimersByTimeAsync(VERSION_CHECK_INTERVAL_MS));
    expect(rpc).toHaveBeenCalledTimes(2);
    expect(shown()).not.toContain('PANTALLAS');
  });
});
