import { csfCheckCopy, fleetCopy, type Requirement } from '@transport/shared';
import { act } from 'react';
import { create, type ReactTestInstance, type ReactTestRenderer } from 'react-test-renderer';
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';

import type { CompanyContext, FleetDocument } from '../lib/fleet-api';
import type { Supabase } from '../lib/supabase';
import { ThemeProvider } from '../theme';
import { DocumentList } from './document-list';

/*
 * The notice that the SAT is asked about the constancia (M3), as on the web:
 * next to its upload and only while the switch is on.
 */

vi.mock('expo-crypto', () => ({ randomUUID: () => 'file-1' }));
vi.mock('expo-device', () => ({ isDevice: true }));
vi.mock('expo-camera', () => ({ Camera: {}, CameraView: 'CameraView' }));
vi.mock('../lib/document-upload', () => ({
  pickDocument: vi.fn(),
  resumeDocument: async () => undefined,
  uploadDocument: vi.fn(),
}));
vi.mock('../lib/fleet-api', async () => {
  const shared = await import('@transport/shared');
  return {
    ownerProgress: (context: CompanyContext, owner: { type: 'company'; id: string }) =>
      shared.requirementProgress(context.requirements, context.documents, owner),
  };
});
vi.mock('../providers/session', () => ({
  useSession: () => ({ session: { user: { id: 'me' } }, profile: { role: 'manager' } }),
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
afterEach(() => {
  act(() => renderer?.unmount());
  renderer = undefined;
});

const CSF = 'Constancia de situación fiscal';
const INE = 'INE del representante legal';
const requirement = (id: string, code: string, name: string) =>
  ({
    id,
    code,
    name,
    description: null,
    owner_type: 'company',
    company_type: null,
    taxpayer_type: null,
    is_required: true,
    optional_for: [],
    requires_expiry: false,
    sort_order: 0,
    archived_at: null,
  }) as unknown as Requirement;

const constancia = (status: FleetDocument['status']): FleetDocument => ({
  id: 'doc-1',
  requirement_id: 'csf',
  owner_type: 'company',
  owner_id: 'c1',
  status,
  review_notes: null,
  expires_at: null,
  created_at: '2026-12-10T00:00:00Z',
  archived_at: null,
  file_name: null,
  ine_qr_url: null,
  csf_qr_url: null,
  submitted_by: 'me',
});

interface Setting {
  data: { value: unknown } | null;
  error: unknown;
}
const reads = vi.fn();
function clientWith(setting: Setting): Supabase {
  reads.mockReset();
  reads.mockResolvedValue(setting);
  const query = { select: () => query, eq: () => query, maybeSingle: reads };
  return { from: () => query } as unknown as Supabase;
}

async function render(
  setting: Setting,
  { documents = [], readOnly = false }: { documents?: FleetDocument[]; readOnly?: boolean } = {},
): Promise<ReactTestInstance> {
  const client = clientWith(setting);
  const context = {
    company: { id: 'c1', type: 'carrier', rfc: 'TRN010101AB3', taxpayer_type: 'moral' },
    requirements: [
      requirement('csf', 'tax_status_certificate', CSF),
      requirement('ine', 'legal_representative_id', INE),
    ],
    documents,
  } as unknown as CompanyContext;
  const made = await act(async () =>
    create(
      <ThemeProvider>
        <DocumentList
          client={client}
          context={context}
          owner={{ type: 'company', id: 'c1' }}
          onChanged={async () => undefined}
          readOnly={readOnly}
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

const on = (value: unknown): Setting => ({ data: { value }, error: null });

describe('the notice of the constancia', () => {
  it.each(['check', 'approve'])(
    'shows next to its upload while the switch says %s',
    async (mode) => {
      const root = await render(on(mode));
      await press(root, CSF);
      expect(texts(root)).toContain(csfCheckCopy.companyNotice);
      expect(texts(root)).toContain(fleetCopy.documents.chooseFile);
    },
  );

  it.each([
    ['off', on('off')],
    ['a value it does not know', on('something')],
    ['no setting', { data: null, error: null }],
    ['a failed read', { data: null, error: { message: 'x' } }],
  ])('does not show with %s, and the upload is there', async (_label, setting) => {
    const root = await render(setting);
    await press(root, CSF);
    expect(texts(root)).not.toContain(csfCheckCopy.companyNotice);
    expect(texts(root)).toContain(fleetCopy.documents.chooseFile);
  });

  it('is only of the constancia', async () => {
    const root = await render(on('approve'));
    await press(root, INE);
    expect(texts(root)).toContain(fleetCopy.documents.chooseFile);
    expect(texts(root)).not.toContain(csfCheckCopy.companyNotice);
  });

  it('is not asked for by who only reads, nor while the constancia waits for its review', async () => {
    await render(on('approve'), { readOnly: true });
    expect(reads).not.toHaveBeenCalled();
    act(() => renderer?.unmount());
    await render(on('approve'), { documents: [constancia('pending_review')] });
    expect(reads).not.toHaveBeenCalled();
  });

  it('is there again when the constancia was sent back', async () => {
    const root = await render(on('check'), { documents: [constancia('rejected')] });
    await press(root, CSF);
    expect(texts(root)).toContain(csfCheckCopy.companyNotice);
  });
});
