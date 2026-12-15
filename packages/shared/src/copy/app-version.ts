// Spanish copy of the minimum version of the app (AWS17): the screen of an
// outdated app and the section of /admin/ajustes.
import { PLATFORM_NAME } from './brokered';

/** The only screen of an app older than the minimum version. */
export const appUpdateCopy = {
  title: 'Actualiza la app',
  body: 'Esta versión ya no funciona. Instala la más reciente para seguir usando tu cuenta.',
  saved: 'Lo que guardaste sin conexión sigue en este teléfono. Actualiza sin borrar la app.',
  update: 'Actualizar',
  /** Without a link set by the admin, or when the phone could not open it. */
  noLink: {
    ios: `Busca ${PLATFORM_NAME} en App Store o TestFlight y toca Actualizar.`,
    android: `Busca ${PLATFORM_NAME} en Google Play y toca Actualizar.`,
  },
  retry: 'Revisar otra vez',
  version: (version: string, minVersion: string) =>
    `Tienes la versión ${version}. Se necesita la ${minVersion} o una más nueva.`,
} as const;

/** Admin → Ajustes: the minimum version and where to update. */
export const appVersionSettingsCopy = {
  section: 'Versión de la app',
  description:
    'La app con una versión menor a la mínima se bloquea y solo pide actualizar. Antes de subirla, revisa que la versión nueva ya se pueda instalar: si no, nadie podrá entrar.',
  minVersion: { ios: 'Versión mínima en iPhone', android: 'Versión mínima en Android' },
  minVersionHint: 'Tres números, por ejemplo 0.2.0. Vacía: no se bloquea ninguna.',
  minVersionInvalid: 'Escribe la versión con tres números, por ejemplo 0.2.0.',
  updateUrl: {
    ios: 'Enlace para actualizar en iPhone',
    android: 'Enlace para actualizar en Android',
  },
  updateUrlHint: {
    ios: 'El de App Store o TestFlight. Lo abre el botón Actualizar.',
    android: 'El de Google Play o el de la build en Expo. Lo abre el botón Actualizar.',
  },
  updateUrlInvalid: 'Pega un enlace https de App Store, TestFlight, Google Play o Expo (expo.dev).',
} as const;
