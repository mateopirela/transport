import { describe, expect, it } from 'vitest';

import {
  logisticsVerificationCopy,
  logisticsVerificationErrorText,
} from './copy/logistics-verification';
import { notificationContent } from './copy/notifications';
import {
  checkWeight,
  companyInvitationState,
  companyReadyToApprove,
  decisionNeedsReason,
  logisticsCompanyDecisions,
  parseVerificationCompaniesPage,
  parseVerificationCompany,
  parseVerificationDocumentsFilePage,
  parseVerificationDocumentsPage,
  parseVerificationFileParams,
  parseVerificationQueue,
  parseVerificationQueuePages,
  sortVerificationQueue,
  worstCheck,
  type VerificationCheck,
} from './logistics-verification';
import {
  companyInviteSchema,
  logisticsCompanyReviewSchema,
  logisticsDocumentReviewSchema,
} from './schemas';
import { isSentBack } from './verification';

const ID = '3f1a6c0e-8d2b-4a57-9c11-0a1b2c3d4e5f';
const ID2 = '3f1a6c0e-8d2b-4a57-9c11-0a1b2c3d4e60';

const pass = (code: VerificationCheck['code']): VerificationCheck => ({ code, result: 'pass' });
const fail = (code: VerificationCheck['code']): VerificationCheck => ({ code, result: 'fail' });
const unknown = (code: VerificationCheck['code']): VerificationCheck => ({
  code,
  result: 'unknown',
});

function doc(over: Record<string, unknown> = {}) {
  return {
    id: ID,
    company_id: ID2,
    company_name: 'Acme',
    company_type: 'shipper',
    company_rfc: 'EWD050505GH6',
    taxpayer_type: 'moral',
    requirement_code: 'tax_status_certificate',
    requirement_name: 'Constancia',
    owner_type: 'company',
    owner_label: null,
    submitted_at: '2026-12-01T10:00:00Z',
    expires_at: null,
    ine_qr_url: null,
    csf_qr_url: null,
    sat_state: 'clear',
    ...over,
  };
}

describe('the checks and the order of the queue (L-D5)', () => {
  it('weighs a failure above any number of unchecked items', () => {
    expect(checkWeight([fail('rfc')])).toBeGreaterThan(
      checkWeight([unknown('sat'), unknown('qr')]),
    );
    expect(checkWeight([pass('rfc'), pass('sat')])).toBe(0);
    expect(worstCheck([pass('rfc'), unknown('sat')])).toBe('unknown');
    expect(worstCheck([pass('rfc'), unknown('sat'), fail('qr')])).toBe('fail');
    expect(worstCheck([])).toBe('pass');
  });

  it('puts what fails first, then what could not be validated, then what passes; the oldest first inside each', () => {
    const items = [
      { id: 'a', submittedAt: '2026-12-01T00:00:00Z', checks: [pass('rfc'), pass('sat')] },
      { id: 'b', submittedAt: '2026-12-03T00:00:00Z', checks: [pass('rfc'), unknown('sat')] },
      { id: 'c', submittedAt: '2026-12-05T00:00:00Z', checks: [fail('rfc'), pass('sat')] },
      { id: 'd', submittedAt: '2026-12-02T00:00:00Z', checks: [pass('rfc'), unknown('sat')] },
      { id: 'e', submittedAt: '2026-12-04T00:00:00Z', checks: [fail('rfc'), fail('sat')] },
      { id: 'f', submittedAt: '2026-12-06T00:00:00Z', checks: [pass('rfc'), pass('sat')] },
    ];
    expect(sortVerificationQueue(items).map((item) => item.id)).toEqual([
      'e',
      'c',
      'd',
      'b',
      'a',
      'f',
    ]);
    // The input is not touched, and the order is stable for the same data.
    expect(items.map((item) => item.id)).toEqual(['a', 'b', 'c', 'd', 'e', 'f']);
    expect(sortVerificationQueue([...items].reverse()).map((item) => item.id)).toEqual([
      'e',
      'c',
      'd',
      'b',
      'a',
      'f',
    ]);
  });

  it('breaks a full tie by id, so the order never flickers', () => {
    const same = '2026-12-01T00:00:00Z';
    const items = [
      { id: 'b', submittedAt: same, checks: [] },
      { id: 'a', submittedAt: same, checks: [] },
    ];
    expect(sortVerificationQueue(items).map((item) => item.id)).toEqual(['a', 'b']);
  });
});

describe('parseVerificationQueue', () => {
  it('turns the facts of the RPC into checks and sorts the documents', () => {
    const queue = parseVerificationQueue({
      documents: [
        doc({ id: ID, submitted_at: '2026-12-01T10:00:00Z' }),
        // The RFC does not hold its check digit (the right one ends in 6): fails.
        doc({ id: ID2, submitted_at: '2026-12-02T10:00:00Z', company_rfc: 'EWD050505GH5' }),
      ],
      documents_total: 2,
      companies: [],
      companies_total: 0,
    });
    expect(queue?.documents.map((d) => d.id)).toEqual([ID2, ID]);
    const failing = queue?.documents[0]?.checks.find((c) => c.code === 'rfc');
    expect(failing?.result).toBe('fail');
  });

  it('reads the SAT lists: listed fails, not loaded is unknown, clear passes', () => {
    const result = (sat: string) =>
      parseVerificationQueue({
        documents: [doc({ sat_state: sat })],
        companies: [],
      })?.documents[0]?.checks.find((c) => c.code === 'sat')?.result;
    expect(result('listed')).toBe('fail');
    expect(result('unknown')).toBe('unknown');
    expect(result('clear')).toBe('pass');
    // Anything else is "unknown", never "clear".
    expect(result('whatever')).toBe('unknown');
  });

  it('puts a constancia the SAT does not back first, then the unchecked ones, then the rest', () => {
    const states = ['passed', 'partial', 'unreadable', 'unreachable', 'checking', 'mismatch'];
    const queue = parseVerificationQueue({
      documents: [
        ...states.map((state, i) =>
          doc({
            id: `${ID.slice(0, -1)}${i}`,
            submitted_at: `2026-12-0${i + 1}T10:00:00Z`,
            source_check: { state, reasons: [] },
          }),
        ),
        // Without a check (the switch is off) there is no signal.
        doc({ id: ID2, submitted_at: '2026-12-09T10:00:00Z', source_check: null }),
      ],
      companies: [],
    });
    const csf = queue?.documents.map((d) => d.checks.find((c) => c.code === 'csf')?.result);
    expect(csf).toEqual(['fail', 'unknown', 'unknown', 'unknown', 'unknown', 'pass', undefined]);
    // The mismatch arrived last of all the checked ones.
    expect(queue?.documents[0]?.id).toBe(`${ID.slice(0, -1)}5`);
  });

  it('has the QR check only for an INE or a constancia, and unknown while nobody scanned it', () => {
    const qr = (over: Record<string, unknown>) =>
      parseVerificationQueue({ documents: [doc(over)], companies: [] })?.documents[0]?.checks.find(
        (c) => c.code === 'qr',
      );
    expect(qr({ requirement_code: 'tax_status_certificate', csf_qr_url: null })?.result).toBe(
      'unknown',
    );
    expect(
      qr({
        requirement_code: 'tax_status_certificate',
        csf_qr_url: 'https://siat.sat.gob.mx/app/qr',
      })?.result,
    ).toBe('pass');
    // A QR that is not a page of the SAT is not a QR.
    expect(
      qr({
        requirement_code: 'tax_status_certificate',
        csf_qr_url: 'https://sat.gob.mx.evil.test/x',
      })?.result,
    ).toBe('unknown');
    expect(qr({ requirement_code: 'power_of_attorney' })).toBeUndefined();
  });

  it('keeps the companies with their own checks and counts', () => {
    const queue = parseVerificationQueue({
      documents: [],
      companies: [
        {
          id: ID,
          legal_name: 'Acme',
          type: 'carrier',
          rfc: 'EWD050505GH6',
          taxpayer_type: 'moral',
          submitted_at: '2026-12-01T10:00:00Z',
          pending_documents: '2',
          correction_documents: 1,
          missing_documents: 0,
          sat_state: 'clear',
        },
      ],
      documents_total: 0,
      companies_total: 5,
    });
    expect(queue?.companies[0]).toMatchObject({
      pendingDocuments: 2,
      correctionDocuments: 1,
      missingDocuments: 0,
    });
    expect(queue?.companiesTotal).toBe(5);
  });

  it('drops what is malformed and answers null for what is not a queue', () => {
    expect(parseVerificationQueue(null)).toBeNull();
    expect(parseVerificationQueue('x')).toBeNull();
    const queue = parseVerificationQueue({
      documents: [
        doc({ id: 5 }),
        doc({ owner_type: 'robot' }),
        doc({ company_type: 'x' }),
        doc({ submitted_at: null }),
      ],
      companies: [{ id: ID }],
    });
    expect(queue?.documents).toEqual([]);
    expect(queue?.companies).toEqual([]);
  });

  it('never reports fewer waiting than it shows', () => {
    const queue = parseVerificationQueue({ documents: [doc()], documents_total: 0, companies: [] });
    expect(queue?.documentsTotal).toBe(1);
  });
});

describe('parseVerificationCompany', () => {
  const file = {
    company: {
      id: ID,
      legal_name: 'Acme',
      rfc: 'EWD050505GH5',
      type: 'shipper',
      status: 'pending_review',
      status_reason: null,
      taxpayer_type: 'moral',
      legal_representative_name: 'Ana Pérez',
      address: 'Calle 1 10, Centro, Monterrey',
      missing_fields: ['fiscal_street'],
    },
    documents: [
      {
        id: ID2,
        requirement_code: 'tax_status_certificate',
        requirement_name: 'Constancia',
        requires_expiry: false,
        owner_type: 'company',
        owner_label: null,
        status: 'correction_requested',
        review_notes: 'Foto cortada',
        review_source: 'manual',
        expires_at: null,
        submitted_at: '2026-12-01T10:00:00Z',
        file_name: 'csf.pdf',
        ine_qr_url: null,
        csf_qr_url: null,
      },
      { id: 'bad', status: 'nope' },
    ],
    documents_total: 4,
    missing_documents: ['Identificación'],
    sat_listings: [
      {
        list: '69b',
        listed: false,
        status: null,
        published_on: null,
        list_date: null,
        imported_at: null,
      },
      { nope: true },
    ],
    history: [
      {
        id: ID,
        subject: 'document',
        document_id: ID2,
        requirement_name: 'Constancia',
        previous_status: 'pending_review',
        status: 'approved',
        notes: null,
        reviewer_name: 'Ana',
        reviewer_role: 'logistics_employee',
        source: 'manual',
        created_at: '2026-12-02T10:00:00Z',
      },
    ],
  };

  it('reads the file', () => {
    const parsed = parseVerificationCompany(file);
    expect(parsed?.company).toMatchObject({
      legalName: 'Acme',
      taxpayerType: 'moral',
      legalRepresentativeName: 'Ana Pérez',
      address: 'Calle 1 10, Centro, Monterrey',
      missingFields: ['fiscal_street'],
    });
    expect(parsed?.documents).toHaveLength(1);
    expect(parsed?.documents[0]).toMatchObject({
      status: 'correction_requested',
      reviewNotes: 'Foto cortada',
    });
    expect(parsed?.documentsTotal).toBe(4);
    expect(parsed?.satListings).toHaveLength(1);
    expect(parsed?.history[0]).toMatchObject({ status: 'approved', reviewerName: 'Ana' });
  });

  it('answers null for anything else', () => {
    expect(parseVerificationCompany(null)).toBeNull();
    expect(parseVerificationCompany({})).toBeNull();
    expect(
      parseVerificationCompany({
        company: { id: ID, legal_name: 'x', type: 'robot', status: 'approved' },
      }),
    ).toBeNull();
  });

  it('says whether a company can be approved from what the file shows', () => {
    const parsed = parseVerificationCompany(file);
    expect(parsed && companyReadyToApprove(parsed)).toBe(false);
    expect(companyReadyToApprove({ company: { missingFields: [] }, missingDocuments: [] })).toBe(
      true,
    );
  });
});

describe('decisions', () => {
  it('lets Logística approve or reject a company in review, never suspend, and only approve a rejected one', () => {
    expect(logisticsCompanyDecisions('pending_review')).toEqual(['approve', 'reject']);
    expect(logisticsCompanyDecisions('rejected')).toEqual(['approve']);
    for (const status of ['approved', 'suspended', 'expired', 'correction_requested'] as const) {
      expect(logisticsCompanyDecisions(status)).toEqual([]);
    }
  });

  it('asks a reason for everything but an approval', () => {
    expect(decisionNeedsReason('approve')).toBe(false);
    expect(decisionNeedsReason('reject')).toBe(true);
    expect(decisionNeedsReason('request_correction')).toBe(true);
  });

  it('treats a rejected document and one with a correction asked as "sent back"', () => {
    expect(isSentBack('rejected')).toBe(true);
    expect(isSentBack('correction_requested')).toBe(true);
    for (const state of [
      'missing',
      'pending_review',
      'approved',
      'expired',
      'suspended',
    ] as const) {
      expect(isSentBack(state)).toBe(false);
    }
  });
});

describe('forms', () => {
  it('needs a reason to reject or to ask a correction', () => {
    const base = { documentId: ID, companyId: ID2 };
    expect(logisticsDocumentReviewSchema.safeParse({ ...base, decision: 'approve' }).success).toBe(
      true,
    );
    for (const decision of ['reject', 'request_correction']) {
      const result = logisticsDocumentReviewSchema.safeParse({ ...base, decision });
      expect(result.success).toBe(false);
      expect(
        logisticsDocumentReviewSchema.safeParse({ ...base, decision, notes: 'Ilegible' }).success,
      ).toBe(true);
    }
    expect(logisticsDocumentReviewSchema.safeParse({ ...base, decision: 'suspend' }).success).toBe(
      false,
    );
    expect(
      logisticsDocumentReviewSchema.safeParse({
        ...base,
        decision: 'approve',
        expiresOn: '2026-02-31',
      }).success,
    ).toBe(false);
  });

  it('decides on a company: approve or reject, the reason for the second', () => {
    expect(
      logisticsCompanyReviewSchema.safeParse({ companyId: ID, decision: 'approve' }).success,
    ).toBe(true);
    expect(
      logisticsCompanyReviewSchema.safeParse({ companyId: ID, decision: 'reject' }).success,
    ).toBe(false);
    expect(
      logisticsCompanyReviewSchema.safeParse({ companyId: ID, decision: 'reject', notes: 'No' })
        .success,
    ).toBe(true);
    expect(
      logisticsCompanyReviewSchema.safeParse({ companyId: ID, decision: 'suspend', notes: 'No' })
        .success,
    ).toBe(false);
  });

  it('invites a client or a carrier, for 1 to 720 hours', () => {
    expect(companyInviteSchema.parse({ kind: 'client_company' }).validForHours).toBe(168);
    expect(
      companyInviteSchema.safeParse({ kind: 'carrier_company', validForHours: '24' }).success,
    ).toBe(true);
    expect(companyInviteSchema.safeParse({ kind: 'coordinator' }).success).toBe(false);
    expect(
      companyInviteSchema.safeParse({ kind: 'client_company', validForHours: '0' }).success,
    ).toBe(false);
    expect(
      companyInviteSchema.safeParse({ kind: 'client_company', validForHours: '721' }).success,
    ).toBe(false);
  });
});

describe('invitations', () => {
  const base = { acceptedAt: null, revokedAt: null, expiresAt: '2026-12-10T00:00:00Z' };
  const now = new Date('2026-12-05T00:00:00Z');

  it('tells where a link stands', () => {
    expect(companyInvitationState(base, now)).toBe('pending');
    expect(companyInvitationState({ ...base, expiresAt: '2026-12-04T00:00:00Z' }, now)).toBe(
      'expired',
    );
    expect(companyInvitationState({ ...base, acceptedAt: '2026-12-02T00:00:00Z' }, now)).toBe(
      'accepted',
    );
    expect(companyInvitationState({ ...base, revokedAt: '2026-12-02T00:00:00Z' }, now)).toBe(
      'revoked',
    );
    // Used or revoked wins over the date.
    expect(
      companyInvitationState(
        { ...base, acceptedAt: '2026-12-02T00:00:00Z', expiresAt: '2026-12-03T00:00:00Z' },
        now,
      ),
    ).toBe('accepted');
    expect(
      companyInvitationState(
        { ...base, revokedAt: '2026-12-02T00:00:00Z', expiresAt: '2026-12-03T00:00:00Z' },
        now,
      ),
    ).toBe('revoked');
  });
});

describe('copy', () => {
  it('words the stable errors of the RPCs and never the database text', () => {
    const e = logisticsVerificationCopy.errors;
    expect(logisticsVerificationErrorText('a rejection or a correction needs a reason')).toBe(
      e.reasonRequired,
    );
    expect(logisticsVerificationErrorText('document is not pending review (status approved)')).toBe(
      e.notPending,
    );
    expect(logisticsVerificationErrorText('cannot approve a company in status approved')).toBe(
      e.companyNotPending,
    );
    expect(logisticsVerificationErrorText('this document needs an expiry date')).toBe(
      e.needsExpiry,
    );
    expect(logisticsVerificationErrorText('company is missing fiscal data: fiscal_street')).toBe(
      e.missingFiscal,
    );
    expect(logisticsVerificationErrorText('company is missing required documents: x')).toBe(
      e.missingDocuments,
    );
    expect(logisticsVerificationErrorText('invalid or expired invitation')).toBe(
      e.invalidInvitation,
    );
    expect(logisticsVerificationErrorText('this invitation is for another kind of company')).toBe(
      e.wrongKind,
    );
    expect(logisticsVerificationErrorText('only Logística reviews documents')).toBe(e.notAllowed);
    expect(logisticsVerificationErrorText('relation "x" does not exist')).toBe(e.generic);
    expect(logisticsVerificationErrorText(null)).toBe(e.generic);
  });

  it('gives the notices a title and a body, with the reason of a correction', () => {
    const correction = notificationContent('correction_requested', {
      requirementName: 'Constancia',
      reviewNotes: 'Foto cortada',
    });
    expect(correction.title).toBe('Te pedimos una corrección');
    expect(correction.body).toContain('Constancia');
    expect(correction.body).toContain('Motivo: Foto cortada');
    expect(notificationContent('correction_requested', {}).body).toContain('tu documento');
    expect(notificationContent('verification_pending', { companyName: 'Acme' }).body).toContain(
      'Acme',
    );
    expect(notificationContent('verification_pending', {}).body).not.toContain('null');
  });

  it('points to the official sources of the INE and the SAT, over https', () => {
    const urls = logisticsVerificationCopy.guide.sources.map((source) => new URL(source.url));
    expect(urls.map((url) => url.protocol)).toEqual(['https:', 'https:']);
    expect(urls.map((url) => url.hostname)).toEqual(['www.ine.mx', 'sat.gob.mx']);
  });
});

describe('the pages of the queue (M2)', () => {
  it('ranks a page of documents with every signal and keeps the total of the whole queue', () => {
    const page = parseVerificationDocumentsPage({
      items: [
        doc({ id: ID, submitted_at: '2026-12-01T10:00:00Z' }),
        // The right check digit ends in 6: this RFC fails, so it goes first in its page.
        doc({ id: ID2, submitted_at: '2026-12-02T10:00:00Z', company_rfc: 'EWD050505GH5' }),
      ],
      total: 412,
      limit: 50,
      offset: 100,
    });
    expect(page?.total).toBe(412);
    expect(page?.items.map((d) => d.id)).toEqual([ID2, ID]);
  });

  it('never reports fewer in total than the page holds', () => {
    expect(parseVerificationDocumentsPage({ items: [doc()], total: 0 })?.total).toBe(1);
    expect(parseVerificationCompaniesPage({ items: [], total: '7' })?.total).toBe(7);
  });

  it('reads a page of companies and drops the rows it cannot read', () => {
    const page = parseVerificationCompaniesPage({
      items: [
        {
          id: ID,
          legal_name: 'Acme',
          type: 'carrier',
          rfc: 'EWD050505GH6',
          taxpayer_type: 'moral',
          submitted_at: '2026-12-01T10:00:00Z',
          pending_documents: '2',
          correction_documents: 0,
          missing_documents: 1,
          sat_state: 'clear',
        },
        {
          id: ID2,
          legal_name: 'Sin tipo',
          type: 'nadie',
          rfc: 'X',
          submitted_at: '2026-12-01T10:00:00Z',
        },
      ],
      total: 51,
    });
    expect(page?.items).toHaveLength(1);
    expect(page?.items[0]).toMatchObject({ pendingDocuments: 2, missingDocuments: 1 });
    expect(page?.total).toBe(51);
  });

  it('is null when the answer is not a page', () => {
    expect(parseVerificationDocumentsPage(null)).toBeNull();
    expect(parseVerificationDocumentsPage({ documents: [] })).toBeNull();
    expect(parseVerificationCompaniesPage({ items: 'no', total: 3 })).toBeNull();
  });

  it('reads the page of each list from the URL', () => {
    expect(parseVerificationQueuePages({})).toEqual({ documents: 1, companies: 1 });
    expect(parseVerificationQueuePages({ documentos: '3', empresas: '2' })).toEqual({
      documents: 3,
      companies: 2,
    });
    expect(parseVerificationQueuePages({ documentos: '-2', empresas: 'x' })).toEqual({
      documents: 1,
      companies: 1,
    });
    expect(parseVerificationQueuePages({ documentos: ['4', '9'], empresas: '99999999' })).toEqual({
      documents: 4,
      companies: 1_000_000,
    });
  });
});

describe("the documents of the reviewer's file, a page at a time (M2b)", () => {
  const doc = (id: string) => ({
    id,
    requirement_code: 'tax_status_certificate',
    requirement_name: 'Constancia',
    requires_expiry: false,
    owner_type: 'company',
    owner_label: null,
    status: 'pending_review',
    review_notes: null,
    review_source: null,
    expires_at: null,
    submitted_at: '2026-12-01T00:00:00Z',
    file_name: 'c.pdf',
    ine_qr_url: null,
    csf_qr_url: null,
  });

  it('reads the page and the document to land on from the URL', () => {
    expect(parseVerificationFileParams({})).toEqual({ page: 1, documentId: null });
    expect(parseVerificationFileParams({ revision: '4', doc: ID })).toEqual({
      page: 4,
      documentId: ID,
    });
    expect(parseVerificationFileParams({ revision: ['3', '9'], doc: [ID, ID2] })).toEqual({
      page: 3,
      documentId: ID,
    });
  });

  it('ignores a page or a document that is not valid', () => {
    expect(parseVerificationFileParams({ revision: 'x', doc: 'not-a-uuid' })).toEqual({
      page: 1,
      documentId: null,
    });
    expect(parseVerificationFileParams({ revision: '-2', doc: '' })).toEqual({
      page: 1,
      documentId: null,
    });
    expect(parseVerificationFileParams({ revision: '99999999999' }).page).toBe(1_000_000);
  });

  it('turns the offset the RPC used into the page, whatever the page asked for', () => {
    const page = parseVerificationDocumentsFilePage({
      items: [doc(ID), doc(ID2)],
      total: 320,
      limit: 25,
      offset: 300,
      target_found: true,
    });
    expect(page?.page).toBe(13);
    expect(page?.total).toBe(320);
    expect(page?.targetFound).toBe(true);
    expect(page?.items.map((d) => d.id)).toEqual([ID, ID2]);
    expect(page?.items[0]?.requirementName).toBe('Constancia');
  });

  it('drops a malformed row, never lowers the total below the rows and reports a missing target', () => {
    const page = parseVerificationDocumentsFilePage({
      items: [doc(ID), { id: ID2, status: 'nope' }],
      total: 0,
      limit: 25,
      offset: 0,
      target_found: false,
    });
    expect(page?.items).toHaveLength(1);
    expect(page?.total).toBe(1);
    expect(page?.page).toBe(1);
    expect(page?.targetFound).toBe(false);
  });

  it('is null when it is not a page', () => {
    expect(parseVerificationDocumentsFilePage(null)).toBeNull();
    expect(parseVerificationDocumentsFilePage({ total: 3 })).toBeNull();
  });
});
