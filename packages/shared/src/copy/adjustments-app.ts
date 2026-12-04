// Spanish copy of the app's adjustments of wave T (T3, docs/plan-ajustes.md):
// what the screens of the app need besides the copy T1 left in roads.ts,
// manager-company.ts and auth.ts. In its own file so the web block (T2) and
// the app block (T3) do not edit the same ones.

export const appAdjustmentsCopy = {
  /** The "Flota" tab (D52): its three sections. */
  fleet: {
    /** Accessible name of the control that switches between them. */
    sectionsLabel: 'Sección de Flota',
    /** Registering an operator by hand stays at hand next to the invitation. */
    addOperatorHint:
      'También puedes registrar a un operador sin invitarlo y darle acceso después desde su ficha.',
  },
  /** The home of a Coordinador: Cobranza is the Gerente's (D53), so this indicator takes its place. */
  home: {
    toAssign: 'Por asignar',
    toAssignHint: (count: number) =>
      count === 0 ? 'Ningún viaje espera camión' : 'Viajes sin camión ni operador',
  },
  /** Cobranza opened by someone who is not the Gerente (an old notification, a link). */
  collections: {
    managerOnly: 'Solo el Gerente ve la Cobranza de la empresa.',
  },
  /** The assigned route on the phone (D31-E1). */
  route: {
    /** The step of the operator's block while the route is not confirmed: opens the sheet. */
    review: 'Revisar y confirmar la ruta',
    /** The confirmation needs the server: it is never queued on the phone. */
    offline: 'Necesitas conexión para confirmar la ruta. Intenta de nuevo cuando tengas señal.',
    /** Marker of where the unit is free, on the map of a load. */
    unitStart: (city: string) => `Tu unidad: ${city}`,
    /** "920 km · 6 tramos: 5 de cuota y 1 libre". */
    summary: (distance: string, segments: string) => `${distance} · ${segments}`,
    /** A segment of the list: "Monterrey → Saltillo". */
    segmentEnds: (from: string, to: string) => `${from} → ${to}`,
  },
} as const;
