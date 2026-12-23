import { describe, expect, it } from 'vitest';

import { NOTIFICATION_TYPES } from './enums';
import { webPushNotificationContent } from './copy/web-push';
import { vapidPublicKey, webPushSubscriptionSchema } from './web-push';
import { normalizeWebPushEndpoint } from './web-push-endpoint';

describe('normalizeWebPushEndpoint', () => {
  it.each([
    'https://fcm.googleapis.com/fcm/send/abc:APA91b_x-1',
    'https://updates.push.services.mozilla.com/wpush/v2/gAAAA_x-1',
    'https://web.push.apple.com/QGuQ_x-1',
    'https://wns2-par02p.notify.windows.com/w/?token=BQY%2fAA%3d',
  ])('accepts the push services of the browsers: %s', (endpoint) => {
    expect(normalizeWebPushEndpoint(endpoint)).toBe(endpoint);
  });

  it.each([
    null,
    '',
    'http://fcm.googleapis.com/fcm/send/x',
    'https://169.254.169.254/latest/meta-data',
    'https://localhost/x',
    'https://[::1]/x',
    'https://fcm.googleapis.com.evil.test/x',
    'https://fcm.googleapis.com@evil.test/x',
    'https://fcm.googleapis.com:8443/x',
    'https://fcm.googleapis.com\\@evil.test/x',
    'https://evil.test/a.notify.windows.com/x',
    'https://a.b.notify.windows.com/x',
    'https://fcm.googleapis.com/x\n',
    'https://fcm.googleapis.com/a/../b',
    `https://fcm.googleapis.com/${'x'.repeat(1024)}`,
  ])('refuses anything else: %s', (endpoint) => {
    expect(normalizeWebPushEndpoint(endpoint)).toBeNull();
  });
});

describe('webPushSubscriptionSchema and vapidPublicKey', () => {
  const key = `B${'k'.repeat(86)}`;
  const valid = {
    endpoint: 'https://fcm.googleapis.com/fcm/send/x',
    p256dh: key,
    auth: 's'.repeat(22),
  };

  it('takes a subscription and refuses a malformed one', () => {
    expect(webPushSubscriptionSchema.safeParse(valid).success).toBe(true);
    for (const wrong of [
      { endpoint: 'https://evil.test/x' },
      { p256dh: 'x' },
      { auth: 'x' },
      { auth: undefined },
    ]) {
      expect(webPushSubscriptionSchema.safeParse({ ...valid, ...wrong }).success).toBe(false);
    }
  });

  it('is off without a well-formed key', () => {
    expect(vapidPublicKey(` ${key} `)).toBe(key);
    for (const wrong of [undefined, null, '', 'abc', `A${'k'.repeat(86)}`]) {
      expect(vapidPublicKey(wrong)).toBeNull();
    }
  });
});

describe('webPushNotificationContent', () => {
  it('never shows an amount, a name or free text, whatever the notice carries', () => {
    const secret = 'SECRETO';
    const data = {
      originCity: 'Monterrey',
      destinationCity: 'Guadalajara',
      logistics: true,
      amountCents: 123_456_00,
      ...Object.fromEntries(
        [
          'reason',
          'note',
          'reviewNotes',
          'preview',
          'senderName',
          'requesterName',
          'companyName',
          'shipperName',
          'requirementName',
          'ownerLabel',
          'vehicleLabel',
          'city',
        ].map((name) => [name, secret]),
      ),
    };
    for (const type of NOTIFICATION_TYPES) {
      const { title, body } = webPushNotificationContent(type, data);
      expect(title).not.toBe('');
      expect(body).not.toBe('');
      expect(`${title} ${body}`).not.toMatch(/SECRETO|\$|123|undefined|null/u);
    }
  });

  it('says what happened and where', () => {
    expect(
      webPushNotificationContent('brokered_quote_approved', {
        originCity: 'Monterrey',
        destinationCity: 'Guadalajara',
        amountCents: 100,
      }),
    ).toEqual({
      title: 'El cliente aceptó el precio',
      body: 'Aceptó su precio por la carga Monterrey → Guadalajara. Ya está publicada a los transportistas.',
    });
    expect(webPushNotificationContent('verification_pending', null).title).not.toBe('');
  });
});
