# Plan de bloque: modo en tránsito del operador y asistente de voz

> Estado: **borrador para confirmación**. Según [CLAUDE.md](../CLAUDE.md), el plan va primero y cada fase se entrega en su propio PR (un PR = un bloque). Las decisiones abiertas están en [decisiones.md](decisiones.md) y deben confirmarse antes de empezar la fase 2.
>
> Antes de implementar, verifica contra `main` los nombres reales de RPC, tablas, funciones edge y el último timestamp de migración. Los nombres de esta página son descriptivos, no definitivos.

## 1. Contexto y objetivo

El operador conduce durante el viaje y necesita resolver cosas sin quitar las manos del volante ni la vista del camino: ver cuánto falta, consultar documentos, avisar al coordinador de un retraso, reportar un incidente o cerrar el viaje.

Hoy la pantalla de viaje del operador (`operator-trip`) muestra todo en una sola vista y no distingue el estado "en tránsito". Este plan agrega:

1. Un **modo en tránsito** con accesos directos a lo que se usa en ruta.
2. Un **asistente** de texto y push-to-talk con herramientas acotadas.
3. Una **llamada de voz en tiempo real** con el asistente.

Principios:

- **Reutilizar, no duplicar.** Documentos, chat y cierre de viaje usan los componentes y RPC que ya existen.
- **Las transiciones de estado solo ocurren por RPC.** El asistente nunca escribe directo en tablas.
- **Las acciones de escritura requieren confirmación del operador** (ver D-asistente-2 en decisiones).
- **Las claves del proveedor nunca llegan al teléfono.** Viven en la función edge y se degrada con elegancia si faltan.
- **Lógica pura en `packages/shared`** con tests de Vitest. Los textos de UI van en `packages/shared/src/copy/`.

## 2. Alcance

Dentro de alcance:

- Barra o pestaña de acciones visible solo cuando el viaje está en tránsito: Documentos, Chat con el coordinador, Asistente y Finalizar viaje.
- Acción rápida opcional en la pantalla de inicio (iOS Quick Action / Android App Shortcut) que abre el viaje en tránsito.
- Asistente con 6 intenciones: ruta/ETA, datos del viaje, coordinador, documentos, incidentes e instrucciones del sitio.
- Herramientas de lectura que consultan RPC existentes.
- Herramientas de escritura (avisar retraso al coordinador, reportar incidente) como **acción propuesta** con tarjeta de confirmación.
- Tabla de auditoría `operator_assistant_events` con RLS y pruebas pgTAP.
- Edge function `operator-assistant` con autenticación, límite de uso por viaje y degradación sin clave.
- Voz: push-to-talk en la fase 2 y tiempo real en la fase 3, detrás de la misma interfaz del hook.
- Permisos de micrófono, copy en español y flujo E2E (Maestro).

## 3. Fuera de alcance

- Uso con la app en segundo plano o con la pantalla bloqueada (la voz solo funciona en primer plano).
- Integración con CarPlay o Android Auto.
- Wake word ("oye asistente") o escucha continua.
- Asistente para roles que no sean operador (coordinador, gerente, cliente).
- Cambios de estado del viaje que el asistente haga por sí mismo, salvo lo ya definido en la tabla de herramientas y con confirmación.
- Navegación giro a giro. La ruta/ETA se calcula y se informa, pero no se reemplaza el navegador.
- Llamadas telefónicas reales al coordinador o al sitio de entrega.
- Traducción a otros idiomas (solo español de México en V1).
- Creación de cuentas o recursos en la nube. Solo se declaran variables de entorno y el código se degrada si faltan.

Todo lo que se encuentre fuera de alcance durante la implementación va a la sección "Seguimiento" del PR.

## 4. Decisiones abiertas

Se detallan en [decisiones.md](decisiones.md) y bloquean la fase indicada:

| Id | Decisión | Bloquea |
| --- | --- | --- |
| D-asistente-1 | Proveedor de voz: speech-to-speech en tiempo real vs. push-to-talk con STT + LLM + TTS | Fases 2 y 3 (dependencias nativas) |
| D-asistente-2 | ¿Puede el asistente actuar solo o debe confirmar siempre? | Fase 2 |
| D-asistente-3 | Retención de transcripciones y audio | Fase 2 (migración) |

Propuesta por defecto mientras no se confirme otra cosa:

- Push-to-talk en la fase 2 y evaluar tiempo real en la fase 3.
- Confirmación obligatoria en toda herramienta de escritura.
- No guardar audio. Guardar solo metadatos del evento (intención, herramienta, confirmado) y no el texto de la transcripción.

## 5. Fases

### Fase 1: modo en tránsito (PR 1)

Objetivo: reducir pasos para lo que el operador hace en ruta, sin IA ni dependencias nativas nuevas.

Entregables:

- `apps/mobile/src/components/in-transit-bar.tsx`: barra de acciones con Documentos, Chat con el coordinador y Finalizar viaje. El botón de Asistente queda oculto o deshabilitado hasta la fase 2, detrás de una bandera.
- `apps/mobile/src/components/operator-trip.tsx`: renderiza la barra solo cuando el viaje está en tránsito y reutiliza `trip-documents`, `chat-panel` y el paso de entrega existentes.
- `apps/mobile/src/components/operator-trip.test.tsx`: la barra aparece solo en tránsito y Finalizar viaje usa el RPC existente.
- `apps/mobile/src/app/(operator)/_layout.tsx`: navegación visible solo con un viaje en tránsito (si aplica).
- `packages/shared/src/copy/`: textos de la barra.
- Opcional: acción rápida en `apps/mobile/app.config.ts` y `package.json` (módulo de quick actions). Requiere un nuevo dev build, así que puede separarse en un PR propio si complica la revisión.

Criterios de aceptación:

- Fuera del estado en tránsito la pantalla se ve igual que hoy.
- Los botones tienen áreas táctiles grandes (mínimo 48 dp) y texto mínimo.
- Finalizar viaje conserva la misma confirmación y los mismos RPC y errores que el flujo actual.
- No hay lógica duplicada de documentos, chat ni cierre.

### Fase 2: asistente de texto y push-to-talk con herramientas (PR 2, posiblemente 2a/2b)

Objetivo: responder consultas y proponer acciones desde texto o voz de mantener-para-hablar.

Entregables, en orden sugerido:

1. **Lógica pura** (`packages/shared/src/operator-assistant.ts` y su test):
   - Las 6 intenciones y los esquemas de herramientas con argumentos validados (por ejemplo `delay_minutes` entre 1 y 600, enumeración de tipo de incidente).
   - Cálculo de ETA y formato de tiempo restante.
   - Lista de verificación de documentos de entrega según el estado del viaje.
   - Constructor de contexto del viaje para el modelo, sin datos sensibles.
   - Lista de herramientas de escritura que requieren confirmación.
2. **Copy** (`packages/shared/src/copy/operator-assistant.ts`, exportado desde `copy/index.ts`): etiquetas, ejemplos ("¿Cuánto falta para llegar?"), textos de confirmación ("Avisar al coordinador que vas 30 min tarde"), estados de escucha/habla/error, permiso de micrófono y sin conexión.
3. **Base de datos** (`supabase/migrations/<timestamp>_operator_assistant.sql` y `supabase/tests/operator_assistant.test.sql`):
   - Tabla `operator_assistant_events` (`trip_id`, `operator_id`, `intent`, `tool`, `confirmed`, `created_at`) con RLS y pgTAP: el operador ve solo los suyos, el coordinador y gerente de la misma empresa ven los de sus viajes, un operador ajeno no ve nada.
   - RPC de lectura del contacto e instrucciones del sitio del viaje, agregando el campo a `loads` si no existe. Permisos probados en pgTAP.
   - Verificar el timestamp real y el esquema vigente. Ejecutar `pnpm db:types` tras la migración.
4. **Edge function** (`infra/functions/edge/entries/operator-assistant.ts`, `catalog.ts`, `functions-stack.ts` y su test, `.env.example`):
   - Autentica al operador y verifica que el viaje esté asignado a él y en tránsito.
   - Límite de uso por viaje.
   - Llama al LLM con los esquemas de herramientas, ejecuta herramientas de lectura contra los RPC existentes y devuelve las de escritura como acción propuesta.
   - Sin clave del proveedor responde 503 con un código de degradación.
   - Solo se declaran los nombres de las variables de entorno, nunca valores.
5. **Cliente móvil**:
   - `operator-assistant-api.ts` (+ test): envía texto o transcripción con `trip_id`, mapea la respuesta y confirma la acción llamando a `chat-api` e `incident-report`. No falla sin red ni con la función deshabilitada.
   - `use-voice-session.ts`: permiso de micrófono, estados escuchando/hablando, cancelar, solo primer plano.
   - `operator-assistant.tsx` (+ test): botón grande de hablar, chips de las 6 intenciones, transcripción y tarjeta de confirmación.
   - `apps/mobile/src/app/(operator)/assistant.tsx` y registro en `_layout.tsx`.
   - Se habilita el botón de Asistente en `in-transit-bar.tsx`.
6. **Configuración nativa**: permiso de micrófono (texto de iOS en español, `RECORD_AUDIO` en Android) y módulos de audio en `app.config.ts` y `package.json`. Requiere un nuevo dev build. Stub de audio en `apps/mobile/test/stubs/audio.ts` con alias en `vitest.config.mts`.
7. **E2E**: `apps/mobile/.maestro/28-operator-assistant.yaml` y los pasos auxiliares en `e2e/support/mobile-steps.ts`, con proveedor simulado.

Criterios de aceptación:

- Ninguna herramienta de escritura se ejecuta sin que el operador toque Confirmar.
- Cada herramienta de escritura confirmada pasa por el chat o el RPC de incidentes existente y deja un evento de auditoría.
- Sin la bandera o sin clave de proveedor, la app oculta o desactiva el asistente y el resto del viaje funciona igual.
- Sin permiso de micrófono se ofrece el modo de texto y chips.
- El contexto enviado al modelo no contiene PII (ver sección 7).

Si el PR resulta demasiado grande, dividir en **2a** (lógica pura, copy, migración y edge function con cliente de texto) y **2b** (voz push-to-talk, permisos nativos y E2E).

### Fase 3: voz en tiempo real (PR 3)

Objetivo: conversación fluida tipo llamada, con interrupciones.

Entregables:

- La edge function emite un **token de sesión efímero** con corta vigencia. La clave del proveedor no sale del servidor.
- Transporte en tiempo real (por ejemplo WebRTC) detrás de la misma interfaz de `use-voice-session.ts`, de modo que la UI no cambie.
- Mismas herramientas, mismos esquemas y misma confirmación que en la fase 2. Las herramientas de escritura siguen siendo propuestas confirmadas en la UI, aunque se hable en tiempo real.
- Colgar o salir de la pantalla cierra la sesión y revoca el uso del token.
- Límite de duración por sesión y por viaje.
- Actualizar `app.config.ts` y `package.json` si el proveedor exige módulos nativos distintos (nuevo dev build).
- Extender el flujo E2E con transporte simulado.

Criterios de aceptación:

- La sesión se corta sola al alcanzar el límite de tiempo, al perder foco o al terminar el viaje.
- Sin token o sin proveedor se vuelve al modo push-to-talk o texto.
- No hay claves del proveedor en el bundle ni en logs.

## 6. Mapa de herramientas a RPC

Los nombres de RPC se confirman contra `main` antes de implementar.

| Intención | Herramienta | Tipo | Fuente / destino | Confirmación |
| --- | --- | --- | --- | --- |
| Ruta | `get_route_eta` | Lectura | Posición y destino del viaje (ubicación del operador ya enviada) más cálculo de ETA en `packages/shared` | No |
| Viaje | `get_trip_summary` | Lectura | RPC o consulta existente del viaje asignado | No |
| Documentos | `get_documents_checklist` | Lectura | Documentos del viaje existentes (`trip-documents`) más checklist por estado | No |
| Instrucciones | `get_site_contact` | Lectura | Nuevo RPC de contacto e instrucciones del sitio | No |
| Coordinador | `notify_coordinator_delay` | Escritura | Mensaje por la ruta de chat existente (`chat-api`) | **Sí** |
| Incidentes | `report_incident` | Escritura | Función/RPC de incidentes existente (`incident-report`) | **Sí** |
| Cierre | (ninguna) | n/a | Finalizar viaje se hace solo desde el botón de la barra, con el RPC existente | n/a |

Reglas:

- El asistente **no** tiene herramienta para cambiar el estado del viaje.
- Los argumentos se validan con los esquemas de `packages/shared` tanto en el edge como en el cliente antes de confirmar.
- Una acción propuesta caduca si el viaje deja de estar en tránsito o pasa un tiempo corto sin confirmar.
- Cada acción propuesta, confirmada o descartada, genera un evento en `operator_assistant_events`.

## 7. Privacidad

- **Datos mínimos al modelo.** El contexto incluye solo estado del viaje, origen/destino a nivel de ciudad o dirección de entrega necesaria, ETA, lista de documentos y su estado. No incluye teléfonos, correos, nombres de personas, datos fiscales, tarifas ni precios.
- **Sin audio persistente.** El audio no se guarda ni se registra. El proveedor debe configurarse sin retención para entrenamiento, y esto se verifica antes de activar.
- **Transcripciones.** Según D-asistente-3. Por defecto no se guarda el texto. El evento de auditoría solo guarda intención, herramienta y confirmación.
- **Acceso.** RLS: el operador solo ve sus eventos y el coordinador o gerente de la misma empresa ve los de sus viajes.
- **Permiso de micrófono.** Se pide en contexto, al usar voz por primera vez, con texto claro en español. Negarlo no bloquea el resto de la app.
- **Registros.** Sin PII ni contenido de las conversaciones en logs de la función ni en Sentry.
- **Consentimiento.** Aviso breve en la primera vez de uso de que el asistente usa un proveedor externo de IA.

## 8. Costos y límites

- Límite de solicitudes por viaje y por minuto en la edge function. Al excederlo responde 429 con un mensaje legible.
- Límite de tamaño de entrada (texto o transcripción) y de longitud de respuesta del modelo.
- Límite de duración por sesión de voz en tiempo real (fase 3) y por viaje.
- Solo disponible con viaje en tránsito asignado al operador. Fuera de ese estado la función responde 403.
- Bandera de apagado: variable del lado del servidor para desactivar el asistente sin publicar una nueva versión, y una variable `EXPO_PUBLIC_*` opcional para ocultar la UI.
- Estimar el costo por viaje al elegir proveedor y registrarlo en `decisiones.md`. Definir el tope mensual antes de activar para el piloto.
- Preferir respuestas cortas y resolver lo posible con lógica pura (ETA, checklist) sin llamar al modelo.

## 9. Degradación

| Situación | Comportamiento |
| --- | --- |
| Falta la clave del proveedor | La función responde 503 con código de degradación. La app oculta o desactiva el asistente. |
| Bandera apagada | La UI no muestra el asistente. |
| Sin red | Mensaje "sin conexión". Se mantienen Documentos, Chat y Finalizar según su comportamiento actual. |
| Sin permiso de micrófono | Modo texto y chips. |
| Límite excedido | Mensaje claro con la opción de usar el chat con el coordinador. |
| Falla del proveedor | Error legible, sin perder la acción pendiente de confirmar. |

## 10. Variables de entorno

Solo nombres, sin valores, en `.env.example`:

- Del lado del servidor: clave del proveedor del asistente, bandera de habilitación, y límites configurables.
- Del lado del cliente: una bandera `EXPO_PUBLIC_*` opcional para mostrar la función.

Los nombres finales se fijan en la fase 2, siguiendo las convenciones de `.env.example`.

## 11. Pruebas

- Vitest en `packages/shared`: validación de argumentos, ETA y tiempo restante, checklist por estado, constructor de contexto sin PII y lista de herramientas de escritura.
- Vitest en móvil: mapeo de respuestas, flujo de confirmación y degradación del cliente. Componentes: los chips envían la intención correcta, las escrituras exigen confirmación y se muestran los estados deshabilitado y sin permiso.
- pgTAP: RLS de `operator_assistant_events` (operador propio, coordinador de la misma empresa, operador ajeno denegado) y permisos del RPC de contacto.
- Infra: la prueba del stack verifica la función, sus variables de entorno y permisos.
- E2E (Maestro): operador en tránsito abre la pestaña, pide el ETA con un chip, confirma el aviso de retraso y verifica el mensaje en el chat, con proveedor simulado.

## 12. Definición de terminado por PR (§0.3)

- `pnpm lint`, `pnpm typecheck` y `pnpm test` en verde, y `pnpm format:check`.
- RLS y pgTAP en cada tabla nueva.
- Transiciones de estado solo por RPC.
- Tests de Vitest para la lógica pura.
- Capturas de pantalla en el PR para cambios de UI.
- `pnpm db:types` si cambió el esquema.
- Sin secretos en el repo y variables nuevas en `.env.example`.
- Gate de merge D14: CI verde y aprobación de Greptile.

## 13. Riesgos

| Riesgo | Mitigación |
| --- | --- |
| Distracción del conductor | Áreas táctiles grandes, texto mínimo, voz como vía principal y uso solo con el viaje en tránsito. Revisar con el equipo de producto el texto de advertencia de seguridad. |
| El modelo propone una acción incorrecta | Validación estricta de argumentos y confirmación obligatoria. |
| Costos del proveedor | Límites por viaje y sesión, bandera de apagado y estimación previa. |
| Filtración de datos personales | Constructor de contexto con lista permitida y pruebas que verifican la ausencia de PII. |
| Nuevo dev build y dependencias nativas | Aislar los cambios nativos en un PR claro y avisar al equipo del nuevo build. |
| PR demasiado grande | Dividir la fase 2 en 2a y 2b. |
| Nombres de RPC y esquema distintos a los supuestos | Verificar contra `main` antes de empezar cada fase. |

## 14. Orden de entrega

1. Confirmar las decisiones abiertas en [decisiones.md](decisiones.md).
2. Fase 1: modo en tránsito.
3. Fase 2 (2a, luego 2b): asistente de texto y push-to-talk.
4. Fase 3: voz en tiempo real, solo si el piloto muestra valor y el costo es aceptable.

Cada fase se hace en su rama `v1/<id>-<slug>` desde `origin/main` y se mergea (squash) con CI verde y aprobación de Greptile.