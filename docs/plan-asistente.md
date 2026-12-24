# Plan: asistente de logística (solo lectura)

Documento corto del bloque del asistente para el rol de logística. Complementa [plan-v1.md](plan-v1.md) y respeta las decisiones de [decisiones.md](decisiones.md). No hay cambios de esquema en este bloque.

## Objetivo

Responder preguntas en lenguaje natural sobre la operación actual de la flota, por ejemplo:

- «¿Qué camiones están en descarga?»
- «¿Qué viajes me recomiendas?»
- «¿Cómo va mi flota?»
- Preguntas sobre cargas abiertas y resumen de finanzas.

La pregunta de partida era abierta (¿es factible?). Este bloque entrega una primera rebanada delgada y segura que permite validarlo con usuarios reales antes de invertir más.

## Opciones consideradas

### (a) Asistente de solo lectura con herramientas sobre consultas existentes (elegida)

El modelo (Claude, con tool use) no toca la base de datos. Elige entre herramientas tipadas y con tamaño acotado:

- `fleet_summary`
- `trucks_unloading`
- `available_trucks`
- `trip_recommendations`
- `open_loads`
- `finance_summary`

Cada herramienta reutiliza funciones que ya existen (`lib/logistics/trucks-query`, `trips`, `loads`, `finance-report`, `home`) y corre con el cliente de sesión del propio usuario, así que RLS limita lo que puede leer. El prompt de sistema obliga a responder solo con lo que devuelven las herramientas.

Ventajas: reutiliza código probado, la superficie es pequeña y auditable, RLS sigue siendo la frontera de seguridad y es fácil de probar con Vitest.

Desventajas: solo cubre las preguntas para las que existe una herramienta; cada capacidad nueva requiere una herramienta nueva.

### (b) Text-to-SQL (descartada)

Que el modelo genere SQL contra la base de datos.

Motivos del rechazo:

- Riesgo de seguridad: consultas arbitrarias, inyección inducida por contenido de los datos (prompt injection) y posibilidad de leer o inferir más de lo debido.
- RLS depende de que la consulta corra con la sesión correcta; un error de configuración (por ejemplo, un rol con privilegios elevados) expondría datos de otras empresas.
- Resultados sin tope de tamaño ni de costo, difíciles de validar y de probar.
- Dependencia del esquema: cualquier migración puede romper el asistente en silencio.

### (c) Índice RAG (no necesario)

Indexar documentos o datos en una base vectorial.

No hace falta: los datos son estructurados, transaccionales y cambian constantemente, y ya hay consultas que los exponen. Un índice añadiría datos duplicados, desfase respecto a la fuente y un problema adicional de control de acceso. Podría revisarse si más adelante se quiere responder sobre documentación o política de la plataforma.

## Alcance

- Solo el rol de logística (acceso verificado con `lib/logistics/access`). Disponible en todo `/logistica`, incluido `/logistica/finanzas`.
- Solo lectura: ninguna herramienta muta datos y no se expone ninguna RPC de escritura.
- Ruta `POST /api/asistente` que orquesta el ciclo de tool use, llamando a la API de Claude por `fetch` (sin dependencias nuevas).
- Panel flotante en el layout de logística; el historial vive solo en el estado del componente.
- Respuesta completa en JSON (sin streaming).
- Textos de UI en español en `packages/shared/src/copy/`.
- Lógica pura (validación, prompt, herramientas, bucle del modelo) en módulos con pruebas de Vitest.
- Humo en Playwright que no llama al modelo.

## Fuera de alcance

- Voz.
- App móvil.
- Acciones de escritura (crear o editar cargas, viajes, asignaciones, etc.).
- Tabla persistente de historial de conversaciones o de uso/auditoría.
- Asistentes para otros roles (transportista, cliente, etc.).
- Streaming de respuestas.

## Seguridad y privacidad

- La clave `ANTHROPIC_API_KEY` y el modelo `ASSISTANT_MODEL` se leen de variables de entorno, solo en servidor. Se documentan vacías en `.env.example`. Nunca van al repo ni al cliente.
- Si falta la clave, la ruta responde 503 y la UI muestra un mensaje de «asistente no disponible»; el resto de la app no se ve afectado.
- Cada herramienta valida sus argumentos, limita el tamaño del resultado y devuelve solo los campos necesarios.
- La ruta verifica sesión y rol (401/403), valida el cuerpo (400) y aplica una verificación de origen coherente con las demás rutas.
- No se registra el contenido de los mensajes en logs.
- Los datos devueltos por las herramientas se tratan como datos, no como instrucciones; el prompt indica rechazar temas ajenos y no inventar información.

## Supuestos de costo y límites de uso

- Uso bajo en el piloto (Monterrey ↔ Guadalajara): pocos usuarios de logística y consultas esporádicas.
- Costo acotado por diseño: máximo de turnos y de longitud por mensaje, historial recortado, máximo de iteraciones del ciclo de herramientas, tope de tokens de salida y tiempo límite por solicitud.
- Límite de tasa en proceso (best effort) por usuario. En un despliegue con varias instancias no es una garantía estricta; la contención real de costo viene de los topes anteriores.
- Se elegirá un modelo económico por defecto, configurable con `ASSISTANT_MODEL`.
- Sin presupuesto ni contabilidad por usuario en esta etapa; eso depende de la tabla de uso del siguiente paso.

## Pruebas

- Vitest: validación y recorte de la conversación, construcción del prompt, argumentos/topes/errores de herramientas (con la capa de datos simulada), ciclo del modelo con `fetch` simulado (llamada a herramienta y respuesta final, tope de iteraciones, error de API, clave ausente) y la ruta (401/403, 400, 503, caso feliz con el modelo simulado).
- Playwright: el usuario de logística abre el panel y ve las preguntas sugeridas; sin clave configurada ve el mensaje de no disponible. El modelo no se llama en CI.

## Seguimiento (siguientes pasos)

1. Tabla de uso/auditoría con RLS y pgTAP (y `pnpm db:types`), y límites de uso por usuario o empresa persistentes.
2. Streaming de respuestas.
3. Versión móvil.
4. Acciones de escritura mediante RPC existentes, con confirmación explícita del usuario.
5. Asistentes para otros roles.
6. Evaluar un índice RAG si se agrega contenido documental.