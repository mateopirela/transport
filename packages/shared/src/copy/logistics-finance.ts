// Spanish copy of Finanzas of Logística (L11, ola L): the panel, the costs, the
// budget, the profitability of each trip and the reports. The principal reads
// it, and the employees he gives finance.view (M1b).
import type {
  FinanceAgingBucket,
  FinanceBudgetKind,
  FinanceExpenseKind,
} from '../logistics-finance';

/** The cost types, as the principal reads them. `fixed_payment` is the payment of a recurring cost. */
export const financeKindLabels: Record<FinanceExpenseKind | 'fixed_payment', string> = {
  fuel: 'Combustible',
  tolls: 'Casetas',
  maintenance: 'Mantenimiento',
  payroll: 'Nómina',
  insurance: 'Seguros',
  rent: 'Renta',
  software: 'Software',
  marketing: 'Marketing',
  taxes: 'Impuestos',
  financial: 'Gastos financieros',
  other: 'Otros',
  fixed_payment: 'Pago de un costo fijo',
};

export const financeAgingLabels: Record<FinanceAgingBucket, string> = {
  not_due: 'Por vencer',
  '1_30': '1 a 30 días',
  '31_60': '31 a 60 días',
  '61_90': '61 a 90 días',
  over_90: 'Más de 90 días',
  no_due_date: 'Sin fecha de vencimiento',
};

export const logisticsFinanceCopy = {
  title: 'Finanzas',
  description: 'Ingresos, costos, presupuesto y rentabilidad.',
  views: {
    label: 'Vistas de Finanzas',
    panel: 'Panel',
    expenses: 'Gastos',
    budget: 'Presupuesto',
    profitability: 'Rentabilidad',
    reports: 'Reportes',
    payments: 'Por autorizar',
    movements: 'Cobros y pagos',
  },
  filters: {
    label: 'Filtros',
    year: 'Año',
    month: 'Mes',
    allYear: 'Todo el año',
    client: 'Cliente',
    allClients: 'Todos los clientes',
    kind: 'Tipo de gasto',
    allKinds: 'Todos los tipos',
    apply: 'Filtrar',
    clear: 'Quitar filtros',
  },
  kinds: financeKindLabels,
  aging: financeAgingLabels,
  kindLabel: (kind: string): string => (financeKindLabels as Record<string, string>)[kind] ?? kind,
  revenueLabel: 'Ingresos',
  /** Both the screen and the file say what accrual and cash are. */
  accrualNote:
    'Devengado: los ingresos y costos cuentan en el mes de la entrega, aunque no se hayan cobrado ni pagado. El flujo de efectivo cuenta lo que se cobró y se pagó, en la fecha en que se movió el dinero.',
  panel: {
    kpis: {
      revenue: 'Ingresos',
      revenueHint: (trips: number) =>
        trips === 1 ? '1 viaje entregado' : `${trips} viajes entregados`,
      margin: 'Margen',
      marginPercent: 'Margen %',
      marginHint: (percent: string) => `${percent} de los ingresos`,
      uafir: 'UAFIR',
      uafirHint: 'Antes de impuestos y gastos financieros',
      net: 'Resultado neto',
      netHint: 'Después de impuestos y gastos financieros',
    },
    accrualTitle: 'Utilidad por mes (devengado)',
    accrualColumns: {
      month: 'Mes',
      revenue: 'Ingresos',
      carrierCost: 'Costo de transportistas',
      tripExpenses: 'Gastos de viaje',
      margin: 'Margen',
      marginPercent: 'Margen %',
      operating: 'Gastos operativos',
      fixed: 'Costos fijos',
      uafir: 'UAFIR',
      uafirCumulative: 'UAFIR acumulada',
      net: 'Resultado neto',
    },
    cashTitle: 'Flujo de efectivo (cobrado y pagado)',
    cashColumns: {
      month: 'Mes',
      collected: 'Cobrado a clientes',
      carriers: 'Pagado a transportistas',
      expenses: 'Gastos pagados',
      fixed: 'Costos fijos pagados',
      net: 'Flujo neto',
      cumulative: 'Flujo acumulado',
    },
    openTitle: 'Cuentas por cobrar y por pagar',
    receivable: 'Por cobrar',
    payable: 'Por pagar',
    receivableHint: 'Lo que te deben los clientes',
    payableHint: 'Lo que debes a los transportistas',
    overdue: 'Vencido por cobrar',
    overdueHint: (count: number) =>
      count === 1 ? '1 partida con atraso' : `${count} partidas con atraso`,
    openColumns: {
      kind: 'Tipo',
      counterparty: 'Empresa',
      dueOn: 'Vence',
      daysOverdue: 'Días de atraso',
      aging: 'Antigüedad',
      amount: 'Monto',
    },
    /** What each client owes and what each carrier is owed (Y1). */
    balances: {
      receivable: 'Saldo por cliente',
      payable: 'Saldo por transportista',
      receivableEmpty: 'Ningún cliente te debe.',
      payableEmpty: 'No le debes a ningún transportista.',
      heldNote:
        'Lo retenido ya venció, pero espera a que el cliente pague. Está incluido en lo vencido.',
      columns: {
        kind: 'Tipo',
        client: 'Cliente',
        carrier: 'Transportista',
        company: 'Empresa',
        trips: 'Viajes',
        overdue: 'Vencido',
        held: 'Retenido',
        balance: 'Saldo',
      },
    },
    agingTitle: 'Antigüedad',
    agingColumns: { bucket: 'Antigüedad', receivable: 'Por cobrar', payable: 'Por pagar' },
    kindNames: { receivable: 'Por cobrar', payable: 'Por pagar' },
    openEmpty: 'No hay nada pendiente de cobrar ni de pagar.',
    emptyMonth: 'Este periodo no tiene ingresos ni costos todavía.',
  },
  expenses: {
    addTitle: 'Agregar un gasto',
    editTitle: 'Editar el gasto',
    listTitle: 'Gastos',
    listEmpty: 'No hay gastos en este periodo.',
    columns: {
      date: 'Fecha',
      kind: 'Tipo',
      description: 'Descripción',
      trip: 'Viaje',
      paid: 'Pagado',
      amount: 'Monto',
      actions: 'Acciones',
    },
    noTrip: 'Gasto de operación',
    unpaid: 'Por pagar',
    fields: {
      spentOn: 'Fecha del gasto',
      amount: 'Monto',
      amountHint: 'En pesos, por ejemplo 1,250.50.',
      kind: 'Tipo',
      description: 'Descripción',
      trip: 'Viaje (opcional)',
      tripHint: 'Un gasto de un viaje se descuenta de su margen. Sin viaje es un gasto operativo.',
      noTrip: 'Sin viaje',
      paidOn: 'Fecha de pago (opcional)',
      paidOnHint: 'Déjala vacía si todavía no se paga.',
    },
    submit: 'Guardar gasto',
    submitEdit: 'Guardar cambios',
    pending: 'Guardando…',
    cancelEdit: 'Cancelar',
    edit: 'Editar',
    delete: 'Eliminar',
    deleteTitle: '¿Eliminar este gasto?',
    deleteDescription: (what: string) =>
      `Se elimina "${what}" y cambian los números del mes. La bitácora conserva el registro.`,
    deleteConfirm: 'Sí, eliminar',
    deletePending: 'Eliminando…',
    saved: 'Gasto guardado.',
    deleted: 'Gasto eliminado.',
    fixed: {
      title: 'Costos fijos',
      description: 'Se cuentan cada mes del periodo en que aplican.',
      empty: 'Todavía no hay costos fijos.',
      addTitle: 'Agregar un costo fijo',
      editTitle: 'Editar el costo fijo',
      columns: {
        name: 'Nombre',
        kind: 'Tipo',
        amount: 'Monto al mes',
        period: 'Periodo',
        actions: 'Acciones',
      },
      fields: {
        name: 'Nombre',
        amount: 'Monto al mes',
        kind: 'Tipo',
        startsOn: 'Primer mes',
        startsOnHint: 'Cualquier día de ese mes.',
        endsOn: 'Último mes (opcional)',
        endsOnHint: 'Déjalo vacío si no tiene fin.',
      },
      since: (from: string) => `Desde ${from}`,
      range: (from: string, to: string) => `${from} a ${to}`,
      submit: 'Guardar costo fijo',
      saved: 'Costo fijo guardado.',
    },
  },
  budget: {
    title: (month: string) => `Presupuesto de ${month}`,
    description:
      'Un monto al mes por tipo de gasto y la meta de ingresos. Déjalo vacío si no aplica.',
    editTitle: 'Presupuesto del mes',
    revenueTarget: 'Meta de ingresos',
    submit: 'Guardar presupuesto',
    pending: 'Guardando…',
    saved: 'Presupuesto guardado.',
    yearHint: (month: string) =>
      `El presupuesto es de un mes. Estás viendo ${month}; elige otro mes arriba para cambiarlo.`,
    actualTitle: 'Presupuesto contra real',
    columns: {
      kind: 'Concepto',
      budget: 'Presupuesto',
      actual: 'Real',
      variance: 'Diferencia',
      status: 'Estado',
    },
    empty: 'Este mes no tiene presupuesto ni movimientos.',
    noBudget: 'Sin presupuesto',
    status: {
      within: 'Dentro del presupuesto',
      over: 'Se pasó',
      under: 'Por debajo',
      noBudget: 'Sin presupuesto',
    },
    /** For the revenue target, higher is better, so the words flip. */
    revenueStatus: { reached: 'Meta cumplida', below: 'Por debajo de la meta' },
    deleteHint: 'Vaciar un monto quita el presupuesto de ese concepto.',
  },
  profitability: {
    title: 'Rentabilidad por viaje',
    description:
      'Los viajes entregados del periodo, con lo que cobró la plataforma y lo que costó.',
    empty: 'No hay viajes entregados en este periodo.',
    columns: {
      route: 'Ruta',
      client: 'Cliente',
      carrier: 'Transportista',
      delivered: 'Entrega',
      revenue: 'Ingreso',
      carrierCost: 'Costo del transportista',
      expenses: 'Gastos del viaje',
      margin: 'Margen',
      marginPercent: 'Margen %',
    },
    totals: 'Total',
  },
  /** Cobros y pagos (M1b): what clients paid and what carriers were paid. */
  movements: {
    recordTitle: 'Por registrar',
    recordDescription:
      'Lo que falta por cobrar a los clientes y por pagar a los transportistas. El pago al transportista aparece cuando el cliente ya pagó completo o cuando su pago rápido está autorizado.',
    recordCount: (n: number) => (n === 1 ? '1 pendiente' : `${n} pendientes`),
    recordEmpty: 'No hay nada por cobrar ni por pagar.',
    search: 'Buscar por empresa, ciudad o viaje',
    searchSubmit: 'Buscar',
    searchClear: 'Quitar búsqueda',
    searchEmpty: 'Nada pendiente coincide con tu búsqueda.',
    kinds: { client_to_fulmis: 'Cobro', fulmis_to_carrier: 'Pago' },
    openForm: { client_to_fulmis: 'Registrar cobro', fulmis_to_carrier: 'Registrar pago' },
    owed: { client_to_fulmis: 'Debe el cliente', fulmis_to_carrier: 'Se le debe' },
    fields: {
      route: 'Ruta',
      dueOn: 'Vence',
      delivered: 'Entregado',
      noDate: 'Sin fecha',
      notDelivered: 'Sin entregar',
    },
    amountHint: (owed: string) => `Faltan ${owed}. Puedes registrar una parte.`,
    saved: 'Listo: quedó registrado. Lo ves abajo, en "Registrados".',
    listTitle: 'Registrados',
    listEmpty: 'Todavía no hay cobros ni pagos registrados.',
    columns: {
      date: 'Fecha',
      kind: 'Tipo',
      counterparty: 'Empresa',
      route: 'Ruta',
      reference: 'Clave SPEI',
      recordedBy: 'Lo registró',
      amount: 'Monto',
    },
    unknownPerson: 'Cuenta eliminada',
    previous: 'Anteriores',
    next: 'Siguientes',
    page: (page: number, pages: number) => `Página ${page} de ${pages}`,
    readOnly: 'Puedes ver lo registrado. Para registrar cobros y pagos te falta el permiso.',
    notAllowed: 'No tienes permiso para registrar cobros y pagos.',
  },
  reports: {
    title: 'Reportes',
    description:
      'La ganancia del periodo por cliente, por transportista y por ruta, y las entregas y cancelaciones.',
    profit: {
      client: 'Ganancia por cliente',
      carrier: 'Ganancia por transportista',
      route: 'Ganancia por ruta',
    },
    profitColumns: {
      client: 'Cliente',
      carrier: 'Transportista',
      route: 'Ruta',
      trips: 'Viajes',
      revenue: 'Ingresos',
      cost: 'Costos',
      margin: 'Margen',
      marginPercent: 'Margen %',
    },
    profitEmpty: 'No hay viajes entregados en este periodo.',
    deliveries: {
      title: 'Entregas y cancelaciones',
      columns: {
        month: 'Mes',
        delivered: 'Entregados',
        cancelled: 'Cancelados',
        rate: 'Cancelaciones %',
      },
      total: 'Total',
      reasonsTitle: 'Motivos de cancelación',
      reasonColumns: { reason: 'Motivo', count: 'Viajes' },
      noReason: 'Sin motivo',
      loadsCancelled: 'Cargas canceladas antes de contratar',
      empty: 'No hay entregas ni cancelaciones en este periodo.',
    },
  },
  export: {
    label: 'Descargar Excel',
    hint: 'Un archivo .xlsx con todo lo que ves en el periodo.',
    fileName: (period: string) => `finanzas-${period}.xlsx`,
    sheets: {
      summary: 'Resumen',
      accrual: 'Devengado',
      cash: 'Flujo',
      balances: 'Saldos por empresa',
      open: 'Por cobrar y pagar',
      expenses: 'Gastos',
      fixed: 'Costos fijos',
      budget: 'Presupuesto',
      trips: 'Viajes',
      client: 'Por cliente',
      carrier: 'Por transportista',
      route: 'Por ruta',
      deliveries: 'Entregas',
    },
    periodLabel: 'Periodo',
    amountsNote: 'Montos en pesos mexicanos.',
    /** The same tables, one per file, for Google Sheets (Y1). */
    csv: {
      title: 'Descargar para Google Sheets (CSV)',
      help: 'Cada archivo trae una tabla. En Google Sheets, ábrelo con Archivo, Importar, Subir.',
      files: {
        balances: {
          label: 'Saldos por empresa',
          help: 'Lo que debe cada cliente y lo que se le debe a cada transportista, al día de hoy.',
          fileName: 'saldos',
        },
        open: {
          label: 'Por cobrar y por pagar',
          help: 'Cada viaje pendiente de cobro o de pago con su vencimiento, al día de hoy.',
          fileName: 'pendientes',
        },
        trips: {
          label: 'Viajes',
          help: 'Los viajes entregados del periodo, con ingreso, costo y margen.',
          fileName: 'viajes',
        },
        expenses: {
          label: 'Gastos',
          help: 'Los gastos del periodo.',
          fileName: 'gastos',
        },
        accrual: {
          label: 'Utilidad por mes',
          help: 'Ingresos, costos y UAFIR de cada mes del periodo.',
          fileName: 'utilidad',
        },
        cash: {
          label: 'Flujo de efectivo',
          help: 'Lo cobrado y lo pagado en cada mes del periodo.',
          fileName: 'flujo',
        },
      },
      fileName: (file: string, date: string) => `finanzas-${file}-${date}.csv`,
      unknown: 'Ese archivo no existe.',
    },
  },
  errors: {
    notAllowed: 'No tienes permiso para hacer este cambio en Finanzas.',
    notFound: 'No encontramos ese registro. Puede que ya no exista.',
    future: 'Un gasto no puede tener una fecha futura.',
    invalid: 'Revisa los datos: falta algo o no es válido.',
    generic: 'No pudimos guardar el cambio. Inténtalo de nuevo.',
  },
  validation: {
    date: 'Escribe una fecha válida.',
    amount: 'Escribe un monto mayor a cero, con hasta dos decimales.',
    budgetAmount: 'Escribe un monto válido, con hasta dos decimales.',
    description: 'Escribe una descripción de hasta 200 caracteres.',
    name: 'Escribe un nombre de hasta 120 caracteres.',
    kind: 'Elige un tipo.',
    month: 'Elige un mes válido.',
    endsBeforeStart: 'El último mes no puede ser anterior al primero.',
  },
} as const;

/** Spanish message for the stable errors of the finance RPCs (by SQLSTATE). */
export function logisticsFinanceErrorText(
  code: string | null | undefined,
  message?: string | null,
): string {
  const e = logisticsFinanceCopy.errors;
  if (code === '42501') return e.notAllowed;
  if (code === 'P0002') return e.notFound;
  if (code === '22023') return message?.includes('future') ? e.future : e.invalid;
  return e.generic;
}

/** The kind keys a budget form lists, revenue first. */
export function budgetKindLabel(kind: FinanceBudgetKind): string {
  return kind === 'revenue'
    ? logisticsFinanceCopy.budget.revenueTarget
    : logisticsFinanceCopy.kinds[kind];
}
