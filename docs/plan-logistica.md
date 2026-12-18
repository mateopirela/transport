# Plan: centro de operaciones de Logística

Documento de planeación para el centro de operaciones de Logística en `/logistica`. Complementa [plan-v1.md](plan-v1.md) y respeta [decisiones.md](decisiones.md). Si algo aquí contradice una decisión confirmada, gana la decisión confirmada y este plan se corrige.

## 1. Objetivo

Convertir `/logistica` en el centro de operaciones del equipo de Logística, con seis pestañas: **Inicio, Cargas, Viajes, Directorio, Finanzas y Equipo**. Cada pestaña se entrega sobre las pantallas existentes, sin duplicar lo que ya está en `main`.

Principios:

- **Un PR = un bloque.** El trabajo se divide en 6 PRs secuenciales (sección 3). Lo que se encuentre fuera del alcance de un bloque va a "Seguimiento" del PR.
- **Reglas puras en `packages/shared`** con Vitest: permisos, límites de tarifa y margen, margen bruto, UAFIR, Presupuesto vs Real, devengado vs caja y aging.
- **Cada tabla nueva lleva RLS y pgTAP.** Las transiciones de estado pasan solo por RPC.
- **Textos de UI en español** en `packages/shared/src/copy/logistics.ts`. Código, identificadores y nombres de BD en inglés.
- **Se reutiliza** la infraestructura existente de invitaciones, de segundo factor (2FA), de mapas y el módulo `money.ts`.
- **Sin registro público para Logística.** El perfil principal lo designa el administrador de plataforma. Los demás empleados entran solo por invitación.
- **Secretos fuera del repo.** Cualquier variable nueva se documenta en `.env.example` y el código se degrada con elegancia si falta.

## 2. Modelo de permisos

### 2.1 Roles dentro de Logística

| Rol                 | Cómo se obtiene                                                   | Alcance                                                        |
| ------------------- | ----------------------------------------------------------------- | -------------------------------------------------------------- |
| Perfil principal    | Designado por el administrador de plataforma (`is_primary = true`) | Todo, incluida la pestaña Equipo. Administra al resto.         |
| Empleado de Logística | Invitación del perfil principal (enlace único con vencimiento)  | Solo los permisos que el perfil principal le concede.          |
| Empleado desactivado | `active = false`                                                 | Sin acceso a ninguna pantalla ni RPC de Logística.             |

### 2.2 Catálogo de permisos

Almacenados en `logistics_staff.permissions` (jsonb) y evaluados con `has_logistics_permission(perm)` en BD y `requireLogisticsPermission(perm)` en la app.

| Permiso     | Habilita                                                                                       |
| ----------- | ---------------------------------------------------------------------------------------------- |
| `loads`     | Pestaña Cargas: cotizar, modificar cotización, publicar, aceptar/rechazar/contraofertar, asignar responsable, cancelar con motivo. |
| `trips`     | Pestaña Viajes y mapa general de viajes activos.                                               |
| `directory` | Pestaña Directorio (clientes y transportistas), solo lectura.                                  |
| `finance`   | Pestaña Finanzas, márgenes internos y reportes en Excel.                                       |
| `team`      | Reservado al perfil principal. Equipo no se delega a empleados en esta versión.                |

Reglas:

- Inicio es visible para todo empleado activo, pero cada KPI se oculta si falta el permiso que lo respalda (por ejemplo, ingresos y margen del mes requieren `finance`).
- El perfil principal tiene todos los permisos implícitamente; no depende del jsonb.
- Solo el perfil principal puede invitar, editar permisos y límites, y desactivar empleados. Un empleado únicamente lee su propia fila de `logistics_staff`.
- Un empleado desactivado pierde acceso de inmediato: `has_logistics_permission` devuelve `false` y las políticas RLS dejan de aplicarle.
- Debe existir al menos un perfil principal activo; el RPC de desactivación no permite dejar la cuenta sin él.

### 2.3 Límites de tarifa y margen

Cada empleado tiene límites configurables por el perfil principal:

- **Variación máxima de tarifa** al modificar una cotización o contraoferta (monto o porcentaje respecto a la tarifa de referencia).
- **Margen mínimo** permitido en una cotización (porcentaje).

`canModifyRate(staff, delta)` (lógica pura, `packages/shared/src/logistics-team.ts`) se replica en el RPC de cotización/contraoferta. La BD es la fuente de verdad: si el cambio excede el límite, el RPC rechaza y la UI muestra el error de `copy/logistics.ts`. El perfil principal no tiene límites.

### 2.4 Invitaciones

- El perfil principal genera un enlace único (token; solo se guarda el hash).
- Vence (expiración fija), es de un solo uso y puede revocarse.
- El canje solo pide **nombre, correo, celular y contraseña**, reutilizando los schemas existentes. Después de crear la cuenta se lleva al login normal con segundo factor; el rol Logística exige 2FA tanto en Supabase como en Cognito.
- Invitación vencida, reutilizada o revocada: el canje falla con un error genérico y no revela el motivo exacto al público.

### 2.5 Bitácora de acciones

`logistics_action_log` registra actor, acción, entidad y detalle. Se escribe desde los RPC (no desde el cliente). Acciones mínimas: invitar, canjear, cambiar permisos o límites, desactivar, asignar responsable, cancelar carga (con motivo), cotizar/modificar cotización, y altas o ediciones de finanzas. Solo el perfil principal la lee; nadie la edita ni la borra.

## 3. Bloques y PRs

Los bloques son secuenciales: cada uno depende del anterior. Todos cumplen la definición de terminado de plan-v1 §0.3 (lint, typecheck, test, RLS + pgTAP, capturas de UI, `pnpm db:types` si cambió el esquema).

### PR 1 — Equipo y permisos

**Alcance**

- Migración `20270101090000_logistics_team.sql`: `logistics_staff`, `logistics_invitations`, `logistics_action_log`; RPCs `invite_logistics_employee`, `redeem_logistics_invitation`, `set_logistics_permissions`, `deactivate_logistics_employee`, `has_logistics_permission(perm)`. RLS en todas las tablas.
- pgTAP `logistics_team.test.sql`: RLS de las tres tablas, un empleado no invita ni edita permisos, enlaces que vencen y son de un solo uso, empleado desactivado sin acceso, actor registrado en cada acción.
- `packages/shared`: `logistics-team.ts` (+ tests), `copy/logistics.ts`, reexports en `index.ts` y `copy/index.ts`.
- App: `lib/logistics/context.ts` (is_primary, permisos, límites, `requireLogisticsPermission`), `lib/logistics/team.ts`, `nav.ts` (+ tests), layout, pestaña Equipo y sus formularios.
- Admin de plataforma: `logistics-role-form.tsx` y `lib/admin/logistics-role.ts` designan al perfil principal creando `logistics_staff` con `is_primary`.
- Canje de invitaciones: página `invitacion/[token]`, `invitation-forms.tsx`, `redeem-invitation` (handler, tests y backend Cognito con 2FA forzado).
- Migración de datos: los usuarios con rol Logística existentes pasan a `logistics_staff` como perfil principal.

**Fuera de alcance:** permisos por carga individual, roles personalizados, delegar la pestaña Equipo.

### PR 2 — Confidencialidad de márgenes y propiedad de cargas

**Alcance**

- Migración `20270101100000_logistics_load_ownership.sql`: `responsible_id` y `cancel_reason` en cargas; la cancelación exige motivo y lo registra en la bitácora; RPC `assign_load_responsible`; índices y vistas para filtrar por responsable, cliente, origen, destino y fecha; chequeo de límites de tarifa y margen en el RPC de cotización/contraoferta; edición validada con `has_logistics_permission`.
- Migración `20270101110000_logistics_margin_confidentiality.sql`: `load_pricing_internal` (precio al cliente, tarifa al transportista, margen), legible solo por Logística con permiso `finance`. Revisión de vistas y RPCs de cliente y transportista para que no expongan columnas de margen.
- pgTAP `logistics_finance_confidentiality.test.sql` (parte de este PR): cliente y transportista no leen `load_pricing_internal`; límites de margen en cotización; motivo obligatorio al cancelar. La parte de tablas de finanzas se completa en el PR 5.

**Fuera de alcance:** cambios de UI (van en el PR 3), reasignación masiva de cargas.

### PR 3 — Inicio, Cargas y Viajes

**Alcance**

- `lib/logistics/home.ts`, `loads.ts` y `trips.ts` (filtros, mapa general, historial del viaje).
- Pantallas: Inicio (KPIs, ingresos y margen estimado, cargas urgentes), lista de Cargas con filtros, detalle de carga con flujo completo y margen interno solo con `finance`, Viajes con filtros, enlaces a GPS, documentos, evidencias, incidencias e historial.
- Componentes `load-actions.tsx` y `active-trips-map.tsx`, reutilizando las superficies de mapa existentes (degradan con elegancia si falta la clave de Google Maps).
- Estados de cargas: por cotizar, esperando cliente, publicadas, en negociación, contratadas, canceladas.
- E2E: se actualiza `logistics.spec.ts` con la nueva navegación y el acceso por permisos.

**Fuera de alcance:** cambios al ciclo de vida de la carga más allá de responsable y motivo de cancelación; nuevas notificaciones push.

### PR 4 — Directorio

**Alcance**

- Migración `20270101130000_logistics_directory.sql`: RPCs/vistas de solo lectura `logistics_directory_clients` y `logistics_directory_carriers`, con filtros y paginación. Acceso por permiso `directory`.
  - Clientes: verificación, viajes totales/activos/completados, rutas frecuentes, facturación histórica, pagos pendientes/vencidos, incidencias.
  - Transportistas: flota por tipo, disponibles/activos, cumplimiento de entregas, documentos y seguros vencidos o pendientes, ubicación **solo de unidades con viaje autorizado**.
- `lib/logistics/directory.ts`, páginas del Directorio y fichas de cliente y transportista.
- pgTAP de los RPC (acceso por permiso, no exposición de ubicación fuera de viajes autorizados).

**Fuera de alcance:** edición de datos de empresas desde el Directorio, exportaciones del Directorio, contacto directo (mensajería).

### PR 5 — Finanzas

**Alcance**

- Migración `20270101120000_logistics_finance.sql`: `logistics_expenses`, `logistics_recurring_costs`, `logistics_budgets`, `logistics_budget_lines`; RPCs de alta y edición; `logistics_finance_summary(month)` y `logistics_budget_vs_actual`. Separa base devengada de base de caja. RLS restringida a Logística con permiso `finance`.
- `packages/shared`: `logistics-finance.ts` (+ tests): `grossMargin`, `ebit` (UAFIR) mensual y acumulado, `budgetVsActual`, `cashFlow`, conciliación devengado vs caja, aging de CxC/CxP y filas para Excel. Todo el dinero con `money.ts`.
- App: `lib/logistics/finance.ts`, panel de Finanzas, formularios, `budget-vs-actual.tsx`, ruta de descarga `finanzas/reporte` (valida `finance`, aplica filtros) y dependencia `exceljs` en `apps/web`.
- pgTAP: se completa `logistics_finance_confidentiality.test.sql` con RLS de gastos, costos fijos y presupuestos y el permiso `finance`.

**Fuera de alcance:** facturación fiscal (CFDI), conciliación bancaria automática, contabilidad multimoneda, cierre contable mensual.

### PR 6 — E2E y documentación

**Alcance**

- `e2e/tests/logistics-team.spec.ts`: invitar empleado, canje, asignar responsable, desactivar cuenta y verificar historial.
- `e2e/tests/logistics-finance.spec.ts`: alta de gasto y presupuesto, Presupuesto vs Real, y comprobación de que cliente y transportista no ven márgenes.
- Documentación: este plan se marca como entregado y se enlaza desde `plan-v1.md` y `CONTRIBUTING.md` donde aplique; se añade guía breve de operación para el perfil principal.

**Fuera de alcance:** nuevas funcionalidades; los hallazgos van a seguimiento.

## 4. Matriz de confidencialidad de márgenes

Cada superficie ve únicamente su propio precio. Los márgenes internos viven solo en `load_pricing_internal`.

| Dato                                  | Cliente | Transportista | Logística sin `finance` | Logística con `finance` | Perfil principal |
| ------------------------------------- | :-----: | :-----------: | :---------------------: | :---------------------: | :--------------: |
| Precio ofrecido al cliente            | Sí (el suyo) | No       | Sí                      | Sí                      | Sí               |
| Tarifa ofrecida al transportista      | No      | Sí (la suya)  | Sí                      | Sí                      | Sí               |
| Margen por carga/viaje                | No      | No            | No                      | Sí                      | Sí               |
| `load_pricing_internal`               | No      | No            | No                      | Sí                      | Sí               |
| Gastos, costos fijos, presupuestos    | No      | No            | No                      | Sí                      | Sí               |
| Resumen financiero y reportes Excel   | No      | No            | No                      | Sí                      | Sí               |
| Bitácora de acciones                  | No      | No            | No                      | No                      | Sí               |

Reglas de implementación:

- Ninguna vista ni RPC de cliente o transportista incluye columnas de margen, ni el precio de la contraparte. Se revisa y se cubre con pgTAP.
- Los tipos generados (`db.ts`) se regeneran con `pnpm db:types`; no se editan a mano.
- La UI de Logística oculta el margen sin `finance`, pero la restricción real es RLS, no la interfaz.
- Los errores de RPC no filtran montos de la contraparte.

## 5. Finanzas: criterios de cálculo

- **Base devengada:** ingresos facturados y costos directos por viaje al momento del servicio. De aquí salen margen bruto por viaje y por mes, y UAFIR (mensual y acumulada) tras restar gastos operativos y costos fijos.
- **Base de caja:** solo cobros y pagos efectivos. Alimenta el flujo de efectivo.
- Un viaje con utilidad contable sin cobro **no** cambia el flujo de caja (test explícito en `logistics-finance.test.ts`).
- **CxC / CxP:** saldos pendientes con aging por rangos y marca de vencidos.
- **Presupuesto vs Real:** por mes y tipo de gasto; desviación absoluta y porcentual.
- Los costos fijos recurrentes se materializan por mes sin duplicarse.
- Todo el dinero usa `money.ts`; no se usan flotantes para montos.

## 6. Convenciones transversales

- Ramas `v1/<id>-<slug>` desde `origin/main`; un PR por bloque; squash tras CI verde y aprobación de Greptile (D14).
- Los bloques que tocan seguridad (permisos, confidencialidad) se revisan con foco explícito en `@greptileai review`.
- Migraciones con marca de tiempo creciente (`20270101090000` a `20270101130000`), una por tema, sin editar migraciones ya fusionadas.
- Las transiciones y escrituras sensibles pasan solo por RPC con `security definer`, `search_path` fijo y validación de `has_logistics_permission`.
- Sin secretos en el repo; variables nuevas en `.env.example`.

## 7. Fuera de alcance general

- Registro público del rol Logística.
- Roles o permisos personalizados más allá del catálogo de la sección 2.2.
- Facturación fiscal (CFDI) y conciliación bancaria.
- Contabilidad multimoneda y cierre contable.
- Nuevas aplicaciones móviles o pantallas en `apps/mobile`.
- Cambios a las reglas de CI o a `.greptile/`.
- Optimización de rutas, asignación automática de transportistas y precios dinámicos.

## 8. Riesgos y mitigaciones

| Riesgo                                                       | Mitigación                                                                                   |
| ------------------------------------------------------------ | -------------------------------------------------------------------------------------------- |
| Fuga de márgenes hacia cliente o transportista                | Tabla aislada, RLS, revisión de vistas/RPCs y pgTAP dedicado.                                |
| Escalada de privilegios de un empleado                        | Solo el perfil principal escribe permisos; RPCs `security definer` con verificación estricta. |
| Enlaces de invitación filtrados                               | Solo se guarda el hash, vencimiento corto, un solo uso, revocación y 2FA obligatorio.        |
| Quedarse sin perfil principal activo                          | El RPC de desactivación lo impide; la designación se hace desde el admin de plataforma.      |
| Confundir utilidad contable con caja                          | Bases separadas en BD y UI, con pruebas unitarias explícitas.                                |
| Exposición de ubicación de unidades                           | El Directorio solo muestra unidades con viaje autorizado; cubierto por pgTAP.                |

## 9. Definición de terminado por PR

- Lint, typecheck y test en verde; `pnpm format:check` limpio.
- RLS + pgTAP en cada tabla nueva; transiciones solo por RPC.
- Vitest para toda la lógica pura.
- `pnpm db:types` ejecutado si cambió el esquema.
- Capturas de UI en el PR.
- Sin secretos; variables nuevas en `.env.example`.
- Greptile con confianza ≥ 4/5 sobre el commit HEAD y todos los comentarios respondidos.