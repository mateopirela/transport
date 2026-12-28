/* global self, clients */
// Service worker of the browser notifications of Logística (M4). It only shows
// the notice it receives and opens its screen: it handles no requests and
// keeps nothing. The text comes ready, without amounts, from the Edge Function
// dispatch-notifications (webPushPayload).

const INBOX = '/logistica/notificaciones';

/** The screen of a notice: only pages of Logística, never another site. */
function screenOf(path) {
  return typeof path === 'string' &&
    /^\/logistica(?:[/?][\w/?=&%.-]*)?$/.test(path) &&
    !path.includes('..')
    ? path
    : INBOX;
}

self.addEventListener('push', (event) => {
  let notice = {};
  try {
    notice = event.data?.json() ?? {};
  } catch {
    // The browser asks for a visible notification either way.
  }
  const text = (value, fallback) => (typeof value === 'string' && value ? value : fallback);
  event.waitUntil(
    self.registration.showNotification(text(notice.title, 'Tienes un aviso nuevo'), {
      body: text(notice.body, 'Ábrelo en Notificaciones.'),
      // The same notice twice replaces itself.
      tag: text(notice.id, 'logistica'),
      lang: 'es-MX',
      data: { path: screenOf(notice.path) },
    }),
  );
});

self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  const url = new URL(screenOf(event.notification.data?.path), self.location.origin).href;
  event.waitUntil(
    clients.matchAll({ type: 'window', includeUncontrolled: true }).then(async (windows) => {
      const open = windows.find((window) => window.url === url);
      return open ? open.focus() : clients.openWindow(url);
    }),
  );
});
