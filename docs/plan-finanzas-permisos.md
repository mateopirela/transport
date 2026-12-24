# Plan: finanzas, exportación, permisos granulares y administración desde Logística

Este documento parte una solicitud grande en bloques ordenados. Cumple la regla del repo: **un PR = un bloque**, con su alcance y su "fuera de alcance". Lo que se descubra fuera del bloque en curso va a la sección "Seguimiento" del PR; no se arregla ahí.

## 1. Solicitud original

La solicitud agrupa cinco temas:

1. **Finanzas completas** en Logística: cobros, pagos, saldos pendientes, presupuestos y UAFIR.
2. **Exportación a Google Sheets** de los reportes financieros.
3. **Administración general para JP** (dueño de Logística) desde `/logistica`, sin necesidad de sesión admin.
4. **Permisos granulares por empleado** de Logística: una clave por pestaña y por función.
5. **Verificación de conexión entre perfiles** (cliente, transportista, gerente, coordinador, operador) y una **prueba E2E** del ciclo completo.

## 2. Principios

- **La seguridad vive en la base de datos.** RLS y RPC deciden; la UI solo refleja lo que la BD ya permite. Ocultar una pestaña nunca sustituye al permiso real.
- **Fuente única de permisos.** El catálogo de claves vive en `packages/shared/src/logistics-permissions.ts` y lo usan web y BD (las migraciones listan las mismas claves y un test las compara).
- **Lógica pura en `packages/shared`**, sin I/O, probada con Vitest (`finance-metrics.ts`).
- **Transiciones y escrituras sensibles solo por RPC**, con auditoría.
- **Cada tabla nueva lleva RLS y pgTAP**; si cambia el esquema se corre `pnpm db:types`.
- **Textos de UI en español** en `packages/shared/src/copy/`; código, identificadores y commits en inglés.
- **Sin secretos ni cuentas en la nube.** Ninguna integración requiere credenciales de Google.
- No se quitan ni relajan jobs de CI ni reglas de `.greptile/`.

## 3. Bloques

Los bloques van en este orden porque cada uno depende de la base que deja el anterior. Cada bloque es un PR, en rama `v1/<id>-<slug>` desde `origin/main`.

### Bloque A — Permisos granulares (base de seguridad)

**Alcance**
- `packages/shared/src/logistics-permissions.ts` (+ test): catálogo tipado, plantillas por rol, validación pura y dependencias (registrar implica ver). El dueño JP tiene todo.
- Migración `logistics_employee_permissions`: tabla con RLS, función `has_logistics_permission(key)` (el dueño JP siempre la satisface) y RPC `set_employee_permissions` con auditoría. Un empleado no puede darse permisos a sí mismo.
- Endurecer RLS y chequeos de RPC de finanzas, directorio, verificación, cargas y viajes para exigir el permiso correspondiente.
- Web: `tabs.ts`, `access.ts`, `context.ts`, `team.ts`, `team-actions.ts`, editor de permisos en `/logistica/equipo/[id]`, y copy en `copy/logistics-team.ts`.
- pgTAP: un empleado con permisos parciales solo accede a lo concedido (por SELECT y por RPC); revocar corta el acceso de inmediato.

**Fuera de alcance**: cambios de finanzas, exportación y páginas de administración.

### Bloque B — Finanzas: saldos, presupuestos y UAFIR

**Alcance**
- `packages/shared/src/finance-metrics.ts` (+ test): ingresos, gastos, margen, UAFIR, ejecución contra presupuesto y saldos pendientes por cobro y por pago. Redondeo a centavos, pagos parciales, reversos y margen con ingreso 0.
- Migración `finance_budgets`: tabla con RLS restringida por permiso de finanzas, escritura solo por RPC `set_finance_budget` con auditoría, y vista o RPC de resumen. Si faltan campos de fechas, montos o saldos en cobros y pagos existentes, se completan aquí.
- Web: `finance.ts`, `finance-report.ts`, `payments.ts`, `payments-actions.ts`, `margin-actions.ts`, `budget.ts`, `budget-actions.ts`, `budget-forms.tsx`, `finance-views.tsx`, `payments-view.tsx` y `/logistica/finanzas`.
- Copy en `copy/logistics-finance.ts`.
- pgTAP: RLS de `finance_budgets`, escritura solo por RPC, empleado sin permiso no lee ni escribe, UAFIR y saldos correctos.

**Fuera de alcance**: exportación, permisos nuevos (se usan los del bloque A), administración general.

### Bloque C — Exportación CSV y XLSX (Google Sheets)

**Alcance**
- Serializador CSV en `finance-export.ts`: UTF-8 con BOM, escape correcto de comas, comillas y saltos de línea, y neutralización de prefijos de fórmula (`=`, `+`, `-`, `@`). Mismo reporte y mismas columnas que el XLSX.
- Ruta `/logistica/finanzas/exportar` con `format=xlsx|csv` y verificación del permiso de exportar; cabeceras de descarga correctas.
- Botones de exportación e instrucciones de importación en Google Sheets (copy).
- Vitest: CSV con casos especiales, prefijos peligrosos, acentos y paridad de columnas con el XLSX.

**Fuera de alcance**: cualquier integración con la API de Google Sheets; URL públicas legibles por Sheets.

### Bloque D — Administración general para JP desde Logística

**Alcance**
- Migración `logistics_owner_admin`: las RPC administrativas (ajustes, incidencias, carreteras, auditoría, usuarios, suscripciones) aceptan al dueño de Logística además del admin, sin ampliar el acceso de otros perfiles. Cada cambio queda auditado.
- Guardas en `lib/admin/actions.ts`, `settings-actions.ts` y `road-actions.ts`, manteniendo los controles de segundo factor existentes.
- Páginas `/logistica/ajustes`, `/logistica/incidencias`, `/logistica/carreteras` y `/logistica/auditoria`, reutilizando los componentes admin.
- Menú en `lib/nav.ts` (+ test), visible solo con permiso o rol de dueño.
- Copy en `copy/logistics-owner.ts`.
- pgTAP: JP ejecuta operaciones administrativas; empleados, clientes y transportistas siguen bloqueados.

**Fuera de alcance**: dar rol admin a JP; cambios a las páginas `/admin` existentes más allá de la guarda.

### Bloque E — Verificación de conexión entre perfiles y prueba E2E

**Alcance**
- pgTAP `profile_connection_visibility`: el cliente solo crea cargas hacia Logística y no las ve publicadas a transportistas; los transportistas solo ven cargas publicadas por Logística; tras contratar el viaje, cliente, gerente, coordinador y operador ven únicamente los documentos, chats e información que les corresponden.
- Datos semilla E2E (`e2e/support/data.ts`): empleado con permisos parciales, transportista, gerente, coordinador y operador.
- Casos E2E en `logistics-team`, `logistics-finance` y `logistics-owner`.
- `e2e/tests/logistics-full-cycle.spec.ts`: envío de carga a Logística, cotización y negociación, publicación, contratación, asignación de camión y operador, seguimiento GPS, entrega con evidencias, factura, cobro y pago al transportista, verificando en cada paso qué ve cada perfil. Reutiliza los helpers de `e2e/support`.

**Fuera de alcance**: nuevas funciones de producto; si la prueba descubre un fallo, se registra en "Seguimiento" y se corrige en el bloque que corresponda.

## 4. Fuera de alcance de toda la solicitud

- Integración con la API de Google Sheets (OAuth, cuentas de servicio, escritura automática en hojas).
- Contabilidad fiscal formal: la UAFIR es un indicador de gestión, no un estado financiero oficial ni una declaración.
- Conciliación bancaria automática y facturación electrónica nueva (se usa la existente).
- Nuevos roles de plataforma; los permisos granulares aplican solo a empleados de Logística.
- Cambios de CI, de `.greptile/` o de la configuración de hosting.

## 5. Decisiones

### D-1. Exportación: CSV y XLSX en lugar de la API de Google Sheets

**Decisión.** Se entrega CSV UTF-8 con BOM y el XLSX ya existente. Google Sheets importa ambos directamente (Archivo → Importar → Subir).

**Razones**
- No requiere credenciales, OAuth ni cuentas de Google, en línea con la regla de no crear cuentas ni recursos en la nube ni guardar secretos.
- Evita una dependencia externa que pueda fallar y una superficie de seguridad adicional (tokens de terceros almacenados).
- El mismo reporte alimenta pantalla, CSV y XLSX, así que las columnas no divergen.
- Datos financieros: no se publica ninguna URL abierta que Sheets pueda leer con `IMPORTDATA`. Esa opción exigiría un enlace público o con token, que filtraría información financiera. La descarga siempre pasa por sesión autenticada y verificación del permiso de exportar.

**Mitigaciones de seguridad del CSV**
- Neutralización de inyección de fórmulas: las celdas de texto que empiezan con `=`, `+`, `-` o `@` se prefijan para que Sheets y Excel no las ejecuten.
- Escape de comillas, comas y saltos de línea según RFC 4180.
- El botón "Abrir en Google Sheets / Descargar CSV" descarga el archivo y muestra las instrucciones de importación; no abre ninguna URL con datos.

**Reevaluación.** Si más adelante se necesita sincronización automática, será un bloque propio con credenciales por variables de entorno, degradación elegante si faltan y revisión de seguridad.

### D-2. Significado de UAFIR

**Decisión.** En este producto, **UAFIR** es la **utilidad antes de financiamiento e impuestos** (resultado operativo): ingresos menos gastos operativos, sin considerar intereses, comisiones financieras ni impuestos.

**Fórmula**
- `UAFIR = ingresos operativos − gastos operativos`
- Los ingresos son los cobros a clientes por viajes; los gastos operativos son los pagos a transportistas y otros costos operativos registrados.
- Quedan excluidos del cálculo: intereses, comisiones bancarias y financieras, e impuestos (IVA, ISR). Si en el futuro se registran, se clasifican en categorías excluidas y no alteran la UAFIR.
- El margen se expresa como `UAFIR / ingresos`; con ingreso 0 el margen es 0 (no `NaN` ni infinito).

**Notas**
- Es el equivalente en español de EBIT/UAII. Se escribe "UAFIR" en la UI con una descripción corta en el copy para quien no conozca la sigla.
- Es un indicador de gestión interno. No sustituye la contabilidad fiscal.
- Si el negocio confirma otra definición, se cambia únicamente `finance-metrics.ts` y su copy, ya que la lógica está aislada en un solo módulo con pruebas.

### D-3. Permisos: la BD decide

**Decisión.** `has_logistics_permission(key)` se aplica en RLS y en las RPC; el dueño JP siempre la satisface. La web resuelve los permisos efectivos desde la BD y solo los refleja en navegación y guardas. Los permisos tienen dependencias (registrar implica ver) validadas en el catálogo compartido y en la RPC.

### D-4. JP administra desde Logística sin ser admin

**Decisión.** Se amplían las RPC administrativas para aceptar al dueño de Logística, en lugar de otorgarle el rol admin. Así no se amplía el acceso de otros perfiles y cada acción queda auditada. Los controles de segundo factor existentes se mantienen.

## 6. Reglas de entrega por bloque

Cada PR debe cumplir la definición de terminado (plan-v1 §0.3):

- `pnpm lint`, `pnpm typecheck` y `pnpm test` en verde; `pnpm format:check`.
- RLS y pgTAP en cada tabla nueva; `supabase test db` en verde.
- `pnpm db:types` si cambió el esquema.
- Vitest para toda la lógica pura.
- Capturas en el PR para cambios de UI.
- Textos de UI en `packages/shared/src/copy/`.
- Sin secretos; variables nuevas, si las hubiera, en `.env.example`.
- Gate de merge D14: CI verde y aprobación de Greptile (confianza ≥ 4/5); se responde cada comentario.

## 7. Riesgos

| Riesgo | Mitigación |
| --- | --- |
| Que la UI oculte pero la BD permita | Toda restricción se implementa primero en RLS/RPC y se prueba con pgTAP por SELECT y por RPC |
| Divergencia entre catálogo web y BD | Fuente única en `packages/shared`; test que compara claves con las de la migración |
| Escalada de privilegios al editar permisos | `set_employee_permissions` exige dueño o permiso de equipo; nadie puede darse permisos a sí mismo; auditoría |
| Ampliar RPC admin a JP abre acceso de más | Condición explícita del dueño de Logística; pgTAP confirma que empleados, clientes y transportistas siguen bloqueados |
| Inyección de fórmulas en CSV | Neutralización de prefijos peligrosos con pruebas en Vitest |
| Fuga de datos financieros por enlaces públicos | No se publican URL abiertas; descarga solo autenticada y con permiso de exportar |
| Errores de redondeo en saldos | Cálculo en centavos enteros en `finance-metrics.ts`, con pruebas de redondeo y pagos parciales |
| Bloques demasiado grandes | Un PR por bloque; si uno crece, se divide y lo sobrante va a "Seguimiento" |

## 8. Orden y dependencias

1. **A (permisos)** no depende de nada y habilita a los demás.
2. **B (finanzas)** depende de A para las claves de finanzas.
3. **C (exportación)** depende de B (mismo reporte) y de A (permiso de exportar).
4. **D (administración JP)** depende de A (permiso o rol de dueño en el menú).
5. **E (verificación y E2E)** va al final porque ejercita todo lo anterior.

B y D pueden avanzar en paralelo una vez integrado A.

## 9. Seguimiento

Lo que se encuentre fuera de alcance durante cada bloque se anota en la sección "Seguimiento" del PR correspondiente y, si procede, se añade aquí como un nuevo bloque.