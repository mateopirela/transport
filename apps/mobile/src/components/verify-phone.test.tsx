import {
  appPhoneCopy,
  palette,
  phoneVerificationCopy as copy,
  RESEND_COOLDOWN_SECONDS,
  type PhoneVerificationStep,
} from '@transport/shared';
import { act } from 'react';
import { create, type ReactTestInstance, type ReactTestRenderer } from 'react-test-renderer';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

import VerifyPhone from '../app/verify-phone';
import { ThemeProvider } from '../theme';

/*
 * The phone by SMS before the panel (W4, D15-E4): asking for the code,
 * writing it, the wait before another one, and changing the phone.
 */

const sendPhoneCode = vi.fn();
const verifyPhoneCode = vi.fn();
const savePhone = vi.fn();
const refreshProfile = vi.fn(async () => undefined);
let phone: string | null = null;
let phoneStep: PhoneVerificationStep = 'confirm';
let email = 'ana@fletes.mx';

vi.mock('../providers/session', () => ({
  useSession: () => ({
    session: { user: { id: 'u1', email } },
    profile: { phone, phoneStep },
    actions: { sendPhoneCode, verifyPhoneCode, savePhone, signOut: vi.fn() },
    refreshProfile,
  }),
}));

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

beforeEach(() => {
  vi.useFakeTimers();
  for (const mock of [sendPhoneCode, verifyPhoneCode, savePhone]) {
    mock.mockReset();
    mock.mockResolvedValue({ ok: true });
  }
  refreshProfile.mockClear();
  phone = '+528110000002';
  phoneStep = 'confirm';
  email = 'ana@fletes.mx';
});
afterEach(() => {
  act(() => renderer?.unmount());
  renderer = undefined;
  vi.useRealTimers();
});

async function render(): Promise<ReactTestInstance> {
  const made = await act(async () =>
    create(
      <ThemeProvider>
        <VerifyPhone />
      </ThemeProvider>,
    ),
  );
  renderer = made;
  return made.root;
}

const texts = (root: ReactTestInstance) =>
  root
    .findAll((n) => String(n.type) === 'Text')
    .flatMap((n) => n.children.filter((c): c is string => typeof c === 'string'));
const buttons = (root: ReactTestInstance) =>
  root.findAll((n) => typeof n.type === 'string' && n.props.accessibilityRole === 'button');
const button = (root: ReactTestInstance, label: string) =>
  buttons(root).find((n) => texts(n).includes(label));
const input = (root: ReactTestInstance, label: string) =>
  root.find((n) => String(n.type) === 'TextInput' && n.props.accessibilityLabel === label);
const press = (root: ReactTestInstance, label: string) =>
  act(async () => (button(root, label) as ReactTestInstance).props.onPress());
const write = (root: ReactTestInstance, label: string, text: string) =>
  act(async () => input(root, label).props.onChangeText(text));
/** The labels of the filled buttons: one primary per screen. */
const primaries = (root: ReactTestInstance) =>
  buttons(root)
    .filter((n) =>
      [n.props.style].flat(Infinity).some((s) => s?.backgroundColor === palette.light.accent),
    )
    .flatMap(texts);

describe('confirming the phone', () => {
  it('asks for the code, then confirms it and loads the profile again', async () => {
    const root = await render();
    expect(texts(root)).toContain(copy.willSendTo('81 1000 0002'));
    expect(primaries(root)).toEqual([copy.send]);
    await press(root, copy.send);
    expect(sendPhoneCode).toHaveBeenCalledWith('+528110000002');
    expect(texts(root)).toContain(copy.sentTo('81 1000 0002'));
    expect(primaries(root)).toEqual([copy.submit]);
    expect(input(root, copy.codeLabel).props).toMatchObject({
      textContentType: 'oneTimeCode',
      keyboardType: 'number-pad',
    });
    await write(root, copy.codeLabel, '123 456');
    await press(root, copy.submit);
    expect(verifyPhoneCode).toHaveBeenCalledWith('+528110000002', '123456');
    expect(refreshProfile).toHaveBeenCalledTimes(1);
  });

  it('puts an incomplete and a wrong code on the field', async () => {
    const root = await render();
    await press(root, copy.send);
    await write(root, copy.codeLabel, '123');
    await press(root, copy.submit);
    expect(verifyPhoneCode).not.toHaveBeenCalled();
    expect(texts(root)).toContain(copy.codeInvalid);
    verifyPhoneCode.mockResolvedValue({ ok: false, error: 'code_rejected' });
    await write(root, copy.codeLabel, '000000');
    await press(root, copy.submit);
    expect(texts(root)).toContain(copy.errors.code_rejected);
    expect(input(root, copy.codeLabel).props.value).toBe('000000');
    expect(refreshProfile).not.toHaveBeenCalled();
  });

  it('waits before offering another code', async () => {
    const root = await render();
    await press(root, copy.send);
    expect(button(root, copy.resend)).toBeUndefined();
    expect(texts(root)).toContain(copy.resendIn(RESEND_COOLDOWN_SECONDS));
    await act(async () => vi.advanceTimersByTime(1000));
    expect(texts(root)).toContain(copy.resendIn(RESEND_COOLDOWN_SECONDS - 1));
    await act(async () => vi.advanceTimersByTime(RESEND_COOLDOWN_SECONDS * 1000));
    await press(root, copy.resend);
    expect(sendPhoneCode).toHaveBeenCalledTimes(2);
    expect(texts(root)).toContain(copy.resent);
    expect(texts(root)).toContain(copy.resendIn(RESEND_COOLDOWN_SECONDS));
  });

  it('lets a code already on the phone be written after too many were asked for', async () => {
    sendPhoneCode.mockResolvedValue({ ok: false, error: 'rate_limited' });
    const root = await render();
    await press(root, copy.send);
    expect(texts(root)).toContain(copy.errors.rate_limited);
    expect(texts(root)).toContain(copy.willSendTo('81 1000 0002'));
    await write(root, copy.codeLabel, '123456');
    verifyPhoneCode.mockResolvedValueOnce({ ok: false, error: 'code_rejected' });
    await press(root, copy.submit);
    expect(verifyPhoneCode).toHaveBeenCalledWith('+528110000002', '123456');
    // A wrong one keeps the field, with its error, to write it again.
    expect(texts(root)).toContain(copy.errors.code_rejected);
    expect(input(root, copy.codeLabel).props.value).toBe('123456');
    await press(root, copy.submit);
    expect(refreshProfile).toHaveBeenCalledTimes(1);
  });

  it('says when another account has the phone, and changes it', async () => {
    sendPhoneCode.mockResolvedValue({ ok: false, error: 'phone_taken' });
    const root = await render();
    await press(root, copy.send);
    expect(texts(root)).toContain(copy.errors.phone_taken);
    await press(root, copy.change);
    expect(primaries(root)).toEqual([copy.captureSubmit]);
    expect(texts(root)).not.toContain(copy.signInPhoneChanges);
    refreshProfile.mockImplementationOnce(async () => {
      phone = '+528110000099';
      return undefined;
    });
    await write(root, copy.captureLabel, '81 1000 0099');
    await press(root, copy.captureSubmit);
    expect(savePhone).toHaveBeenCalledWith('u1', '+528110000099');
    // The new phone starts over: no code sent to it yet.
    expect(texts(root)).toContain(copy.willSendTo('81 1000 0099'));
    expect(primaries(root)).toEqual([copy.send]);
  });

  it('can go back from changing it', async () => {
    const root = await render();
    await press(root, copy.change);
    await press(root, appPhoneCopy.keepCurrent);
    expect(primaries(root)).toEqual([copy.send]);
    expect(savePhone).not.toHaveBeenCalled();
  });
});

describe('an account without a phone', () => {
  it('writes it first, with nothing to go back to', async () => {
    phone = null;
    phoneStep = 'capture';
    const root = await render();
    expect(texts(root)).toContain(copy.captureTitle);
    expect(button(root, appPhoneCopy.keepCurrent)).toBeUndefined();
    await write(root, copy.captureLabel, '123');
    await press(root, copy.captureSubmit);
    expect(savePhone).not.toHaveBeenCalled();
    expect(root.findAll((n) => n.props.accessibilityRole === 'alert').length).toBeGreaterThan(0);
  });

  it('tells an operator without an email that they will sign in with the new phone', async () => {
    email = '528110000013@tel.transport.invalid';
    phoneStep = 'capture';
    expect(texts(await render())).toContain(copy.signInPhoneChanges);
  });
});
