export const logisticsAssistantCopy = {
  title: 'Asistente de logística',
  description: 'Pregúntame sobre tu flota, tus viajes, tus cargas y tus finanzas.',
  openButtonLabel: 'Abrir asistente',
  closeButtonLabel: 'Cerrar asistente',
  placeholder: 'Escribe tu pregunta…',
  sendButtonLabel: 'Enviar',
  inputLabel: 'Mensaje para el asistente',
  suggestionsTitle: 'Preguntas sugeridas',
  suggestedQuestions: [
    '¿Qué camiones están en descarga?',
    '¿Qué viajes me recomiendas?',
    '¿Cómo va mi flota?',
  ],
  emptyState: 'Elige una pregunta sugerida o escribe la tuya para empezar.',
  userLabel: 'Tú',
  assistantLabel: 'Asistente',
  loading: 'Consultando tus datos…',
  error: 'No pudimos obtener una respuesta. Intenta de nuevo en un momento.',
  notConfigured: 'El asistente no está disponible por ahora.',
  limitReached: 'Llegaste al límite de consultas. Espera unos minutos e intenta de nuevo.',
  disclaimer:
    'Las respuestas se basan en los datos actuales de tu operación y pueden cambiar. Verifica la información importante antes de decidir.',
} as const;

export type LogisticsAssistantCopy = typeof logisticsAssistantCopy;