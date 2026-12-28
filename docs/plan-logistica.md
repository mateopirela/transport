# Plan del perfil Logística (ola L)

Sale de las solicitudes de JP del 2026-12-18 (su audio y las cinco solicitudes que mandó desde `/logistica` por `/solicitudes`). JP quiere que Logística sea "la cabeza de la aplicación": que él y su equipo controlen desde ahí lo que pasa, con **siete pestañas y ninguna más**: Inicio, Cargas, Viajes, Directorio, Finanzas, Equipo y Notificaciones. Las decisiones están en [decisiones.md](decisiones.md), "Enmiendas del 2026-12-18" (L-D1 a L-D8). **Nacieron como propuestas; el estado de cada una está en su fila y lo que falta por confirmar, en [preguntas-jp.md](preguntas-jp.md)**: los bloques que dependen de una decisión sin confirmar no se construyen hasta que se confirme (§0.4).

Lo que esta ola no dejó como JP lo pidió (pantalla para autorizar pagos, push, validación automática y los topes del Directorio) se cierra en [plan-cierre-logistica.md](plan-cierre-logistica.md) (ola M).

**Qué no entra en esta ola:** términos y condiciones (JP manda la versión revisada cuando la tenga), comentarios de los perfiles Cliente, Coordinador y Operador (los manda JP), app móvil de Logística (la app manda a Logística a "no soportado", `apps/mobile/src/lib/routing.ts:79`), push (L-D6). Las cinco solicitudes del pipeline y los PR #200–#204 que salieron de ellas **no se integran**: cada uno inventó su propio modelo de permisos y se pisan entre sí; se usan solo como referencia. Esos PR no se tocan desde esta ola.

**Qué ya existe en `main`** (auditado el 2026-12-18):

| Tema | Hoy |
|---|---|
| Rol | `logistics` en `user_role` (`20261211000000_logistics_role.sql`). Lo asigna el admin con `admin_set_logistics(p_user_id, p_on)` a una cuenta sin empresa. `is_logistics()` (`20261211000200_logistics.sql`) exige `aal2` y no incluye al admin. La web lo manda a `/logistica` (`apps/web/src/lib/routing.ts`), tras `/segundo-factor` si falta |
| Pantallas | `/logistica` (inicio con las cargas por etapa), `/logistica/cargas/[id]`, `/logistica/viajes` (lista sin filtros) y `/logistica/notificaciones` |
| Flujo de cargas | Completo: `request_brokered_load`, `admin_quote_brokered_load`, `approve_brokered_quote`, `accept_offer` / `reject_offer` / `counter_offer`, `lock_offer_for_response`. Precios en `load_client_prices` (`brokered_quote_status`: `requested`, `quoted`, `approved`); `assert_brokered_margin` solo impide que la tarifa supere el precio del cliente |
| Lo que W2 cerró a Logística | Las políticas `trip_events_select`, `trip_evidence_select`, `incidents_select` y `evidence_bucket_select_trip_parties` llevan `not is_logistics()`; los documentos del viaje los cierra `trip_document_readable`; no lee documentos, usuarios, ajustes, `audit_log` ni conversaciones. Las RPC que abarcan todo (`admin_freight_ledger`, `admin_create_offer`, `admin_accept_offer`) siguen solo para el admin |
| Cancelar | `cancel_load` (cliente dueño o admin; solo `draft`, `published`, `negotiating`) y `cancel_trip` (versión vigente en `20261030000100_vehicle_release.sql`). Logística no puede ninguna |
| Rechazar una cotización | **No existe.** El cliente solo la aprueba (`approve_brokered_quote`) |
| Directorio y verificación | Solo el admin: `/admin/empresas/[id]`, `/admin/verificacion`, `review_document`, `review_company`. No hay lista de empresas |
| Finanzas | Libro de flete del admin: `freight_ledgers`, `freight_payments`, `admin_freight_ledger`, vencidos, CFDI, pronto pago. `kpi_pilot_summary` (`20261017000000_admin_operations.sql`) es del admin |
| Camiones disponibles | `vehicle_availability` la leen el dueño de la flota y el admin (`vehicle_availability_select`, `20261026020100_business_unit_policies.sql`) |
| Invitaciones (D43) | `invitations` (`20261027000100_invitations.sql`): token de 32 bytes guardado como hash (`token_hash`), un solo uso, vence (`expires_at`, 7 días por defecto, 1 a 720 h), `create_invitation`. Hoy solo Coordinador y Operador; la pantalla es `(auth)/invitacion` |
| Segundo factor y sesiones | D46: `aal2` para admin y Logística; `revoke_user_sessions_service` (`20261028000000_registration.sql`) |
| Bitácora | `audit_log` (inmutable, `20261015050000_documents_verification.sql`); `audit_admin_action` la escribe para acciones de admin y Logística; el visor `/admin/auditoria` es solo del admin |
| Avisos de Logística | Ver §3 |

---

## 0. Cómo se ejecuta

### 0.1 Definición de terminado

Es la de [plan-v1.md §0.3](plan-v1.md) completa, con las reglas de [plan-registro.md §0.1](plan-registro.md), [plan-acceso.md §0.1](plan-acceso.md) y [plan-ola-w.md §0.1](plan-ola-w.md). Para todo bloque de esta ola:

- **Ciclo y gate D14:** rama `v1/L<n>-<slug>` desde `origin/main`, un PR por bloque, CI en verde y Greptile con confianza de 4/5 o más y sin comentarios de lógica o seguridad sin atender. Los bloques 🔒 piden a Greptile el foco de seguridad (RLS, `security definer`, confidencialidad de precios) y corren `/security-review` antes del PR.
- **UI:** kit Fulmis ([plan-fulmis.md](plan-fulmis.md) §1) y las reglas de forma de su §0.4: capturas en claro y oscuro en `assets/L<n>-screenshots` (web a 1440 y 390 px, con el entorno local y los datos de `supabase db reset`, nunca con cuentas de producción), contraste AA, un solo primario por pantalla visible sin scroll, sin sombras ni valores sueltos, estado nunca solo con color y E2E de la zona en verde.
- **Backend:** autorización en Postgres, nunca solo en la UI. Tabla nueva con RLS y pgTAP de la matriz rol × operación × otra empresa en la misma migración; transiciones solo por RPC; `security definer` con `search_path` fijo, validación explícita del que llama y revocada de `public` y `anon`; "Same as <bloque>, except …" al recrear funciones; enums en su propia migración. La suite 18 (`supabase/tests/database/18_security_audit.test.sql`) y `supabase/seed-tests/security_matrix.test.sql` se actualizan, no se relajan.
- **Copy:** todo texto nuevo en `packages/shared/src/copy/` (un archivo propio de la ola, `logistics.ts`, para no chocar entre bloques).
- **Sin recursos en la nube:** ningún bloque crea cuentas ni cambia la configuración de Auth ni los secretos de producción. Lo que lo necesite (por ejemplo, plantillas de correo o el segundo factor en el panel) queda como paso para Mateo en el PR, en [release.md](release.md) y en [seguridad.md](seguridad.md).
- **Cada merge llega solo a producción (D27):** ningún bloque deja un flujo roto mientras llega el siguiente. Una función nueva entra apagada o sin permisos otorgados; el principal sigue viendo lo que veía.
- **Migraciones:** marca de tiempo posterior a la última de `origin/main` en el momento del merge. Si `main` avanzó, se rebasa y se renombran las migraciones y se renumera pgTAP. Como los bloques corren en paralelo, se esperan conflictos en migraciones, `packages/shared/src/db.ts` (`pnpm db:types`) y `apps/web/src/app/logistica/layout.tsx`; se resuelven conservando el trabajo de ambos.

### 0.2 Reglas propias de la ola

1. **Modelo de permisos aditivo.** El principal (JP) conserva `is_logistics()` con acceso total. Solo los empleados pasan por `has_logistics_permission(perm)`, que es verdadera para un empleado activo, con `aal2`, que tiene ese permiso. Cada bloque agrega `or has_logistics_permission('<perm>')` a las políticas y RPC que abre; no se reescriben de golpe todas las políticas de `20261211000200_logistics.sql` ni se cambia el significado de `is_logistics()`. Para que `is_logistics()` no cubra a un empleado, el empleado **no** lleva el rol `logistics`: L1 define su identidad (propuesta: un valor nuevo de `user_role`, `logistics_employee`, en su propia migración) y ajusta `homeFor` y la ruta de la app (`unsupported`).
2. **Cada bloque agrega sus avisos.** L4 (cotización rechazada), L5 (aprobación de margen), L7 (viaje confirmado e incidencias) y L9 (verificación pendiente y corrección solicitada) crean sus tipos de `notification_type` (enum en su propia migración), su disparo y su copy. L13 solo agrega los transversales (documento por vencer y pago vencido) y el ruteo por permiso (§2, L13). Para que los bloques no inventen cada uno su destinatario, L1 deja `logistics_recipients(perm)` (el principal y los empleados activos con ese permiso) y todos lo usan.
3. **Confidencialidad primero.** Ningún bloque abre una tabla completa: se abre con RPC o vistas que devuelven solo las columnas permitidas por la matriz del §1.2. Cada bloque que toca una pantalla o RPC con precios trae sus pruebas de que el cliente y el transportista siguen viendo solo lo suyo (I6, D39).
4. **Bitácora.** Toda acción de Logística que cambia algo (precio, oferta, documento, cancelación, permiso) y toda consulta de ofertas y del Directorio queda en `audit_log` (L-D4).
5. **Segundo factor.** Principal y empleados exigen `aal2` en `/logistica` y en cada RPC (L-D7, D46).

### 0.3 Olas y dependencias

| Ola | Bloques | Depende de |
|---|---|---|
| Previa | P8 (arreglar el revisor del pipeline, `packages/pipeline/src/runtime/greptile.ts`; se ejecuta aparte de esta ola) | — |
| L-A | L0 (este plan y las decisiones) | — |
| L-B | L1 🔒 | L0 |
| L-C | L2 y L3 en paralelo | L1 |
| L-D | L4 🔒, L5 🔒, L6, L7 🔒, L8 🔒 y L10 🔒 en paralelo (L5 espera a L4; L9 a L8; L11 a L10) | L1 (y L3 para L4) |
| L-E | L9 🔒 y L11 | L8 y L10 |
| L-F | L12 | L4, L7 (y L10 si existe, §2 L12) |
| L-G | L13 | L1, L4, L5, L7, L9 |
| L-H | L14 | Todos |

Orden sugerido: P8, L0, L1, (L2 y L3), luego en paralelo L4 → L5, L6, L7, L8 → L9 y L10 → L11, después L12, L13 y L14.

### 0.4 Confirmación con JP

La reunión del 19-dic confirma o cambia L-D1 a L-D8. L0 se mergea como plan y propuesta (documentación, sin cambios de comportamiento). Antes de empezar un bloque se revisa que la decisión de la que depende esté confirmada; si JP la cambia, se ajusta el plan en un PR de documentación antes de programar.

| Bloque | Decisiones de las que depende |
|---|---|
| L1, L2, L3 | L-D1, L-D7 |
| L4 | L-D1, L-D3, L-D6 |
| L5 | L-D1 |
| L6 | L-D1 |
| L7 | L-D1, L-D3, L-D8 |
| L8 | L-D1, L-D4 |
| L9 | L-D1, L-D5 |
| L10, L11 | L-D2 |
| L12 | L-D1, L-D2 |
| L13 | L-D6 |
| L14 | todas |

---

## 1. Permisos y confidencialidad

### 1.1 Matriz de permisos

Qué puede hacer cada quien en cada pestaña. **P** = el principal (JP) siempre, no se le puede quitar. **E** = el principal puede dárselo a un empleado, por empleado. **P+** = solo el principal, no delegable. **—** = no aplica en esa pestaña. Fuera de las siete pestañas no hay nada: ninguna otra ruta de `/logistica`.

| Función | Inicio | Cargas | Viajes | Directorio | Finanzas | Equipo | Notificaciones |
|---|---|---|---|---|---|---|---|
| Ver | P · E | P · E | P · E | P · E | P · E | P+ | P · E (solo los avisos de lo que puede ver) |
| Cotizar (poner o actualizar el precio al cliente) | — | P · E | — | — | — | — | — |
| Modificar tarifa (la del transportista, con límite por empleado) | — | P · E | — | — | — | — | — |
| Publicar a transportistas | — | P · E | — | — | — | — | — |
| Aceptar, rechazar o contraofertar ofertas | — | P · E | — | — | — | — | — |
| Cancelar con motivo | — | P · E (antes de contratar) | P · E (antes de "en tránsito") | — | — | — | — |
| Asignar responsable | — | P · E | — | — | — | — | — |
| Verificar (aprobar, rechazar, solicitar corrección) | — | — | — | P · E | — | — | — |
| Invitar clientes y transportistas | — | — | — | P · E | — | — | — |
| Invitar empleados | — | — | — | — | — | P+ | — |
| Finanzas: ver panel, reportes, Excel y CSV | mosaicos de ingresos y margen: P · E | — | — | — | P · E | — | — |
| Finanzas: gastos, costos fijos y presupuesto | — | — | — | — | P · E | — | — |
| Registrar cobros y pagos | — | — | — | — | P · E | — | — |
| Autorizar pagos rápidos | mosaico de pagos por autorizar: P · E | — | — | — | P · E | — | — |
| Aprobar un margen por debajo del mínimo | P+ | P+ | — | — | — | — | — |
| Supervisar chats del viaje (leer, intervenir en incidencias) | — | — | P · E | — | — | — | — |
| Seguimiento de incidencias | P · E (conteo) | — | P · E | — | — | — | — |
| Administrar equipo (permisos, desactivar, historial) | — | — | — | — | — | P+ | — |

Claves de permiso que guarda L1 (una fila por empleado y clave; cada una la comprueba `has_logistics_permission(perm)` en servidor y en la base):

| Clave | Pestaña | Qué permite |
|---|---|---|
| `home.view` | Inicio | Ver el tablero (los mosaicos de finanzas piden además `finance.view`) |
| `loads.view` | Cargas | Ver cargas, cotizaciones, ofertas y camiones disponibles |
| `loads.quote` | Cargas | Cotizar y actualizar la cotización |
| `loads.edit_rate` | Cargas | Modificar la tarifa del transportista, hasta `rate_change_limit_cents` |
| `loads.publish` | Cargas | Publicar a los transportistas |
| `offers.respond` | Cargas | Aceptar, rechazar o contraofertar, con el margen mínimo (L5) |
| `loads.cancel` | Cargas | Cancelar una carga con motivo |
| `loads.assign` | Cargas | Asignar el responsable de una carga |
| `trips.view` | Viajes | Ver viajes, mapa, eventos, evidencias, documentos, línea de tiempo e incidencias |
| `trips.cancel` | Viajes | Cancelar un viaje antes de "en tránsito" |
| `trips.chats` | Viajes | Leer el chat del viaje contratado e intervenir en incidencias (L-D8) |
| `directory.view` | Directorio | Ver empresas y fichas |
| `directory.verify` | Directorio | Aprobar, rechazar o solicitar corrección |
| `directory.invite` | Directorio | Invitar clientes y transportistas |
| `finance.view` | Finanzas | Ver Finanzas y descargar el Excel (M1b) y los CSV (Y1) |
| `finance.record` | Finanzas | Registrar cobros y pagos; necesita `finance.view` |
| `finance.expenses` | Finanzas | Gastos, costos fijos y presupuesto; necesita `finance.view` |
| `finance.authorize` | Finanzas | Aprobar o rechazar pagos rápidos; necesita `finance.view` |
| `notifications.view` | Notificaciones | Ver sus avisos |

No se delegan, solo existen para el principal: administrar equipo, invitar empleados y aprobar márgenes por debajo del mínimo. Finanzas y autorizar pagos tampoco se delegaban hasta el 2026-12-22 (M-D1). El principal y cada empleado necesitan `aal2` (L-D7). Desactivar a un empleado le quita todos los permisos al instante y cierra sus sesiones.

### 1.2 Matriz de confidencialidad

Qué ve cada quien. Es la regla de D39 e I6 llevada al equipo de Logística: el margen solo es de la plataforma.

| Dato | Cliente | Transportista | Empleado de Logística | Principal |
|---|---|---|---|---|
| Precio al cliente (`load_client_prices`) de su carga | Sí, el suyo | No | Sí, con `loads.view` | Sí |
| Precio al cliente de otros clientes | No | No | Sí, con `loads.view` | Sí |
| Tarifa del transportista (la que se publica) | No | Sí, la de la carga que ve o contrató | Sí, con `loads.view` | Sí |
| Ofertas y contraofertas de otros transportistas | No | No (solo las suyas) | Sí, con `loads.view` | Sí |
| Margen de una carga o viaje (precio al cliente menos tarifa) | No | No | Como el empleado con `loads.view` ve las dos cifras, puede calcularlo: **no se oculta, solo no se muestra como dato**. El empleado no ve el campo ni los reportes de margen salvo que el principal lo habilite (propuesta: permiso aparte `margin.view`, apagado por defecto). Si JP no quiere que lo conozcan, hay que restringir una de las dos cifras al empleado (por ejemplo, solo la tarifa, sin precio al cliente), y eso se decide el 19-dic | Sí |
| Margen mínimo y aprobaciones (L5) | No | No | No | Sí |
| Ingresos, costos, UAFIR, gastos, flujo y margen por viaje (Finanzas) | No | No | Solo con `finance.view` (M1b); quien lo tiene ve el margen aunque no tenga `margin.view` | Sí |
| Datos de la empresa del cliente (ficha) | Los suyos | No | Sí, con `directory.view` | Sí |
| Datos de la empresa del transportista, flota y documentos | No, salvo los documentos aprobados y compartibles del transportista, la unidad y el operador asignados a su viaje, en solo lectura (D21, `trip_shared_documents`): terminan al cerrar o cancelar el viaje o si el Gerente los revoca, y cada consulta queda en bitácora | Los suyos | Sí, con `directory.view`; los archivos de documentos, con `directory.verify` | Sí |
| Camiones disponibles | No | Los suyos | Solo los marcados como disponibles y sin datos privados, con `loads.view` | Igual |
| Ubicación, eventos, evidencias e incidencias del viaje | El cliente ve lo que ve hoy (D31-E1: no ve la ruta del viaje) | Sí | Sí, con `trips.view` | Sí |
| Chat del viaje contratado | Sí, con aviso | Sí, con aviso | Solo lectura (e intervenir en incidencias), con `trips.chats` y aviso visible a los participantes | Sí, con el mismo aviso |
| Chat de la negociación de una intermediada | No existe (I6): negocian solo con Logística | No existe | No hay chat | No hay chat |
| Bitácora de actividades de un empleado | No | No | No | Sí, en Equipo |

Las vistas y RPC de cada bloque devuelven solo estas columnas. Una prueba pgTAP por celda con "No" (L14 las reúne en `security_matrix`), respetando las excepciones escritas en la propia celda.

---

## 2. Bloques

Cada bloque lista alcance, fuera de alcance, pruebas y dependencias. P8 no es de esta ola: arregla el revisor del pipeline y se hace antes.

#### L0 · Plan y decisiones (este PR)

- **Alcance:** este documento, "Enmiendas del 2026-12-18" en [decisiones.md](decisiones.md) y el enlace en [plan-v1.md](plan-v1.md). Todo está **propuesto**; nada cambia de comportamiento.
- **Fuera de alcance:** código, migraciones, cualquier cambio en pipeline o CI.
- **Pruebas:** `pnpm format:check` y los enlaces del documento; las rutas, RPC, tablas y archivos citados se comprobaron contra `origin/main` (abajo).
- **Dependencias:** ninguna.
- **Aclaración sobre las citas del plan original:** "D39-E1" sí existe, en [decisiones.md](decisiones.md), "Enmiendas del 2026-12-09". "plan-ola-w §3" sí existe: es la sección "Seguimiento consolidado" de [plan-ola-w.md](plan-ola-w.md), con las preguntas abiertas (conflicto de interés y cancelar o ver la línea de tiempo). Las restricciones de W2 están en el bloque W2 de [plan-ola-w.md](plan-ola-w.md), en las políticas de `supabase/migrations/20261211000200_logistics.sql` y en el PR #139.

#### L1 🔒 · Equipo y permisos (base de datos)

- **Objetivo:** el modelo de permisos aditivo (§0.2) y la entrada de empleados.
- **Alcance:**
  - Marca del perfil principal de Logística y su identidad frente a un empleado (propuesta: `logistics_employee` en `user_role`, enum en su propia migración). El que hoy tiene el rol `logistics` (JP) es el principal; `is_logistics()` no cambia.
  - Tablas con RLS: `logistics_staff` (empleado, activo, quién lo invitó, límites `rate_change_limit_cents` y de margen) y `logistics_permissions` (empleado × clave del §1.1). Solo el principal las escribe, por RPC.
  - `has_logistics_permission(perm)` (`security definer`, `search_path` fijo, `aal2` y empleado activo) y `logistics_recipients(perm)`.
  - Invitación de tipo `logistics_employee` sobre D43 (token con hash, un solo uso, vencimiento) y el canje: registro con nombre, correo, celular y contraseña, con segundo factor obligatorio (L-D7). Una cuenta por empleado. Reutiliza `create_invitation` y el canje existentes con un tipo nuevo; no abre una invitación para el principal.
  - RPC para cambiar permisos y límites, y para **desactivar** a un empleado: quita sus permisos, marca inactivo y cierra sus sesiones (`revoke_user_sessions_service`), todo en una transacción y con `audit_log`. Solo el principal.
  - Ajuste de `homeFor` y de `apps/mobile/src/lib/routing.ts` para el rol nuevo (a la web y a `unsupported`).
- **Fuera de alcance:** pantallas (L2); aplicar permisos a las políticas de cargas, viajes o Directorio (cada bloque agrega el suyo); reescribir `is_logistics()`.
- **Pruebas:** pgTAP de la matriz rol × operación (principal, empleado activo, empleado desactivado, empleado sin permiso, otro rol, otra cuenta) en cada tabla y RPC nueva, de que un empleado no administra permisos, de que un token vencido o usado no sirve y de que desactivar cierra sesiones; suite 18 y `security_matrix` actualizadas; Vitest de claves y esquemas.
- **Dependencias:** L0.

#### L2 · Pestaña Equipo y navegación

- **Objetivo:** las siete pestañas y el control del equipo.
- **Alcance:** layout de `/logistica` (`apps/web/src/app/logistica/layout.tsx`) con las siete pestañas, visibles según permiso y con el servidor bloqueando la ruta (no solo ocultándola). Pestaña Equipo (solo el principal): invitar, lista de activos, editar permisos y límites, desactivar. Pantalla de invitación de empleado en `(auth)/invitacion`. Las pestañas cuyo bloque todavía no existe se muestran como "Próximamente" solo al principal, o no se muestran, sin enlaces rotos.
- **Fuera de alcance:** el contenido de las demás pestañas; el historial del empleado (L3).
- **Pruebas:** Vitest de `resolveRoute` y de qué pestañas ve cada combinación; E2E del principal que invita, el empleado que se registra con 2FA, el que cambia permisos y el que es desactivado y pierde la sesión.
- **Dependencias:** L1.

#### L3 · Responsable e historial

- **Alcance:** `responsible_id` en cargas, RPC `assign_load_responsible` (permiso `loads.assign`) y el filtro por empleado (el filtro se muestra en Cargas, L4). Historial de actividades por empleado dentro de Equipo, leyendo `audit_log` filtrado (precios, ofertas, documentos, cancelaciones), solo para el principal y con RPC aparte (sin abrir `audit_log`).
- **Fuera de alcance:** el visor `/admin/auditoria` no cambia.
- **Pruebas:** pgTAP de la RPC (quién asigna, responsable que no es de Logística, otra carga) y del historial; Vitest del filtro.
- **Dependencias:** L1.

#### L4 🔒 · Cargas: operación

- **Alcance:**
  - Filtros por estado, cliente, responsable, origen, destino y fecha.
  - **Cancelar carga con motivo obligatorio** (permiso `loads.cancel`; `draft`, `published`, `negotiating`, L-D3): una variante de `cancel_load` para Logística, con el mismo efecto sobre las ofertas pendientes.
  - **Rechazo de cotización por el cliente:** estado nuevo en `brokered_quote_status` (propuesta: `rejected`, con motivo opcional), RPC del cliente `reject_brokered_quote`, la carga vuelve a poder cotizarse. Pantalla del cliente en la web. **L4 toca la app del cliente:** el estado nuevo y su copy viajan en `@transport/shared` y en `apps/mobile` (en `main` la app manda al cliente a "no soportado", `apps/mobile/src/lib/routing.ts`, D06-E1, así que no hay pantalla nueva en la app, pero sí tipos y copy compartidos que la app empaqueta).
  - **Aviso propio:** tipo `brokered_quote_rejected` para Logística (principal y empleados con `loads.view`), con el motivo, en la app y por correo (L-D6).
  - Pruebas de que el cliente y el transportista siguen viendo solo su precio.
- **Paso para Mateo:** como L4 toca la app, necesita un build u OTA de EAS (`eas update` o `eas build`) para que el cambio llegue a los teléfonos; el merge solo despliega la web y la base. El PR lo dice y deja el comando.
- **Fuera de alcance:** margen mínimo (L5); asignar responsable (L3); cancelar viajes (L7).
- **Pruebas:** pgTAP de cancelar y rechazar (quién puede, estados válidos, motivo obligatorio, ofertas pendientes rechazadas, el cliente no rechaza lo ya aprobado, empleado sin permiso); la matriz de confidencialidad de §1.2 para precios y tarifas; Vitest de filtros; E2E del rechazo de punta a punta.
- **Dependencias:** L1, L3.

#### L5 🔒 · Margen mínimo y aprobaciones

- **Alcance:** margen mínimo configurable (global y por empleado). Al aceptar una oferta, si el margen queda por debajo, se crea una solicitud de aprobación para el principal y la oferta queda en espera (sin contratar). Bandeja de aprobaciones del principal. El empleado no puede aprobar la suya. Se agrega sobre `assert_brokered_margin` ("Same as …, except …"), que sigue impidiendo que la tarifa supere el precio del cliente.
- **Aviso propio:** tipo `margin_approval_requested` para el principal; aviso al empleado con la respuesta.
- **Fuera de alcance:** la bandeja de pagos (L10).
- **Pruebas:** pgTAP de margen en el borde, de que el empleado no se aprueba solo, de la oferta en espera y de la concurrencia (dos aceptaciones); Vitest del cálculo.
- **Dependencias:** L1, L4.

#### L6 · Camiones disponibles

- **Alcance:** RPC de solo lectura con las unidades que el transportista marcó como disponibles (tipo, ubicación aproximada, empresa), sin datos privados de flota. Sección dentro de Cargas. Logística no administra unidades. No abre `vehicle_availability`.
- **Fuera de alcance:** asignar o contactar camiones.
- **Pruebas:** pgTAP de que no devuelve unidades no disponibles ni columnas privadas de la flota, y de que un empleado sin `loads.view` no la llama.
- **Dependencias:** L1.

#### L7 🔒 · Viajes

- **Alcance:**
  - Abre a Logística, con `trips.view`, los eventos, evidencias, incidencias y documentos del viaje, y la línea de tiempo: revierte lo que W2 cerró en `trip_events_select`, `trip_evidence_select`, `incidents_select`, `evidence_bucket_select_trip_parties` y `trip_document_readable`: se quita la negación `not is_logistics()` (el principal pasa a ver todo) y se agrega la lectura del empleado con `has_logistics_permission('trips.view')`, junto con la del viaje y la carga intermediada que esas políticas suponen.
  - Detalle con mapa, transportista, camión y operador. Mapa general de viajes activos con última actualización, retraso y estado. Filtros.
  - Seguimiento de incidencias (`incident_kind`: robo, accidente, retraso, daño, reclamación) y lista de cierre del viaje: evidencias completas y costos finales registrados.
  - **Cancelar viaje** con motivo (`trips.cancel`) solo antes de `in_transit`; en tránsito no se cancela, se abre una incidencia (L-D3).
  - **Supervisión de chats del viaje** contratado (L-D8): lectura con `trips.chats` e intervención en incidencias. Exige **avisar a los participantes** con un aviso visible y permanente en el chat, y **actualizar el aviso de privacidad** (`apps/web/src/app/aviso-de-privacidad`; el texto es un borrador y la revisión legal es de JP).
  - **Avisos propios:** `trip_confirmed_logistics` (viaje confirmado) y `incident_reported` (retraso, robo, accidente, incidencia).
- **Fuera de alcance:** chat de negociación (no existe, I6); registrar costos del viaje (L10); escribir en chats fuera de incidencias.
- **Pruebas:** pgTAP de cada política abierta (principal, empleado con y sin `trips.view`, otro rol) y de que `trips.chats` es independiente; de que `cancel_trip` rechaza `in_transit`; E2E del seguimiento y de que el chat muestra el aviso a cliente y transportista; Vitest de filtros y cierre.
- **Dependencias:** L1.

#### L8 🔒 · Directorio

- **Alcance:** lista de clientes y de transportistas con verificación y estadísticas (viajes, rutas, facturación, pagos pendientes, incidencias, flota, disponibilidad, cumplimiento, documentos vencidos). Ficha por empresa y filtros. Vistas o RPC agregadas para no exponer tablas completas (`companies`, `documents`, `trips`). Toda consulta queda en `audit_log` (L-D4).
- **Fuera de alcance:** verificación (L9); editar datos de la empresa (sigue siendo del admin).
- **Pruebas:** pgTAP de columnas devueltas (§1.2), de que un empleado sin `directory.view` no entra y de la consulta registrada en `audit_log`; Vitest de estadísticas.
- **Dependencias:** L1.

#### L9 🔒 · Verificación en Directorio

- **Alcance:** cola de revisión manual con aprobar, rechazar y **solicitar corrección** (estado nuevo de `document_review_status`, con aviso a la empresa), tabla de historial de revisiones y orden de la cola con el resultado de las validaciones automáticas (L-D5; nada se aprueba solo, D10-E1). Invitar clientes y transportistas (tipos nuevos de invitación sobre D43, con `directory.invite`). Guía para el revisor con las fuentes oficiales del INE y de la Constancia de Situación Fiscal (solicitud de JP del 10-dic).
- **Avisos propios:** `verification_pending` para Logística y `correction_requested` para la empresa.
- **Fuera de alcance:** aprobar documentos en automático (se decide aparte, L-D5).
- **Nota (M2):** la ficha y la cola ya no cortan en 200 y 300: se leen por páginas con funciones de solo lectura (`logistics_directory_company_summary`, `_vehicles`, `_documents`, `logistics_verification_queue_documents` y `_companies`). Cómo funcionan y cómo revertirlas: [docs/seguridad.md](seguridad.md), sección "Directorio y cola de verificación sin topes".
- **Pruebas:** pgTAP de las transiciones por RPC (cada estado y quién), de que el historial es inmutable y de las invitaciones; Vitest del orden de la cola.
- **Dependencias:** L8.

#### L10 🔒 · Finanzas (base de datos)

- **Alcance:** tablas de gastos, costos fijos recurrentes y presupuestos mensuales. Vistas de ingresos facturados, costos directos, margen por viaje y por mes, UAFIR mensual y acumulada, cuentas por cobrar y por pagar, flujo de efectivo y vencidos, separando utilidad contable (devengado) de flujo (cobrado o pagado). Autorización de pagos solo para el principal (L-D2): una RPC que pasa lo que hoy decide el admin al principal, sin quitarle acceso al admin. Todo exclusivo del principal y del admin en RLS.
- **Fuera de alcance:** pantallas (L11); tocar `admin_freight_ledger`.
- **Pruebas:** pgTAP de RLS (empleado nunca, cliente nunca, admin sí), de los cálculos con casos de borde (mes sin datos, devengado contra flujo) y de la autorización de pagos.
- **Dependencias:** L1.

#### L11 · Finanzas y reportes (UI)

- **Alcance:** pestaña Finanzas con panel, agregar gasto o costo fijo, crear y editar presupuesto, presupuesto contra real, rentabilidad por viaje y filtros por mes, año, cliente y tipo de gasto. Reportes de ganancia por cliente, transportista y ruta, y de entregas y cancelaciones. Descarga en Excel (`.xlsx`).
- **Fuera de alcance:** Inicio (L12).
- **Pruebas:** Vitest de formatos y exportación; E2E del principal; el empleado no entra.
- **Dependencias:** L10.

#### L12 · Inicio

- **Alcance:** tablero con cargas por cotizar, cotizaciones esperando respuesta, ofertas pendientes, viajes activos, incidencias, ingresos y margen del mes y cargas urgentes con acceso directo. **L12 no espera a L11**: muestra los mosaicos de finanzas (ingresos y margen) **solo si existen** (L10 mergeado) **y** el usuario es el principal; si no, el tablero sale sin ellos y sin mensajes de error. Cada mosaico respeta el permiso del que lo ve.
- **Fuera de alcance:** crear las vistas de finanzas (L10).
- **Pruebas:** Vitest de qué mosaicos ve cada combinación (con y sin finanzas, principal y empleado); pgTAP de las consultas del tablero por permiso; E2E.
- **Dependencias:** L4 y L7 (y L10 de forma opcional).

#### L13 · Notificaciones

- **Alcance:** los avisos **transversales**: documento por vencer (hoy solo llega a la empresa dueña, `document_expiring`) y pago vencido (hoy `freight_overdue`, solo al admin y al cliente), para el principal y los empleados con el permiso que corresponde (`directory.view` y finanzas del principal). Y el **ruteo por permiso**: la pestaña y el envío por correo (L-D6) solo muestran y mandan a cada persona los avisos de lo que puede ver, y quitar un permiso corta los avisos. Los tipos de L4, L5, L7 y L9 los agregó cada bloque.
- **Fuera de alcance:** push (L-D6); tipos de aviso de otros bloques.
- **Pruebas:** pgTAP de a quién llega cada tipo (principal, empleado con permiso, sin permiso, desactivado); Vitest del ruteo.
- **Dependencias:** L1, L4, L5, L7, L9.

#### L14 · Demo y matriz de permisos

- **Alcance:** E2E del recorrido que pidió JP (cliente envía, aviso, cotizar, el cliente acepta, publicar, oferta, negociar, contratar, el coordinador asigna, seguimiento, evidencias, ingresos, costos y margen). La matriz de permisos y de confidencialidad en `supabase/seed-tests/security_matrix.test.sql` y E2E por empleado. Datos demo en [demo-local.md](demo-local.md) para la demostración a JP. Actualiza [producto-v1.md](producto-v1.md) y [seguridad.md](seguridad.md).
- **Fuera de alcance:** funciones nuevas.
- **Pruebas:** `pnpm --filter @transport/e2e e2e` completo y `supabase test db`; capturas del recorrido en claro y oscuro.
- **Dependencias:** todos.

---

## 3. Avisos de Logística: lo que funciona tras la ola (respuesta a JP)

Logística recibe avisos en la app (`/logistica/notificaciones`) y por correo. El tercer canal, los avisos del navegador (M4, M-D2), está construido y apagado hasta que existan las llaves VAPID ([release.md](release.md) §3.13); cuando se prenda llevará los mismos avisos de esta tabla a quien lo active en su dispositivo. Cada persona recibe y ve solo los avisos de lo que puede ver: el principal, todos; un empleado, los de los permisos que tiene hoy (si se le quita un permiso, deja de verlos y de recibirlos por correo; si se le desactiva, no recibe ninguno). La tabla de ruteo vive en Postgres (`logistics_notice_perm`, L13) y se espeja en `packages/shared/src/logistics-notices.ts`.

| Evento | Aviso | Principal | Empleado con el permiso | Bloque |
|---|---|---|---|---|
| Cliente envía carga | `brokered_load_requested` | Sí | `loads.view` | W2, L13 |
| Cliente pide cotización urgente | `brokered_load_requested` con `urgent: true`; reemplaza al normal si nadie lo ha leído y todavía no se envió | Sí | `loads.view` | Q5 |
| Cliente acepta cotización | `brokered_quote_approved` | Sí | `loads.view` | W2, L13 |
| Cliente rechaza cotización | `brokered_quote_rejected` | Sí | `loads.view` | L4 |
| Cliente cambia una carga que ya envió | `brokered_load_changed` | Sí | `loads.view` | N10 |
| Transportista oferta o contraoferta | `offer_received` y `counter_offer_received` | Sí | `loads.view` | W2, L13 |
| Viaje confirmado | `trip_confirmed_logistics` | Sí | `trips.view` | L7 |
| Cobertura del seguro por confirmar | `coverage_confirmation_pending` | Sí | `trips.coverage` | N2 |
| Retraso, robo, accidente, incidencia | `incident_reported` | Sí | `trips.view` | L7 |
| Aprobación de margen por decidir | `margin_approval_requested` | Sí | No (no se delega) | L5 |
| Respuesta a su solicitud de margen | `margin_approval_decided` | No aplica | El empleado que la pidió | L5 |
| Verificación pendiente | `verification_pending` | Sí | `directory.verify` | L9 |
| Corrección solicitada | `correction_requested` | Es de la empresa, no de Logística | | L9 |
| Documento por vencer | `document_expiring` (con la empresa) | Sí | `directory.view` | L13 |
| Pago vencido | `freight_overdue` | Sí | `finance.view` | L13, M1b |
| Transportista pide pago rápido | `quick_pay_requested` | Sí | `finance.authorize`, con `finance.view` | M1, M1b |

Los avisos se crean una vez por persona al ocurrir el evento; el documento por vencer avisa a 30 y a 7 días, y el pago vencido, el día después de la fecha de pago (cron diario).

---

## 4. Riesgos y pasos para Mateo

| Riesgo | Mitigación |
|---|---|
| Un permiso mal aplicado deja ver precios o márgenes a quien no debe | Modelo aditivo: el principal no cambia; cada bloque con pgTAP de cada celda "No" de §1.2; matriz completa en L14 |
| Conflicto de interés de la cuenta de JP | Aceptado para el piloto (L-D4); todo queda en `audit_log` |
| Leer chats sin que lo sepan los participantes | Aviso visible y aviso de privacidad (L-D8); revisión legal de JP |
| Bloques en paralelo chocan en migraciones, `packages/shared/src/db.ts` y el layout de `/logistica` | Rebase y renombrar migraciones antes del merge (§0.1); copy en archivo propio |
| La decisión cambia en la reunión del 19-dic | Las decisiones son propuestas y reversibles (§0.4); se ajusta este plan antes de programar |

**Pasos para Mateo:** (1) llevar L-D1 a L-D8 a la reunión del 19-dic con JP y confirmar o cambiar; (2) los PR #200–#204 siguen abiertos y no se tocan desde esta ola: cerrarlos o dejarlos es decisión suya; (3) P8 (el revisor del pipeline) va aparte; (4) L4 necesita un build u OTA de EAS si toca la app del cliente; (5) la revisión legal del aviso de privacidad (L7) es de JP.
