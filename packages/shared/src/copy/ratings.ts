// Spanish copy of the ratings at the end of a trip and of the publishing pause (N7).
import type { RatingSubject } from '../enums';

const count = (n: number) => (n === 1 ? '1 evaluación' : `${n} evaluaciones`);
const stars = (n: number) => (n === 1 ? '1 estrella' : `${n} estrellas`);
const average = (n: number) => n.toFixed(1);
/** An average in words: "1.0 estrella" is never said, since it is a mean. */
const stars1 = (n: number) => `${average(n)} estrellas`;

export const ratingsCopy = {
  nav: 'Evaluaciones',
  stars,
  count,
  average,
  /** "4.5 (12)": the short form next to a name; `summaryLabel` is what a reader hears. */
  short: (avg: number, n: number) => `${average(avg)} (${n})`,
  summaryLabel: (avg: number, n: number) => `${average(avg)} de 5 estrellas, ${count(n)}`,
  none: 'Sin evaluaciones',
  form: {
    title: {
      carrier: 'Evalúa al transportista',
      coordinator: 'Evalúa al coordinador',
      operator: 'Evalúa al operador',
    } satisfies Record<RatingSubject, string>,
    question: {
      carrier: (name: string) => `¿Cómo fue el servicio de ${name} en este viaje?`,
      coordinator: (name: string) => `¿Cómo coordinó ${name} este viaje?`,
      operator: (name: string) => `¿Cómo hizo ${name} este viaje?`,
    } satisfies Record<RatingSubject, (name: string) => string>,
    chooseCoordinator: 'Varios coordinadores llevaron este viaje. Elige a quién evalúas.',
    coordinator: 'Coordinador',
    /** Who will read it, said before sending. */
    audience: {
      carrier:
        'Las estrellas las ven los clientes y Logística. El comentario lo leen tu empresa y Logística. El Gerente del transportista también lee tus estrellas y tu comentario, con el mes, pero no le decimos qué empresa lo escribió ni de qué viaje es.',
      coordinator: 'La ven el Gerente y ese coordinador.',
      operator: 'La ven el Gerente, los coordinadores del operador y el operador.',
    } satisfies Record<RatingSubject, string>,
    stars: 'Estrellas',
    comment: 'Comentario (opcional)',
    final: 'Una vez enviada no se puede cambiar.',
    send: 'Enviar evaluación',
    sending: 'Enviando…',
    sent: 'Guardamos tu evaluación.',
  },
  given: {
    title: {
      carrier: 'Evaluación del transportista',
      coordinator: 'Evaluación del coordinador',
      operator: 'Evaluación del operador',
    } satisfies Record<RatingSubject, string>,
    at: (date: string) => `Enviada el ${date}`,
  },
  errors: {
    chooseStars: 'Elige de 1 a 5 estrellas.',
    choosePerson: 'Elige a quién evalúas.',
    alreadyRated: 'Este viaje ya tiene tu evaluación.',
    notFinished: 'Podrás evaluar cuando el viaje se entregue.',
    notAllowed: 'No puedes evaluar este viaje.',
    generic: 'No pudimos guardar la evaluación. Inténtalo de nuevo.',
    loadFailed: 'No pudimos cargar las evaluaciones. Inténtalo de nuevo.',
  },
  staff: {
    title: 'Evaluaciones',
    managerDescription:
      'Lo que los clientes opinan de tu empresa y las estrellas de tus coordinadores y operadores. Las de tu equipo no las ven los clientes ni Logística.',
    coordinatorDescription:
      'Las estrellas que te dio el Gerente y las de los operadores de tus unidades de negocio.',
    coordinators: 'Coordinadores',
    own: 'Tu evaluación',
    operators: 'Operadores',
    noCoordinators: 'Todavía no hay coordinadores en tu empresa.',
    noOperators: 'Todavía no hay operadores.',
    latest: 'Viajes evaluados',
    latestOf: (name: string) => `Viajes evaluados de ${name}`,
    all: 'Ver todos',
    empty: 'Todavía no hay viajes evaluados.',
    emptyHint: 'Se evalúa desde el detalle de cada viaje, cuando ya se entregó.',
    trip: (folio: string) => `Viaje ${folio}`,
    person: 'Persona',
    rating: 'Evaluación',
    comment: 'Comentario',
    date: 'Fecha',
    noComment: 'Sin comentario',
    older: 'Ver anteriores',
    formerMember: 'Ya no está en tu equipo',
  },
  /** What the clients say of the carrier, for its Gerente (Q3, N-D23-E1). */
  company: {
    title: 'Calificación de tu empresa',
    description:
      'Las estrellas y los comentarios de tus clientes. Solo los ve el Gerente, sin el nombre del cliente ni el viaje.',
    empty: 'Ningún cliente ha evaluado a tu empresa.',
    emptyHint: 'El cliente puede evaluarla cuando su viaje se entrega.',
    noneShared: 'Todavía no hay comentarios que puedas leer.',
    month: 'Mes',
    /** Ratings from when the form said that only the client and Logística read the comment. */
    notShown: (n: number) =>
      n === 1
        ? '1 evaluación cuenta en el promedio y no se muestra: el cliente la envió cuando su comentario solo lo leía Logística.'
        : `${n} evaluaciones cuentan en el promedio y no se muestran: los clientes las enviaron cuando su comentario solo lo leía Logística.`,
  },
  operator: {
    title: 'Mis evaluaciones',
    description: 'Las que te dieron al terminar tus viajes.',
    empty: 'Todavía no tienes evaluaciones.',
  },
  logistics: {
    title: 'Evaluaciones de los clientes',
    empty: 'Ningún cliente ha evaluado a este transportista.',
    note: 'Los demás clientes ven el promedio y cuántas evaluaciones tiene, sin comentarios. El Gerente del transportista lee los comentarios nuevos, sin saber de qué cliente ni de qué viaje son.',
  },
  hold: {
    title: 'Publicación de cargas',
    /** The mark of a paused carrier in a list. */
    mark: 'Sin publicación',
    active: 'Este transportista recibe las cargas nuevas.',
    held: 'Este transportista no recibe cargas nuevas.',
    /** When it sets itself (Z1). */
    rule: (min: number, n: number) =>
      `Se detiene sola cuando su promedio baja de ${stars1(min)} con ${count(n)} o más.`,
    ruleChange: 'Cambiar en Equipo',
    help: 'Al detenerla deja de ver las cargas publicadas y no puede ofertar en otras nuevas. Sus viajes y las negociaciones que ya tiene abiertas siguen igual.',
    reason: 'Motivo',
    reasonHint: 'Queda en el historial. El transportista no lo ve.',
    releaseReason: 'Motivo para reanudar (opcional)',
    stop: 'Detener publicación',
    stopTitle: '¿Detener la publicación a este transportista?',
    stopBody:
      'Dejará de ver las cargas nuevas hasta que alguien la reanude. Sus viajes en curso no cambian.',
    stopConfirm: 'Detener',
    resume: 'Reanudar publicación',
    resumeTitle: '¿Reanudar la publicación a este transportista?',
    resumeBody:
      'Volverá a ver las cargas publicadas de inmediato. Para detenerla sola otra vez contarán únicamente las evaluaciones que reciba desde ahora.',
    resumeConfirm: 'Reanudar',
    stopped: 'Detuvimos la publicación a este transportista.',
    resumed: 'Reanudamos la publicación a este transportista.',
    history: 'Historial',
    /** Why the ratings stopped it, with the numbers of that day (Z1). */
    byRating: (avg: number, n: number, min: number) =>
      `Promedio de ${stars1(avg)} en ${count(n)}. El mínimo era ${average(min)}.`,
    stoppedByRating: (date: string) => `Se detuvo sola el ${date}`,
    stoppedBy: (name: string, date: string) => `Detenida por ${name} el ${date}`,
    resumedBy: (name: string, date: string) => `Reanudada por ${name} el ${date}`,
    someone: 'una cuenta de Logística',
    notice: {
      title: 'Un transportista dejó de recibir cargas',
      body: (company: string | null, avg: number | null, n: number | null) =>
        `${company ?? 'Un transportista'} bajó del promedio mínimo${
          avg !== null && n !== null ? `: ${stars1(avg)} en ${count(n)}` : ''
        }. Ya no recibe cargas nuevas; sus viajes siguen igual. Puedes reanudarlo en su ficha.`,
    },
    /** The two numbers of the principal, in Equipo (Z1). */
    policy: {
      title: 'Pausa por calificación',
      description:
        'Si el promedio que le dan los clientes a un transportista baja del mínimo, deja de recibir cargas nuevas. Sus viajes y las negociaciones que ya tiene abiertas siguen igual. Te avisamos, y tú decides si lo reanudas desde su ficha en Directorio.',
      average: 'Promedio mínimo (estrellas)',
      averageHint: 'De 1 a 5, con un decimal si quieres. Con 1 ningún transportista se detiene.',
      ratings: 'Evaluaciones necesarias',
      ratingsHint: 'De 1 a 100. Con menos, el promedio todavía no cuenta.',
      note: 'Un cambio cuenta desde la siguiente evaluación de cada transportista. Al guardarlo no se detiene ni se reanuda a nadie.',
      submit: 'Guardar pausa por calificación',
      pending: 'Guardando…',
      saved: 'Pausa por calificación guardada.',
      errors: {
        average: 'Escribe un promedio de 1 a 5, por ejemplo 3 o 3.5.',
        ratings: 'Escribe un número entero de 1 a 100.',
        notAllowed: 'Solo el principal de Logística cambia la pausa por calificación.',
        generic: 'No pudimos guardar la pausa por calificación. Inténtalo de nuevo.',
      },
    },
    errors: {
      reason: 'Escribe un motivo de al menos 3 letras.',
      alreadyHeld: 'La publicación a este transportista ya estaba detenida.',
      notHeld: 'La publicación a este transportista ya estaba activa.',
      notAllowed: 'No tienes permiso para detener o reanudar la publicación.',
      generic: 'No pudimos guardar el cambio. Inténtalo de nuevo.',
    },
  },
} as const;
