# Plan del perfil Logística (JP)

Documento breve que define el alcance del perfil Logística en la web (`/logistica`): qué función vive en cada pestaña, quién puede usarla y cómo se divide el trabajo en bloques. Este plan no cambia las decisiones confirmadas en [decisiones.md](decisiones.md); las nuevas decisiones se registran allí.

## 1. Objetivo

Dar al Jefe de Patio (JP) y a sus empleados de Logística una sola superficie web para operar cargas y viajes, con control de márgenes, pagos y permisos. El JP decide qué puede hacer cada empleado; el empleado solo ve lo que se le asignó.

## 2. Principios

- **Solo web.** No hay cambios en la app móvil.
- **La seguridad va en la base de datos.** Tablas nuevas con RLS, RPC para toda transición y autorización (pagos, márgenes, cierre de viaje, permisos, desactivación) y pruebas pgTAP.
- **El permiso se calcula en un solo lugar.** Helpers SQL y `packages/shared/src/logistics-permissions.ts`, reutilizados para filtrar la navegación y proteger páginas y server actions.
- **Lógica pura en `packages/shared`** (margen, cierre, cobros, permisos) con pruebas Vitest. Los textos de UI viven en `packages/shared/src/copy/logistics.ts`.
- **Exactamente 7 pestañas.** Las funciones nuevas se organizan dentro de ellas con secciones, filtros y botones; no se crean pestañas adicionales.
- **Finanzas y Equipo son exclusivas del JP.** Ningún empleado puede recibir estas funciones.
- **Logística no administra unidades.** Solo consulta, en modo lectura, los camiones marcados como disponibles.

## 3. Las 7 pestañas

| Pestaña | Ruta | Funciones | Visible para |
| --- | --- | --- | --- |
| Inicio | `/logistica` | Resumen de atención pendiente: autorizaciones, incidencias abiertas, viajes por cerrar, con accesos directos según permisos. | JP y empleados con algún permiso |
| Cargas | `/logistica/cargas` | Lista y detalle de cargas, ofertas y negociación, margen de la oferta, solicitud de autorización por debajo del mínimo, sección «Camiones disponibles» (solo lectura). | JP y empleados con permiso |
| Viajes | `/logistica/viajes` | Viajes con filtros (estado, incidencias, documentos pendientes, por cerrar); detalle con ganancia (solo con permiso), incidencias, documentos y cierre de viaje. | JP y empleados con permiso |
| Directorio | `/logistica/directorio` | Clientes y transportistas, solo lectura, con enlace a su historial y estado documental. | JP y empleados con permiso |
| Finanzas | `/logistica/finanzas` | Cobranza, pagos por autorizar, márgenes (mínimo global y por cliente/ruta), solicitudes de override, reportes de ganancia y presupuestos. | **Solo JP** |
| Equipo | `/logistica/equipo` | Empleados, permisos por pestaña y función, historial de actividades, desactivar/reactivar y cerrar sesiones. | **Solo JP** |
| Notificaciones | `/logistica/notificaciones` | Avisos de autorizaciones, incidencias y cierres, filtrados por permisos. | JP y empleados activos |

### Dónde vive cada función

| Función | Pestaña | Sección |
| --- | --- | --- |
| Aceptar oferta con validación de margen | Cargas | Detalle de carga |
| Solicitar autorización por margen bajo | Cargas | Detalle de carga |
| Resolver solicitud de autorización | Finanzas | Márgenes |
| Camiones disponibles (solo lectura) | Cargas | Camiones disponibles |
| Incidencias (robo, accidente, retraso, daño, reclamación) | Viajes | Incidencias |
| Documentos del viaje y revisión manual | Viajes | Documentos |
| Cierre de viaje con checklist de faltantes | Viajes | Cierre |
| Ganancia por viaje | Viajes | Detalle (con permiso) |
| Costos finales del viaje | Finanzas | Pagos / detalle del viaje |
| Cobranza y pagos pendientes, vencidos, pagados | Finanzas | Cobranza y Pagos |
| Autorizar pagos | Finanzas | Pagos por autorizar |
| Margen mínimo global y por cliente/ruta | Finanzas | Márgenes |
| Reportes de ganancia (cliente, transportista, ruta, viaje) | Finanzas | Reportes |
| Conteos de viajes, entregas y cancelaciones | Finanzas | Reportes |
| Presupuestos | Finanzas | Presupuestos (ver fuera de alcance) |
| Permisos por empleado | Equipo | Empleados |
| Desactivar/reactivar y cerrar sesiones | Equipo | Seguridad |
| Historial de actividades | Equipo | Actividad |
| Directorio de clientes y transportistas | Directorio | Listas |

## 4. Matriz de permisos

El JP tiene todas las funciones. El empleado recibe únicamente las que el JP le asigna, por pestaña y por función. Las funciones marcadas «Solo JP» no se pueden asignar.

| Función | JP | Empleado |
| --- | :---: | :---: |
| Ver cargas y ofertas | Sí | Asignable |
| Aceptar oferta con margen suficiente | Sí | Asignable |
| Aceptar oferta por debajo del mínimo | Sí | Con override aprobado por el JP |
| Solicitar override de margen | Sí | Asignable (con Cargas) |
| Resolver override de margen | Sí | No |
| Ver camiones disponibles (solo lectura) | Sí | Asignable |
| Ver viajes | Sí | Asignable |
| Gestionar incidencias | Sí | Asignable |
| Revisar documentos del viaje | Sí | Asignable |
| Cerrar viaje | Sí | Asignable |
| Ver ganancia por viaje | Sí | Asignable |
| Ver directorio | Sí | Asignable |
| Ver finanzas completas (cobranza, pagos, reportes) | Sí | No |
| Autorizar pagos | Sí | No |
| Fijar márgenes mínimos | Sí | No |
| Registrar costos finales | Sí | No |
| Gestionar permisos del equipo | Sí | No |
| Desactivar empleados y cerrar sesiones | Sí | No |
| Ver historial de actividades | Sí | No |
| Ver notificaciones | Sí | Sí, filtradas por permisos |

Reglas:

- Un empleado no puede otorgarse ni ampliar sus propios permisos.
- Los permisos se escriben solo por RPC (`set_logistics_permissions`), nunca directo sobre la tabla.
- Hay plantillas rápidas, por ejemplo «Solo Cargas».
- Un empleado con solo Cargas ve únicamente Cargas y Notificaciones.
- Un usuario desactivado pierde el acceso de inmediato: las políticas RLS y los helpers lo rechazan, y además se cierran sus sesiones en Cognito/Supabase.

## 5. Alcance

- Permisos por pestaña y por función, con filtrado de navegación y protección de páginas y server actions.
- Alta, baja y reactivación de empleados con cierre inmediato de sesiones y registro en auditoría.
- Margen mínimo global y por cliente/ruta; bloqueo de aceptación de ofertas por debajo del mínimo sin override aprobado por el JP.
- Cobranza y pagos con estados pendiente, vencido y pagado; autorización de pagos solo por el JP.
- Costos finales por viaje y cálculo de ganancia.
- Cierre de viaje por RPC, con validación de estado, evidencias, documentos y costos, devolviendo la lista de faltantes.
- Documentos por viaje (seguro, orden de servicio, Carta Porte cuando aplique, evidencias) con revisión manual de lo no verificado automáticamente.
- Incidencias con seguimiento y filtros.
- Reportes de ganancia y conteos, con rango de fechas.
- Historial de actividades paginado (quién cambió precio, aceptó oferta, aprobó documentos o canceló un viaje).
- Consulta de camiones disponibles, solo lectura.

## 6. Fuera de alcance

- Cambios en la app móvil.
- Administración de unidades o flota por parte de Logística (alta, edición, cambio de disponibilidad).
- Nuevas pestañas más allá de las 7.
- UAFIR y presupuestos: solo se incluyen si se confirma su definición con producto; de lo contrario quedan para un bloque posterior.
- Pasarelas o ejecución real de pagos: la autorización registra la decisión; no mueve dinero.
- Facturación fiscal (CFDI) y cualquier integración contable externa.
- Creación de cuentas o recursos en la nube desde el código.

## 7. Propuesta de bloques / PR

La regla del repo es **un PR = un bloque**. El trabajo se divide en cuatro bloques secuenciales; cada uno incluye migraciones, RLS, pgTAP, lógica pura con Vitest, copy y UI de su alcance, y corre `pnpm db:types` si cambia el esquema.

### Bloque 1 — Permisos + equipo

- Migraciones `logistics_permissions` y `logistics_staff_security`: tabla de permisos con RLS, `is_logistics_lead()`, `has_logistics_permission()`, `set_logistics_permissions`, `deactivate_logistics_staff` y `reactivate_logistics_staff`.
- `packages/shared`: `logistics-permissions.ts` y pruebas; copy y exportaciones.
- Web: `nav.ts` con 7 pestañas filtradas, `context.ts`, layout, pestaña Equipo, formulario de permisos, acciones de seguridad, Directorio (solo lectura) y esqueletos de carga.
- Infra: cierre global de sesiones y deshabilitación en Cognito (`cognito-accounts`), invocable solo por un JP.
- pgTAP: `logistics_permissions.test.sql`. E2E: asignar «solo Cargas» y desactivar.

### Bloque 2 — Finanzas + márgenes

- Migraciones `margins_and_payments` y `offer_margin_gate`: márgenes, overrides, costos, cobranza y pagos, `authorize_payment`, compuerta de margen en la aceptación de ofertas.
- `packages/shared`: `margin.ts` y `receivables.ts` con pruebas.
- Web: pestaña Finanzas (cobranza, pagos, márgenes), Cargas con camiones disponibles y aviso de autorización, acciones de finanzas.
- pgTAP: `logistics_finance.test.sql`. E2E: bloqueo por margen y autorización del JP.

### Bloque 3 — Cierre + documentos + incidencias

- Migración `trip_closure`: RPC `close_trip` con lista de faltantes.
- `packages/shared`: `trip-closure.ts` con pruebas.
- Web: detalle de viaje, filtros de Viajes, paneles de cierre, documentos e incidencias, notificaciones de incidencias y cierres, Inicio con atención pendiente.

### Bloque 4 — Reportes + auditoría

- Migración `logistics_reports_and_activity`: vistas/RPC de reportes protegidos por permiso, historial paginado, triggers de auditoría faltantes y vista de camiones disponibles.
- Web: reportes en Finanzas, historial de actividades en Equipo, filtros por empleado, acción y viaje.
- pgTAP: casos de reportes y camiones disponibles respetando el permiso.

Cada bloque debe poder mergearse sin dejar el sistema inconsistente. Lo que se encuentre fuera del alcance de un bloque va a «Seguimiento» en su PR.

## 8. Criterios de terminado

- `pnpm lint`, `pnpm typecheck` y `pnpm test` en verde; `pnpm format:check` sin cambios.
- RLS y pgTAP en cada tabla nueva; transiciones solo por RPC.
- Pruebas Vitest para toda la lógica pura.
- Textos de UI en español en `packages/shared/src/copy/logistics.ts`.
- Capturas en el PR de cada cambio de UI.
- Sin secretos en el repo; variables nuevas en `.env.example`.
- Revisión de Greptile aprobada según el gate D14.

## 9. Preguntas abiertas

- Definición de UAFIR y de presupuestos (¿entran en Finanzas en V1?).
- ¿Notificaciones es visible para todo empleado activo o solo para quien tenga algún permiso? (Este plan asume que lo ven todos los activos, filtradas por permisos.)
- Plazos de vencimiento por defecto para cobranza y pagos.