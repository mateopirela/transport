// Spanish copy of the available trucks of Cargas (L6, ola L). Its own file so it
// does not collide with the other blocks of the wave.
export const logisticsTrucksCopy = {
  /** The two views of the Cargas tab. */
  views: {
    label: 'Vista de Cargas',
    loads: 'Cargas',
    trucks: 'Camiones disponibles',
  },
  title: 'Camiones disponibles',
  description:
    'Las unidades que los transportistas marcaron como libres: de qué tipo son, dónde y desde cuándo. Solo se consultan: la asignación sigue siendo del transportista.',
  filters: {
    label: 'Filtros de camiones',
    unitType: 'Tipo de unidad',
    unitTypeAll: 'Todos',
    location: 'Ubicación',
    locationPlaceholder: 'Ciudad o estado',
    apply: 'Filtrar',
    clear: 'Quitar filtros',
  },
  columns: {
    company: 'Empresa',
    unit: 'Unidad',
    type: 'Tipo',
    capacity: 'Capacidad',
    location: 'Ubicación aproximada',
    availableFrom: 'Disponible desde',
  },
  capacity: (kg: number) => `${new Intl.NumberFormat('es-MX').format(kg)} kg`,
  noCapacity: 'No aplica',
  empty: 'Ahora no hay camiones disponibles.',
  emptyFiltered: 'Ningún camión disponible coincide con los filtros.',
  /** An employee who may open the tab but not read the loads. */
  noView: {
    title: 'No tienes permiso para ver los camiones disponibles.',
    description: 'Pídele al responsable del equipo el permiso para ver cargas.',
  },
} as const;
