import { readFileSync } from 'node:fs';

import { describe, expect, it } from 'vitest';

import { emailChangeCopy } from './copy';
import {
  EMAIL_CHANGE_KEY,
  emailChangeBlocker,
  emailChangeCodeSchema,
  emailChangeMetadata,
  emailChangeOutcome,
  emailChangeRedirectOutcome,
  emailChangeSchema,
  mayChangeOwnEmail,
  pendingEmailChange,
} from './email-change';
import { RESEND_COOLDOWN_SECONDS } from './resend-cooldown';

const NOW = Date.parse('2027-01-20T12:00:00Z');
const MINUTE = 60_000;
const current = 'julia@empresa.mx';
const asked = (email = 'nueva@empresa.mx', at = NOW) => emailChangeMetadata(email, at);

describe('mayChangeOwnEmail', () => {
  it('is for an active employee of a client only (Y2-D1)', () => {
    const employee = { principal: false, active: true, permissions: [] };
    expect(mayChangeOwnEmail(employee)).toBe(true);
    expect(mayChangeOwnEmail({ ...employee, principal: true })).toBe(false);
    expect(mayChangeOwnEmail({ ...employee, active: false })).toBe(false);
    // Every other role has no client access.
    expect(mayChangeOwnEmail(null)).toBe(false);
  });
});

describe('emailChangeSchema', () => {
  it('takes an email, trimmed and in lower case', () => {
    expect(emailChangeSchema.parse({ email: ' Nueva@Empresa.MX ' })).toEqual({
      email: 'nueva@empresa.mx',
    });
    expect(emailChangeSchema.safeParse({}).success).toBe(false);
    expect(emailChangeSchema.safeParse({ email: 'nueva' }).success).toBe(false);
  });

  it('refuses the synthetic address of a phone account', () => {
    expect(
      emailChangeSchema.safeParse({ email: '528112345678@tel.transport.invalid' }).success,
    ).toBe(false);
  });
});

describe('emailChangeCodeSchema', () => {
  it('takes the code of either message', () => {
    expect(emailChangeCodeSchema.parse({ side: 'new', code: '123 456' })).toEqual({
      side: 'new',
      code: '123456',
    });
    expect(emailChangeCodeSchema.safeParse({ side: 'other', code: '123456' }).success).toBe(false);
    expect(emailChangeCodeSchema.safeParse({ side: 'current', code: '12345' }).success).toBe(false);
  });
});

describe('pendingEmailChange', () => {
  it('is the last request until it is done or its messages expire', () => {
    expect(pendingEmailChange(asked(), current, NOW + 59 * MINUTE)).toEqual({
      email: 'nueva@empresa.mx',
      at: NOW,
    });
    expect(pendingEmailChange(asked(), current, NOW + 60 * MINUTE)).toBeNull();
    // Auth already changed it.
    expect(pendingEmailChange(asked(), 'Nueva@empresa.mx', NOW + MINUTE)).toBeNull();
  });

  it('ignores metadata it did not write', () => {
    for (const metadata of [null, undefined, 'x', {}, { [EMAIL_CHANGE_KEY]: null }]) {
      expect(pendingEmailChange(metadata, current, NOW)).toBeNull();
    }
    expect(
      pendingEmailChange({ [EMAIL_CHANGE_KEY]: { email: 'x', at: NOW } }, current, NOW),
    ).toBeNull();
  });
});

describe('emailChangeBlocker', () => {
  const ask = (email: string, metadata: unknown, now: number) =>
    emailChangeBlocker({ currentEmail: current, email, metadata, now });

  it('refuses the address the account already has', () => {
    expect(ask(current, {}, NOW)).toBe(emailChangeCopy.errors.same);
  });

  it('waits between two requests, whatever the address and even once done', () => {
    const wait = emailChangeCopy.errors.wait(RESEND_COOLDOWN_SECONDS - 10);
    expect(ask('nueva@empresa.mx', asked(), NOW + 10_000)).toBe(wait);
    expect(ask('otra@empresa.mx', asked(), NOW + 10_000)).toBe(wait);
    expect(ask('otra@empresa.mx', asked(current), NOW + 10_000)).toBe(wait);
    expect(ask('otra@empresa.mx', asked(), NOW + MINUTE)).toBeNull();
    expect(ask('otra@empresa.mx', {}, NOW)).toBeNull();
  });
});

describe('what a confirmation did', () => {
  it('reads the answer of Auth', () => {
    expect(emailChangeOutcome({ error: { code: 'otp_expired' }, session: null })).toBe('error');
    expect(emailChangeOutcome({ error: null, session: null })).toBe('half');
    expect(emailChangeOutcome({ error: null, session: {} })).toBe('done');
  });

  it('reads the redirect of the default link', () => {
    const outcome = (query: string) => {
      const params = new URLSearchParams(query);
      return emailChangeRedirectOutcome((name) => params.has(name));
    };
    expect(outcome('message=Confirmation+link+accepted')).toBe('half');
    expect(outcome('code=0374c6df-97d5-4d7b-b3be-f73c2c4eae80')).toBe('done');
    expect(outcome('error=access_denied&error_code=otp_expired')).toBe('error');
    expect(outcome('')).toBeNull();
  });
});

describe('the words after asking', () => {
  it('never say that the messages went out, nor why an address does not work', () => {
    const { request, errors } = emailChangeCopy;
    const said = [
      request.asked('a@b.mx', '12:00'),
      request.inboxes('a@b.mx', 'c@d.mx'),
      request.missing,
      request.still('a@b.mx'),
      ...Object.values(errors).map((text) => (typeof text === 'function' ? text(2) : text)),
    ].join(' ');
    expect(said).toContain('Si ese correo se puede usar');
    expect(said).not.toMatch(/te enviamos|ya existe|registrad|en uso|otra cuenta/iu);
  });
});

describe('supabase/templates/email-change.html', () => {
  const html = readFileSync(
    new URL('../../../supabase/templates/email-change.html', import.meta.url),
    'utf8',
  );
  it('has the code and the link of the message, and not the current address', () => {
    expect(html).toContain('{{ .Token }}');
    expect(html).toContain('{{ .SiteURL }}/confirmar-correo?token_hash={{ .TokenHash }}');
    // A mistyped new address belongs to a stranger: they do not learn whose change it is.
    expect(html).not.toContain('{{ .Email }}');
  });
});
