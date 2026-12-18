// Permission prompts shown by iOS and Android. app.config.ts imports this file
// directly (outside the bundler), so it must not import anything.
//
// Only native OS prompts live here. The labels of the Logistics staff
// permissions (tabs and features, web only) are in `./logistics.ts`.

/** Native permission prompts of the mobile app (expo-image-picker, B18; expo-camera, W4). */
export const permissionCopy = {
  /**
   * Documents (B18), trip evidence (B23): pickup, delivery and incident
   * photos, and the QR on the back of the INE (W4, D16-E4).
   */
  camera:
    'Usamos la cámara para fotografiar tus documentos, los de tu flota y la evidencia de recolección, entrega e incidencias de tus viajes, y para leer el QR de la INE.',
  photos: 'Usamos tus fotos para subir documentos de tu empresa y tu flota.',
  /** Foreground only (B21): each status change of a trip keeps where it happened (D11). */
  locationWhenInUse:
    'Usamos tu ubicación al registrar cada cambio de estado de tu viaje (salida, llegadas, carga y descarga) y en cada foto de evidencia.',
  /**
   * "Always" (B22, iOS NSLocationAlwaysAndWhenInUseUsageDescription): the
   * App Store asks that it says what is tracked, when and who sees it.
   */
  locationAlways:
    'Durante un viaje activo compartimos tu ubicación, también con la app cerrada, para que tu transportista y el cliente sigan la carga. Se detiene sola al entregar y nunca se usa fuera de un viaje.',
} as const;
