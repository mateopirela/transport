/**
 * The operator's bar in transit (Y3), on the real screen of the trip
 * (app/(operator)/trip.tsx) with its data, its queues and the phone mocked:
 * when it shows, where each entry leads and what it says while the trip
 * cannot be finished.
 */
import {
  internalChatCopy,
  operatorEvidenceCopy,
  operatorNextStepCopy,
  operatorStepActionLabels,
  operatorStepConfirmLabels,
  operatorTripCopy,
  onboardingStepsCopy,
  palette,
  shape,
  transitBarCopy as copy,
  TRIP_STATUSES,
  type TripStatus,
} from '@transport/shared';
import { act } from 'react';
import { create, type ReactTestInstance, type ReactTestRenderer } from 'react-test-renderer';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

import { resetSheetCalls, sheetCalls } from '../../test/stubs/bottom-sheet';
import type { OperatorTrip } from '../lib/trip-api';
import type { QueuedAction } from '../lib/trip-queue';
import { spacing, tabBar } from '../theme';
import { TabScreens, tabBarBottom } from './ui';

const mocks = vi.hoisted(() => ({
  push: vi.fn(),
  scrollTo: vi.fn(),
  enqueue: vi.fn(async () => true),
  position: vi.fn(),
  unread: vi.fn(async () => 0),
  area: 'operator' as 'operator' | 'carrier',
  trip: null as unknown,
  pending: [] as unknown[],
}));

vi.mock('expo-router', async () => {
  const { useEffect } = await import('react');
  return {
    useRouter: () => ({ push: mocks.push }),
    useLocalSearchParams: () => ({}),
    useFocusEffect: (effect: () => void) => useEffect(effect, [effect]),
  };
});
vi.mock('expo-crypto', () => ({ randomUUID: () => 'action-1' }));
vi.mock('expo-linking', () => ({ openURL: vi.fn() }));
vi.mock('../providers/session', () => ({
  useSession: () => ({ area: mocks.area, session: { user: { id: 'u1' } }, profile: null }),
}));
vi.mock('../lib/supabase', () => ({ supabase: {} }));
vi.mock('../lib/connection', () => ({
  knownOffline: async () => false,
  onReconnect: () => () => undefined,
}));
vi.mock('../lib/location', () => ({ currentPosition: mocks.position }));
vi.mock('../lib/use-trip-tracking', () => ({
  useTripTracking: () => ({ decision: 'track', unavailable: false, queuedPoints: 0 }),
}));
vi.mock('../lib/internal-chat-api', () => ({
  internalUnread: mocks.unread,
  UNREAD_REFRESH_MS: 30_000,
}));
vi.mock('../lib/trip-api', () => ({
  loadOperatorTrip: async () => mocks.trip,
  acknowledgeTripRoute: vi.fn(),
  operatorTripDocumentUrl: vi.fn(),
}));
vi.mock('../lib/trip-link-api', () => ({ loadLinkedTrip: vi.fn() }));
vi.mock('../lib/trip-sync', () => ({
  useTripQueue: () => ({
    ready: true,
    pending: mocks.pending,
    sent: [],
    rejected: [],
    rejectedReasons: {},
    syncCount: 0,
  }),
  enqueueTripAction: mocks.enqueue,
  flushTripQueue: vi.fn(async () => undefined),
  dismissRejected: vi.fn(),
  keepLoadedTrip: async () => true,
  readTripSnapshot: async () => undefined,
  startTripLoad: () => 1,
}));
vi.mock('../lib/evidence-sync', () => ({
  useEvidenceQueue: () => ({ ready: true, pending: [], sent: [], rejected: [], syncCount: 0 }),
  enqueuePhoto: vi.fn(),
  flushEvidenceQueue: vi.fn(async () => undefined),
  dismissRejectedPhotos: vi.fn(),
}));
vi.mock('../lib/evidence-api', () => ({
  capturePhoto: vi.fn(),
  photoUri: () => null,
  resumePhoto: async () => undefined,
}));
vi.mock('./route-deviation', () => ({
  RouteDeviationNotice: () => null,
  useOpenRouteDeviation: () => null,
  useRoadPathRequest: () => undefined,
}));
vi.mock('./assigned-route', () => ({
  AssignedRouteSection: () => null,
  RouteAckSheet: () => null,
}));
vi.mock('./operator-documents-notice', () => ({ OperatorDocumentsNotice: () => null }));
vi.mock('./precise-location-banner', () => ({ PreciseLocationBanner: () => null }));
vi.mock('./tracking-banner', () => ({ TrackingBanner: () => null }));
vi.mock('./help-cell', () => ({ HelpCell: () => null }));

const { default: TripScreen } = await import('../app/(operator)/trip');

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
function unmount() {
  act(() => renderer?.unmount());
  renderer = undefined;
}
beforeEach(() => {
  mocks.area = 'operator';
  mocks.pending = [];
  mocks.position.mockResolvedValue({ ok: true, position: { lat: 20, lng: -103, accuracyM: 5 } });
});
afterEach(() => {
  unmount();
  resetSheetCalls();
  vi.clearAllMocks();
});

const photo = (stage: 'pickup' | 'delivery', n: number) => ({
  id: `${stage}-${n}`,
  stage,
  incident_id: null,
  storage_path: `trip-1/${stage}/${n}.jpg`,
  captured_at: '2026-11-13T21:00:00Z',
});

function tripAt(status: TripStatus, deliveryPhotos = 0): OperatorTrip {
  return {
    id: 'trip-1',
    status,
    estimatedUnloadEndAt: null,
    load: {
      origin_address: 'Av. Santa Rosa 300',
      origin_city: 'Apodaca',
      origin_state: 'Nuevo León',
      origin_lat: 25.77,
      origin_lng: -100.17,
      destination_address: 'Calle 2 No. 1250',
      destination_city: 'Guadalajara',
      destination_state: 'Jalisco',
      destination_lat: 20.63,
      destination_lng: -103.36,
      pickup_window_start: '2026-11-12T20:00:00Z',
      pickup_window_end: '2026-11-13T02:00:00Z',
      delivery_window_start: '2026-11-13T20:00:00Z',
      delivery_window_end: '2026-11-14T04:00:00Z',
      cargo_type: 'palletized',
      description: 'Película estirable en tarimas',
      weight_kg: 6500,
      special_requirements: [],
      notes: null,
    },
    vehiclePlate: null,
    events: [],
    incidents: [],
    evidence: [
      photo('pickup', 1),
      photo('pickup', 2),
      ...Array.from({ length: deliveryPhotos }, (_, n) => photo('delivery', n)),
    ],
    evidenceMinimums: { pickup: 2, delivery: 2 },
    documents: [
      {
        id: 'd1',
        kind: 'carta_porte',
        storage_path: 'trip-1/d1.pdf',
        file_name: 'carta-porte.pdf',
        created_at: '2026-11-12T18:00:00Z',
      },
    ],
  };
}

async function open(status: TripStatus, deliveryPhotos = 0): Promise<ReactTestInstance> {
  mocks.trip = tripAt(status, deliveryPhotos);
  renderer = await act(async () =>
    create(
      <TabScreens>
        <TripScreen />
      </TabScreens>,
      { createNodeMock: () => ({ scrollTo: mocks.scrollTo }) },
    ),
  );
  return renderer.root;
}

const isHost = (n: ReactTestInstance) => typeof n.type === 'string';
const isType = (n: ReactTestInstance, type: string) => n.type === type;
const styleOf = (n: ReactTestInstance): Record<string, unknown> =>
  [n.props.style]
    .flat(Infinity)
    .reduce<Record<string, unknown>>((all, s) => (s ? { ...all, ...s } : all), {});
const textOf = (n: ReactTestInstance): string =>
  n
    .findAll((t) => isType(t, 'Text'))
    .flatMap((t) => t.children.filter((c) => typeof c === 'string'))
    .join(' ');
const bars = (root: ReactTestInstance) =>
  root.findAll((n) => isHost(n) && n.props.testID === 'transit-bar');
const pressables = (root: ReactTestInstance) => root.findAll((n) => isType(n, 'Pressable'));
const byText = (root: ReactTestInstance, label: string) =>
  pressables(root).filter((n) => textOf(n) === label);
/** What is on the page, without the sheets (the stand-in renders them always). */
const page = (root: ReactTestInstance) => root.find((n) => isType(n, 'ScrollView'));
const sheets = (root: ReactTestInstance) =>
  root
    .findAll((n) => isType(n, 'BottomSheetModal'))
    .map(textOf)
    .join(' ');

function entry(root: ReactTestInstance, label: string): ReactTestInstance {
  const [bar] = bars(root);
  const [found] = bar ? pressables(bar).filter((n) => textOf(n).endsWith(label)) : [];
  if (!found) throw new Error(`no entry ${label}`);
  return found;
}
async function press(node: ReactTestInstance | undefined) {
  await act(async () => node?.props.onPress());
}
function writeReceiver(root: ReactTestInstance, name: string) {
  const input = root.find(
    (n) =>
      isType(n, 'TextInput') && n.props.accessibilityLabel === operatorEvidenceCopy.receiverName,
  );
  act(() => input.props.onChangeText(name));
}

describe('when it shows', () => {
  it('from leaving with the load until it is delivered, with three entries', async () => {
    for (const status of TRIP_STATUSES) {
      const root = await open(status);
      const shown = ['in_transit', 'at_delivery', 'unloading'].includes(status);
      expect(bars(root), status).toHaveLength(shown ? 1 : 0);
      if (shown) {
        const [bar] = bars(root) as [ReactTestInstance];
        expect(pressables(bar).map(textOf)).toEqual([copy.documents, copy.chat, copy.finish]);
      }
      // What the bar offers is not on the page too; without it, the page is as before.
      expect(textOf(page(root)).includes(internalChatCopy.report), status).toBe(!shown);
      expect(textOf(page(root)).includes(operatorTripCopy.documents), status).toBe(!shown);
      unmount();
    }
  });

  it('follows the steps still on the phone: delivered without a connection, it is gone', async () => {
    const at = '2026-11-13T21:30:00.000Z';
    mocks.pending = [
      {
        kind: 'status',
        id: 'q1',
        tripId: 'trip-1',
        event: 'unloading_finished',
        occurredAt: at,
        lat: 20,
        lng: -103,
        accuracyM: 5,
        estimatedUnloadEndAt: null,
        receivedBy: 'Laura Gómez',
      } satisfies QueuedAction,
    ];
    const root = await open('unloading', 2);
    expect(bars(root)).toHaveLength(0);
    expect(textOf(page(root))).toContain(operatorTripCopy.delivered);
  });

  it('keeps one filled primary on the screen in each status', async () => {
    const accents = [palette.light.accent, palette.dark.accent] as unknown[];
    for (const status of TRIP_STATUSES) {
      const root = await open(status, 2);
      const filled = [page(root), ...bars(root)]
        .flatMap(pressables)
        .filter((n) => accents.includes(styleOf(n).backgroundColor));
      expect(filled, status).toHaveLength(1);
      if (status === 'unloading') expect(textOf(filled[0] as ReactTestInstance)).toBe(copy.finish);
      unmount();
    }
  });
});

describe('room and touch', () => {
  it('rests over the tabs, 48 high at least, and the page ends above it', async () => {
    const root = await open('in_transit');
    const [bar] = bars(root) as [ReactTestInstance];
    expect(styleOf(bar).paddingBottom).toBe(tabBar.height + tabBarBottom(34) + spacing.xs);
    for (const one of pressables(bar)) {
      expect(styleOf(one).minHeight).toBeGreaterThanOrEqual(48);
      expect(styleOf(one).minHeight).toBe(shape.buttonHeight);
      expect(one.props.accessibilityRole).toBe('button');
      expect(one.props.accessibilityLabel).toBeTruthy();
    }
    act(() => bar.props.onLayout({ nativeEvent: { layout: { height: 170 } } }));
    const content = [page(root).props.contentContainerStyle].flat(Infinity);
    expect(content).toContainEqual({ paddingBottom: 170 + spacing.lg });
  });
});

describe('where each entry leads', () => {
  it('"Documentos" opens the papers of the trip and the way to "Mis documentos"', async () => {
    const root = await open('in_transit');
    await press(entry(root, copy.documents));
    expect(sheetCalls.present).toBe(1);
    expect(sheets(root)).toContain(operatorTripCopy.documents);
    expect(sheets(root)).toContain('carta-porte.pdf');
    await press(byText(root, onboardingStepsCopy.operator.open)[0]);
    expect(sheetCalls.dismiss).toBe(1);
    expect(mocks.push).toHaveBeenCalledWith('/documents');
  });

  it('"Chat" opens the chat with the coordinator and carries the unread messages', async () => {
    mocks.unread.mockResolvedValue(3);
    const root = await open('in_transit');
    const chat = entry(root, copy.chat);
    expect(textOf(chat)).toBe(`3 ${copy.chat}`);
    expect(chat.props.accessibilityLabel).toBe(copy.chatLabel(3));
    await press(chat);
    expect(mocks.push).toHaveBeenCalledWith({
      pathname: '/chat/[tripId]',
      params: { tripId: 'trip-1' },
    });
    mocks.unread.mockResolvedValue(0);
  });

  it('"Finalizar viaje" is the step of always: who receives, the confirmation and the queue', async () => {
    const root = await open('unloading', 2);
    // Without who receives, the field says it and the page goes there.
    await press(entry(root, copy.finish));
    expect(sheetCalls.present).toBe(0);
    expect(mocks.scrollTo).toHaveBeenCalledTimes(1);
    writeReceiver(root, 'Laura Gómez');
    await press(entry(root, copy.finish));
    expect(sheets(root)).toContain(operatorStepConfirmLabels.unloading_finished);
    expect(mocks.enqueue).not.toHaveBeenCalled();
    await press(byText(root, operatorTripCopy.confirm)[0]);
    expect(mocks.enqueue).toHaveBeenCalledWith(
      expect.objectContaining({
        kind: 'status',
        event: 'unloading_finished',
        tripId: 'trip-1',
        receivedBy: 'Laura Gómez',
      }),
    );
  });

  it('finishes from the keyboard too, which covers the bar', async () => {
    const receiver = (root: ReactTestInstance) =>
      root.find(
        (n) =>
          isType(n, 'TextInput') &&
          n.props.accessibilityLabel === operatorEvidenceCopy.receiverName,
      );
    let root = await open('unloading', 2);
    writeReceiver(root, 'Laura Gómez');
    await act(async () => receiver(root).props.onSubmitEditing());
    expect(sheets(root)).toContain(operatorStepConfirmLabels.unloading_finished);
    expect(mocks.enqueue).not.toHaveBeenCalled();
    unmount();
    // With photos missing it says so, as the bar does.
    root = await open('unloading', 1);
    writeReceiver(root, 'Laura Gómez');
    await act(async () => receiver(root).props.onSubmitEditing());
    expect(sheets(root)).toContain(operatorEvidenceCopy.missing('delivery', 1));
  });

  it('brings a failed finish into view, wherever the page is', async () => {
    mocks.position.mockResolvedValue({ ok: false, reason: 'unavailable' });
    const root = await open('unloading', 2);
    writeReceiver(root, 'Laura Gómez');
    await press(entry(root, copy.finish));
    await press(byText(root, operatorTripCopy.confirm)[0]);
    expect(mocks.enqueue).not.toHaveBeenCalled();
    const message = root.findAll(
      (n) =>
        isType(n, 'View') &&
        typeof n.props.onLayout === 'function' &&
        textOf(n).startsWith(operatorTripCopy.locationUnavailable),
    )[0];
    act(() => message?.props.onLayout({ nativeEvent: { layout: { y: 400 } } }));
    expect(mocks.scrollTo).toHaveBeenLastCalledWith({ y: 400 - spacing.md });
  });
});

describe('while the trip cannot be finished', () => {
  it('names the photos still missing and goes to them', async () => {
    const root = await open('unloading', 1);
    const photos = root.findAll(
      (n) =>
        isType(n, 'View') &&
        typeof n.props.onLayout === 'function' &&
        textOf(n).startsWith(operatorEvidenceCopy.title.delivery),
    )[0];
    act(() => photos?.props.onLayout({ nativeEvent: { layout: { y: 900 } } }));
    const finish = entry(root, copy.finish);
    expect(finish.props.accessibilityHint).toBe(copy.pendingHint);
    expect(finish.props.accessibilityState).toMatchObject({ disabled: false });
    await press(finish);
    expect(sheets(root)).toContain(copy.pendingTitle);
    expect(sheets(root)).toContain(operatorEvidenceCopy.missing('delivery', 1));
    await press(byText(root, copy.goToPhotos)[0]);
    expect(mocks.scrollTo).toHaveBeenLastCalledWith({ y: 900 - spacing.md });
    expect(mocks.enqueue).not.toHaveBeenCalled();
  });

  it('names the step that comes first on the road and at the delivery', async () => {
    for (const [status, step] of [
      ['in_transit', 'arrived_at_delivery'],
      ['at_delivery', 'unloading_started'],
    ] as const) {
      const root = await open(status);
      await press(entry(root, copy.finish));
      expect(sheets(root)).toContain(copy.pendingStep(step, 2));
      await press(byText(root, copy.goToStep)[0]);
      expect(mocks.scrollTo).toHaveBeenLastCalledWith({ y: 0 });
      // The step itself keeps its button in "Tu siguiente paso".
      expect(byText(page(root), operatorStepActionLabels[step])).toHaveLength(1);
      unmount();
    }
    expect(mocks.enqueue).not.toHaveBeenCalled();
  });

  it('says it in plain words', () => {
    expect(copy.pendingStep('arrived_at_delivery', 2)).toBe(
      `Primero toca "Llegué a destino" en "${operatorNextStepCopy.label}". Después inicia la descarga, toma 2 fotos de la entrega y escribe quién recibe.`,
    );
    expect(copy.pendingStep('unloading_started', 0)).toBe(
      `Primero toca "Iniciar descarga" en "${operatorNextStepCopy.label}". Después escribe quién recibe.`,
    );
  });
});

describe('"Mi viaje" of the hombre-camión', () => {
  it('has the bar without the chat: there is no coordinator to report to', async () => {
    mocks.area = 'carrier';
    const root = await open('in_transit');
    const [bar] = bars(root) as [ReactTestInstance];
    expect(pressables(bar).map(textOf)).toEqual([copy.documents, copy.finish]);
    expect(mocks.unread).not.toHaveBeenCalled();
    expect(sheets(root)).not.toContain(onboardingStepsCopy.operator.open);
  });
});
