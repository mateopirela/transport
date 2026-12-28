import { mobileErrorCopy, mobileInviteCopy } from '@transport/shared';
import { act } from 'react';
import { create, type ReactTestInstance, type ReactTestRenderer } from 'react-test-renderer';
import { afterAll, afterEach, beforeAll, beforeEach, expect, it, vi } from 'vitest';

import InvitationScreen from '../app/invitacion/[token]';
import type { Area } from '../lib/routing';
import { ThemeProvider } from '../theme';

/*
 * A coordinator link opened by an account that has to confirm its phone first
 * (W4, D15-E4): the token is kept before leaving the link, or the screen
 * stays with it.
 */

const TOKEN = 'T'.repeat(43);
const replace = vi.fn();
const rememberInvitation = vi.fn();
let area: Area = 'phone';

const router = { replace };
const actions = { rememberInvitation, signOut: vi.fn() };
vi.mock('expo-router', () => ({
  useRouter: () => router,
  useLocalSearchParams: () => ({ token: TOKEN }),
}));
vi.mock('../lib/supabase', () => ({
  supabase: {
    rpc: async () => ({
      data: [
        {
          kind: 'coordinator',
          company_legal_name: 'Transportes Regios',
          business_unit_names: [],
          inviter_name: null,
          invitee_name: null,
          invitee_phone: null,
          expires_at: '2027-01-10T14:00:00Z',
        },
      ],
    }),
  },
}));
vi.mock('../providers/session', () => ({
  useSession: () => ({
    session: { user: { id: 'u1' } },
    profile: { role: 'coordinator', companyId: null },
    area,
    actions,
    refreshProfile: vi.fn(),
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
  area = 'phone';
  replace.mockReset();
  rememberInvitation.mockReset();
});
afterEach(() => {
  act(() => renderer?.unmount());
  renderer = undefined;
});

async function render(): Promise<ReactTestInstance> {
  const made = await act(async () =>
    create(
      <ThemeProvider>
        <InvitationScreen />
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

it('keeps the token and goes to confirm the phone', async () => {
  rememberInvitation.mockResolvedValue({ ok: true });
  await render();
  expect(rememberInvitation).toHaveBeenCalledWith(TOKEN);
  expect(replace).toHaveBeenCalledWith('/verify-phone');
});

it('stays on the link while the token cannot be kept, and tries again', async () => {
  rememberInvitation.mockResolvedValueOnce({ ok: false, error: 'unknown' });
  const root = await render();
  expect(replace).not.toHaveBeenCalled();
  expect(texts(root)).toContain(mobileErrorCopy.unknown);
  rememberInvitation.mockResolvedValueOnce({ ok: true });
  const retry = root.find(
    (n) => typeof n.type === 'string' && n.props.accessibilityRole === 'button',
  );
  await act(async () => retry.props.onPress());
  expect(replace).toHaveBeenCalledWith('/verify-phone');
});

it('offers to join once the phone is confirmed', async () => {
  area = 'join';
  expect(texts(await render())).toContain(mobileInviteCopy.coordinatorJoin);
  expect(rememberInvitation).not.toHaveBeenCalled();
});
