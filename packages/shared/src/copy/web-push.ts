// Browser notifications of Logística (M4): the button in Notificaciones and
// the text a notice shows on the device.
import type { NotificationType } from '../enums';
import { notificationContent, type NotificationContent } from './notifications';

export const webPushCopy = {
  title: 'Avisos en este dispositivo',
  description:
    'Recibe los avisos como notificación del navegador, aunque no tengas la página abierta. No muestran montos.',
  activate: 'Activar avisos en este dispositivo',
  deactivate: 'Desactivar',
  active: 'Los avisos están activados en este dispositivo.',
  blocked:
    'El navegador tiene bloqueados los avisos de esta página. Permítelos en la configuración del navegador y vuelve a intentar.',
  dismissed: 'No se activaron: el navegador no recibió el permiso.',
  failed: 'No pudimos activar los avisos en este dispositivo. Intenta de nuevo.',
  deactivateFailed: 'No pudimos desactivar los avisos. Intenta de nuevo.',
  iphone:
    'En iPhone y iPad, primero agrega esta página a la pantalla de inicio (Compartir, "Agregar a inicio") y ábrela desde ahí.',
  /**
   * Static files of apps/web/public cannot import this: web-push-sw.js repeats
   * `fallback` and logistica.webmanifest `app`. service-worker.test.ts fails
   * if they differ.
   */
  fallback: { title: 'Tienes un aviso nuevo', body: 'Ábrelo en Notificaciones.' },
  app: { name: 'Transporte de carga: Logística', shortName: 'Logística' },
} as const;

/**
 * What a browser notice may be written from. It shows on a locked screen, so
 * nothing else of the data reaches its text: no amount, no name of a person
 * or company, nothing somebody typed. A list of what is allowed, so a field a
 * new notice adds stays out until it is reviewed here.
 */
const LOCK_SCREEN_KEYS = [
  'originCity',
  'destinationCity',
  'kind',
  'eventType',
  'status',
  'approved',
  'daysLeft',
  'logistics',
  'urgent',
] as const;

/** Title and body of a browser notice: the ones of the inbox, without the sensitive details. */
export function webPushNotificationContent(
  type: NotificationType,
  data: unknown,
): NotificationContent {
  const source = typeof data === 'object' && data !== null ? (data as Record<string, unknown>) : {};
  const safe = Object.fromEntries(
    LOCK_SCREEN_KEYS.filter((key) => Object.hasOwn(source, key)).map((key) => [key, source[key]]),
  );
  return notificationContent(type, safe);
}
