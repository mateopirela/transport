import {
  appIneQrCopy,
  fleetCopy,
  ineQrCopy,
  type Requirement,
  type UserRole,
} from '@transport/shared';
import { act } from 'react';
import { create, type ReactTestInstance, type ReactTestRenderer } from 'react-test-renderer';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

import type { CompanyContext, FleetDocument } from '../lib/fleet-api';
import type { Supabase } from '../lib/supabase';
import { ThemeProvider } from '../theme';
import { DocumentList } from './document-list';

/*
 * The QR on the back of the INE (W4, D16-E4): offered once an official id is
 * sent and from its row while it waits for its review, read with the camera,
 * and said clearly when there is no camera or no permission.
 */

const native = vi.hoisted(() => ({ isDevice: true, granted: true }));
const uploadDocument = vi.hoisted(() => vi.fn());
const resumeDocument = vi.hoisted(() => vi.fn());
let role: UserRole = 'manager';

vi.mock('expo-crypto', () => ({ randomUUID: () => 'file-1' }));
vi.mock('expo-device', () => ({
  get isDevice() {
    return native.isDevice;
  },
}));
vi.mock('expo-camera', () => ({
  Camera: {
    requestCameraPermissionsAsync: async () => ({ granted: native.granted }),
    getCameraPermissionsAsync: async () => ({ granted: native.granted }),
  },
  CameraView: 'CameraView',
}));
vi.mock('../lib/document-upload', () => ({
  pickDocument: async () => ({ status: 'picked', file: {} }),
  resumeDocument,
  uploadDocument,
}));
vi.mock('../lib/fleet-api', async () => {
  const shared = await import('@transport/shared');
  return {
    ownerProgress: (context: CompanyContext, owner: { type: 'company'; id: string }) =>
      shared.requirementProgress(context.requirements, context.documents, owner),
  };
});
vi.mock('../providers/session', () => ({
  useSession: () => ({ session: { user: { id: 'me' } }, profile: { role } }),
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
const rpc = vi.fn();
const onChanged = vi.fn(async () => undefined);
const client = { rpc } as unknown as Supabase;

beforeEach(() => {
  native.isDevice = true;
  native.granted = true;
  role = 'manager';
  rpc.mockReset();
  rpc.mockResolvedValue({ error: null });
  uploadDocument.mockReset();
  uploadDocument.mockResolvedValue('doc-new');
  resumeDocument.mockReset();
  resumeDocument.mockResolvedValue(undefined);
  onChanged.mockClear();
});
afterEach(() => {
  act(() => renderer?.unmount());
  renderer = undefined;
});

const INE = 'INE del titular o representante legal';
const requirement = {
  id: 'req-ine',
  code: 'legal_representative_id',
  name: INE,
  description: null,
  owner_type: 'company',
  company_type: null,
  taxpayer_type: null,
  is_required: true,
  optional_for: [],
  requires_expiry: false,
  sort_order: 0,
  archived_at: null,
} as unknown as Requirement;

const pending = (overrides: Partial<FleetDocument> = {}): FleetDocument => ({
  id: 'doc-1',
  requirement_id: 'req-ine',
  owner_type: 'company',
  owner_id: 'c1',
  status: 'pending_review',
  review_notes: null,
  expires_at: null,
  created_at: '2026-12-10T00:00:00Z',
  archived_at: null,
  file_name: null,
  ine_qr_url: null,
  csf_qr_url: null,
  submitted_by: 'someone',
  ...overrides,
});

async function render(documents: FleetDocument[]): Promise<ReactTestInstance> {
  const context: CompanyContext = {
    company: {
      id: 'c1',
      type: 'carrier',
      rfc: 'TRN010101AB3',
      taxpayer_type: 'moral',
      legal_name: 'Regios',
    },
    requirements: [requirement],
    documents,
  };
  const made = await act(async () =>
    create(
      <ThemeProvider>
        <DocumentList
          client={client}
          context={context}
          owner={{ type: 'company', id: 'c1' }}
          onChanged={onChanged}
        />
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
const pressable = (root: ReactTestInstance, label: string) =>
  root.findAll((n) => String(n.type) === 'Pressable' && texts(n).includes(label))[0];
const press = (root: ReactTestInstance, label: string) =>
  act(async () => (pressable(root, label) as ReactTestInstance).props.onPress());
const camera = (root: ReactTestInstance) => root.findAll((n) => String(n.type) === 'CameraView');
const scan = (root: ReactTestInstance, data: string) =>
  act(async () => (camera(root)[0] as ReactTestInstance).props.onBarcodeScanned({ data }));

describe('a document whose photo was taken while Android ended the app (X9)', () => {
  const photo = { uri: 'file:///photo.jpg' };
  /** Hands the photo to the list, as resumeDocument does, and keeps what it answers. */
  function resumed() {
    const answers: unknown[] = [];
    resumeDocument.mockImplementation(
      async (_owner: string, _details: unknown, use: (...args: unknown[]) => Promise<unknown>) => {
        const details = { requirementId: 'req-ine', expiresOn: null, fileId: 'file-1' };
        answers.push(await use({ status: 'picked', file: photo }, details));
      },
    );
    return answers;
  }

  it('is sent when its list shows again, for the document it was taken for', async () => {
    const answers = resumed();
    const root = await render([]);
    expect(resumeDocument.mock.calls[0]?.[0]).toBe('document:company:c1');
    expect(uploadDocument).toHaveBeenCalledTimes(1);
    expect(uploadDocument.mock.calls[0]?.[1]).toMatchObject({
      ownerType: 'company',
      ownerId: 'c1',
      requirementId: 'req-ine',
      file: photo,
      fileId: 'file-1',
    });
    expect(texts(root)).toContain(fleetCopy.documents.uploaded);
    expect(onChanged).toHaveBeenCalledTimes(1);
    expect(answers).toEqual([true]);
  });

  it('is kept for the next time without a connection, and not once it is refused', async () => {
    const answers = resumed();
    uploadDocument.mockRejectedValueOnce(new TypeError('Network request failed'));
    const root = await render([]);
    expect(texts(root)).not.toContain(fleetCopy.documents.uploaded);
    act(() => renderer?.unmount());
    uploadDocument.mockRejectedValueOnce({ code: '42501', message: 'not allowed' });
    await render([]);
    expect(answers).toEqual([false, true]);
  });
});

describe('the QR of the INE in the documents', () => {
  it('is offered right after sending an official id, and saved on that document', async () => {
    const root = await render([]);
    await press(root, INE);
    await press(root, fleetCopy.documents.takePhoto);
    expect(uploadDocument).toHaveBeenCalledTimes(1);
    expect(texts(root)).toContain(fleetCopy.documents.uploaded);
    await press(root, ineQrCopy.scan);
    expect(camera(root)[0]?.props.barcodeScannerSettings).toEqual({ barcodeTypes: ['qr'] });
    // The two big encrypted QRs are left alone.
    await scan(root, 'A1B2C3');
    expect(rpc).not.toHaveBeenCalled();
    await scan(root, 'https://qr.ine.mx/abc');
    expect(rpc).toHaveBeenCalledWith('attach_ine_qr', {
      p_document_id: 'doc-new',
      p_url: 'https://qr.ine.mx/abc',
    });
    expect(camera(root)).toHaveLength(0);
    expect(texts(root)).toContain(ineQrCopy.saved);
    expect(onChanged).toHaveBeenCalledTimes(2);
  });

  it('keeps the camera open with a way to retry when it is not saved', async () => {
    rpc.mockResolvedValueOnce({ error: { code: '55000' } });
    const root = await render([pending()]);
    expect(texts(root)).toContain(appIneQrCopy.notScanned);
    await press(root, INE);
    await press(root, ineQrCopy.scan);
    await scan(root, 'https://ine.mx/a');
    expect(texts(root)).toContain(ineQrCopy.alreadyReviewed);
    // The camera goes on reading it: nothing is sent again by itself.
    await scan(root, 'https://ine.mx/a');
    expect(rpc).toHaveBeenCalledTimes(1);
    await press(root, appIneQrCopy.retry);
    await scan(root, 'https://ine.mx/a');
    expect(rpc).toHaveBeenCalledTimes(2);
    expect(camera(root)).toHaveLength(0);
  });

  it('can be scanned again while it waits for its review', async () => {
    const root = await render([pending({ ine_qr_url: 'https://ine.mx/a' })]);
    expect(texts(root)).toContain(appIneQrCopy.scanned);
    await press(root, INE);
    expect(pressable(root, ineQrCopy.scanAgain)).toBeDefined();
  });

  it('is only offered to the Gerente or to whoever sent the document', async () => {
    role = 'coordinator';
    expect(pressable(await render([pending()]), INE)).toBeUndefined();
    act(() => renderer?.unmount());
    expect(pressable(await render([pending({ submitted_by: 'me' })]), INE)).toBeDefined();
  });

  it('is gone once the document was reviewed', async () => {
    const root = await render([pending({ status: 'approved' })]);
    expect(texts(root)).not.toContain(appIneQrCopy.notScanned);
  });

  it('says that the permission is missing, with the way to the settings', async () => {
    native.granted = false;
    const root = await render([pending()]);
    await press(root, INE);
    await press(root, ineQrCopy.scan);
    expect(texts(root)).toContain(appIneQrCopy.denied);
    expect(pressable(root, appIneQrCopy.openSettings)).toBeDefined();
    expect(camera(root)).toHaveLength(0);
  });

  it('says that the device has no camera when it cannot open, and closes', async () => {
    const root = await render([pending()]);
    await press(root, INE);
    await press(root, ineQrCopy.scan);
    await act(async () => (camera(root)[0] as ReactTestInstance).props.onMountError());
    expect(texts(root)).toContain(appIneQrCopy.noCamera);
    expect(camera(root)).toHaveLength(0);
    await press(root, appIneQrCopy.close);
    expect(texts(root)).not.toContain(appIneQrCopy.noCamera);
  });
});
