export const operatorAssistantCopy = {
  tabs: {
    inTransit: 'En ruta',
    documents: 'Documentos',
    chat: 'Coordinador',
    assistant: 'Asistente',
    finishTrip: 'Finalizar viaje',
  },

  title: 'Asistente de viaje',
  subtitle: 'Pregunta sin quitar las manos del volante.',

  intents: {
    route: {
      label: 'Ruta y llegada',
      prompt: '¿Cuánto falta para llegar?',
    },
    trip: {
      label: 'Mi viaje',
      prompt: '¿Cuáles son los datos de mi viaje?',
    },
    coordinator: {
      label: 'Coordinador',
      prompt: 'Avisar al coordinador que voy tarde',
    },
    documents: {
      label: 'Documentos',
      prompt: '¿Qué documentos me faltan para entregar?',
    },
    incidents: {
      label: 'Incidente',
      prompt: 'Reportar un incidente',
    },
    instructions: {
      label: 'Instrucciones',
      prompt: '¿Con quién hablo y qué indicaciones hay en el destino?',
    },
  },

  examplePromptsTitle: 'Prueba preguntando',
  examplePrompts: [
    '¿Cuánto falta para llegar?',
    '¿A qué hora llego al destino?',
    '¿Qué documentos me faltan?',
    'Avisar al coordinador que voy 30 min tarde',
    '¿Con quién entrego en el destino?',
    'Reportar un problema con la unidad',
  ],

  input: {
    placeholder: 'Escribe tu pregunta',
    send: 'Enviar',
    sending: 'Enviando…',
  },

  voice: {
    talk: 'Hablar',
    hangUp: 'Terminar',
    cancel: 'Cancelar',
    idle: 'Toca para hablar',
    listening: 'Escuchando…',
    thinking: 'Pensando…',
    speaking: 'Hablando…',
    stopSpeaking: 'Detener respuesta',
    foregroundOnly: 'El asistente de voz solo funciona con la app abierta.',
  },

  transcript: {
    title: 'Conversación',
    empty: 'Aún no hay mensajes.',
    you: 'Tú',
    assistant: 'Asistente',
  },

  confirmation: {
    title: 'Confirma antes de enviar',
    confirm: 'Confirmar',
    dismiss: 'No enviar',
    confirming: 'Enviando…',
    delay: (minutes: number) => `Avisar al coordinador que vas ${minutes} min tarde`,
    incident: (description: string) => `Reportar incidente: ${description}`,
    message: (text: string) => `Enviar al coordinador: “${text}”`,
    sent: 'Listo, avisamos al coordinador.',
    incidentSent: 'Incidente reportado.',
    cancelled: 'No se envió nada.',
  },

  eta: {
    arrivesAt: (time: string) => `Llegas aproximadamente a las ${time}`,
    remaining: (text: string) => `Te faltan ${text}`,
    unknown: 'No pude calcular la hora de llegada.',
    arrived: 'Ya estás en el destino.',
  },

  documents: {
    complete: 'Tienes todos los documentos para entregar.',
    missing: (count: number) =>
      count === 1 ? 'Te falta 1 documento.' : `Te faltan ${count} documentos.`,
  },

  permissions: {
    microphoneTitle: 'Permiso de micrófono',
    microphoneRationale: 'Necesitamos el micrófono para que puedas hablar con el asistente.',
    microphoneDenied: 'No tenemos acceso al micrófono. Actívalo en los ajustes o escribe tu pregunta.',
    openSettings: 'Abrir ajustes',
    allow: 'Permitir micrófono',
    iosUsage: 'Usamos el micrófono para que puedas hablar con el asistente durante tu viaje.',
  },

  states: {
    loading: 'Cargando asistente…',
    noActiveTrip: 'No tienes un viaje en ruta.',
    notInTransit: 'El asistente está disponible solo mientras el viaje está en ruta.',
    disabled: 'El asistente no está disponible por ahora.',
  },

  errors: {
    generic: 'No pude responder. Intenta de nuevo.',
    offline: 'Sin conexión. Revisa tu señal e intenta de nuevo.',
    unavailable: 'El asistente no está disponible por ahora. Puedes usar el chat con el coordinador.',
    rateLimited: 'Hiciste muchas preguntas seguidas. Espera un momento.',
    invalidRequest: 'No entendí la solicitud. Intenta decirlo de otra forma.',
    actionFailed: 'No se pudo enviar. Intenta de nuevo.',
    voiceFailed: 'No pude usar la voz. Escribe tu pregunta.',
    retry: 'Reintentar',
  },

  quickAction: {
    title: 'Viaje en ruta',
    subtitle: 'Abrir mi viaje actual',
  },
} as const;