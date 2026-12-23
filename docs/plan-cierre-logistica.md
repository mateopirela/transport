# Plan de cierre de Logística (ola M)

La ola L ([plan-logistica.md](plan-logistica.md)) dejó en producción las siete pestañas que JP pidió el 2026-12-18. Al comparar su lista con lo que quedó en `main` (commit `4dd89e96`, L14), cuatro cosas no salieron como las pidió. Esta ola las cierra. Las decisiones están en [decisiones.md](decisiones.md), "Enmiendas del 2026-12-21" (M-D1 a M-D3), y eran propuestas. JP confirmó M-D2 y M-D3 el 2026-12-21, y M-D1 el 2026-12-22.

Qué no entra: publicar la app móvil con los cambios de L4 y L9, redesplegar los jobs de Blaxel con el arreglo de P8, las pruebas e2e inestables de `main` (`return-trip` y `road-intelligence`), términos y condiciones, los comentarios de JP sobre los perfiles Cliente, Coordinador y Operador, y una app móvil de Logística.

---

## 0. Cómo se ejecuta

### 0.1 Definición de terminado

La de [plan-v1.md](plan-v1.md) §0.3 y la de [plan-logistica.md](plan-logistica.md) §0.1. Un PR por bloque, rama `v1/<id>-<slug>` desde `origin/main`, gate D14.

### 0.2 Reglas propias de la ola

1. Los permisos siguen el modelo aditivo de L1: el principal pasa por `is_logistics()` y el empleado por `has_logistics_permission(perm)`. Ningún bloque relaja una RLS o una RPC existente.
2. Finanzas se delega solo con las claves `finance.*`, que da el principal y nadie trae por defecto (L-D2 y M-D1, cambiadas por JP el 2026-12-22). Cada función de Finanzas pregunta por la suya en Postgres. Autorizar un pago rápido tiene su propia clave. Administrar el equipo y aprobar un margen por debajo del mínimo siguen sin delegarse.
3. Las migraciones van después de `20261231001000` y se mergean en orden de fecha. pgTAP desde la 110.
4. M3 y M4 esperaban a que JP confirmara M-D3 y M-D2. Lo hizo el 2026-12-21, así que ya pueden empezar.

### 0.3 Orden

M0, luego M1 y M2 en paralelo, luego M3 y M4 (confirmados por JP el 2026-12-21), y M5 al final.

M1 y M2 empiezan sin esperar a JP, y eso es una excepción a [plan-logistica.md](plan-logistica.md) §0.4. Dependen de L-D2, L-D1 y L-D4, que siguen como propuestas pero ya están construidas y en producción desde la ola L. Ninguno de los dos agrega una política: M1 pone una pantalla sobre funciones de L10 que ya solo le contestan al principal, y M2 pagina datos que el Directorio y la cola ya muestran a las mismas personas. Si JP cambia una de esas tres decisiones, M1 o M2 se revierte junto con el bloque de la ola L al que pertenece. Lo único de M1 que sí es nuevo, registrar cobros y pagos, quedó fuera hasta que JP confirmó M-D1 el 2026-12-22, y va en M1b.

| Bloque | Decisiones de las que depende |
|---|---|
| M1 | L-D2 |
| M1b | M-D1 (confirmada) |
| M2 | L-D1, L-D4 |
| M3 | M-D3 (confirmada) |
| M4 | M-D2 (confirmada) |
| M5 | todas |

---

## 1. Qué falta y qué hay en el código

| # | Lo que pidió JP | Qué hay en `main` | Qué falta |
|---|---|---|---|
| 1 | Que solo él autorice pagos | Las RPC existen y solo le contestan al principal: `logistics_payment_inbox()`, `logistics_quick_pay_exposure()`, `logistics_approve_quick_pay()` y `logistics_reject_quick_pay()` (`20261228000000_logistics_finance.sql`). Ninguna pantalla las llama | La pantalla. Registrar un cobro o un pago hecho sigue siendo solo del admin (`admin_record_freight_payment`) |
| 2 | Avisos en la app, por correo y push | App y correo. `dispatch-notifications` manda push por Expo a la app móvil, y Logística no tiene app. La web no tiene service worker | Push web |
| 3 | Que la mayoría de los documentos se valide sola | Nada se aprueba solo (D10-E1, L-D5). `documents.review_source` admite `automatic` y `document_requirements.auto_review_eligible` existe, pero ninguna RPC los usa. Las señales (RFC, listas del SAT, QR) solo ordenan la cola | El revisor automático |
| 4 | Ver todo en el Directorio | `logistics_directory_company` corta en 200 vehículos y 300 documentos. `logistics_verification_queue` corta en 300 documentos y 300 empresas. Las pantallas dicen cuántos hay y no dejan ver el resto | Paginación |

Las listas del SAT sí se cargan en producción: el 2026-12-21 `sat_list_imports` tenía 20 cargas, las 20 en `completed`, la última del 2026-12-20 09:20 UTC, y el cron `import-sat-lists` estaba activo.

Límite del punto 3: hoy el QR pasa cuando el teléfono de quien subió el documento lo leyó. El servidor no consulta la fuente oficial. Para aprobar algo solo, el servidor tiene que comprobarlo contra el SAT o el INE. Eso es viable para la Constancia de Situación Fiscal y quizá para el INE. Las licencias, las pólizas y las tarjetas de circulación no tienen una fuente pública que consultar y siguen siendo manuales.

---

## 2. Bloques

#### M0 · Plan y decisiones (este PR)

Este documento, M-D1 a M-D3 en `decisiones.md` y el enlace en `plan-v1.md`. Solo documentación.

#### M1 🔒 · Pagos por autorizar

- Alcance: vista `pagos` en `/logistica/finanzas` (se agrega a `FINANCE_VIEWS` en `apps/web/src/lib/logistics/finance-url.ts`). Lista de solicitudes de pronto pago y de pagos autorizados por enviar, con transportista, monto, comisión, fechas y el bloqueo del CFDI (`carrier_invoice_blocker`). Exposición contra el límite. Aprobar, con confirmación si pasa el límite, y rechazar con motivo obligatorio. Mosaico "Pagos por autorizar" en Inicio, solo para el principal. Aviso `quick_pay_requested` también al principal, sin permiso delegable.
- Reutiliza `packages/shared/src/freight/quick-pay.ts` y el patrón de `apps/web/src/lib/freight/quick-pay-actions.ts`.
- Fuera de alcance: registrar cobros y pagos hechos desde Logística (M1b).
- Pruebas: pgTAP (un empleado con todas las claves no recibe el aviso ni llama las RPC de pagos), Vitest de la lógica pura y e2e de aprobar y rechazar.
- Revertir: quitar `pagos` de `FINANCE_VIEWS` y la ruta del aviso.

#### M1b 🔒 · Registrar cobros y pagos, y Finanzas para empleados

- Alcance: vista "Cobros y pagos" (`vista=cobros`) en Finanzas, con lo que falta por cobrar y por pagar, el formulario de cada SPEI y la lista de lo registrado con quién lo registró. RPC `logistics_record_freight_payment`, con la misma regla que la del admin (`freight_record_payment`). Cuatro claves nuevas: `finance.view`, `finance.record`, `finance.expenses` y `finance.authorize`. En Equipo, un interruptor por pestaña con sus permisos debajo. El aviso de pago vencido llega a quien ve Finanzas y el de pago rápido solicitado a quien los autoriza.
- Fuera de alcance: corregir o borrar un pago ya registrado (hoy tampoco lo hace el admin), y cancelar un viaje en tránsito (L-D3).
- Pruebas: pgTAP 138 (cada clave por separado y un empleado con todas las demás), Vitest de los interruptores y del formulario, y `e2e/tests/logistics-finance-access.spec.ts`.
- Revertir: una migración que devuelva a las funciones de L10 la comprobación de solo principal y admin, borre las funciones nuevas y las claves `finance.*` de los empleados.

#### M2 · Directorio y cola sin topes

- Alcance: RPC paginadas para los vehículos y los documentos de una empresa y para la cola de verificación, con los mismos permisos (`directory.view`, `directory.verify`) y las mismas columnas que hoy. La ficha y la cola dejan pasar de página. La consulta de una ficha se anota una vez en `audit_log`, no una por página.
- Fuera de alcance: la lista del Directorio (`logistics_directory_list`), que ya pagina.
- Pruebas: pgTAP de permisos y de que la segunda página trae lo que antes se cortaba.
- Revertir: borrar las funciones nuevas.

#### M2b · Expediente del revisor sin tope

- Origen: un comentario de revisión del PR de M2. `logistics_verification_company` (el expediente de una empresa para quien verifica) devuelve como máximo 300 documentos, y la cola ya lista todos los pendientes, así que un enlace de la cola podía apuntar a un documento que el expediente no traía.
- Alcance: una RPC paginada, `logistics_verification_company_documents(p_company_id, p_limit, p_offset, p_document_id)`, con el mismo permiso (`logistics_can_verify()`) y las mismas columnas que los documentos de hoy. Con `p_document_id` la base elige la página que contiene ese documento (una sola llamada, sin una función de posición aparte). La ficha pagina los documentos de revisión con `revision=<página>` y el enlace de la cola lleva `doc=<id>` y `#doc-<id>`, así que abre la página correcta y baja al documento con su formulario de decisión. Aprobar, rechazar o pedir corrección siguen siendo los mismos formularios, desde cualquier página, y la pantalla se queda en la misma URL. La consulta se anota una vez cada 10 minutos por persona y empresa, igual que en M2.
- Fuera de alcance: mover a SQL todo el peso de las señales de la cola; borrar `logistics_directory_company` y `logistics_verification_queue`, que ya no se usan.
- Pruebas: pgTAP de permisos, de una empresa con más de 300 documentos cuyo documento 306 se alcanza por su página, de la posición del documento, de los límites y de que nunca sale un documento de otra empresa; Vitest de la lectura de la URL y de la página.
- Revertir: `drop function public.logistics_verification_company_documents(uuid, integer, integer, uuid)`. La web necesita la función; revierte primero la web.

#### M3 🔒 · Validación automática

- Depende de M-D3, confirmada por JP el 2026-12-21.
- Alcance: (a) una función del servidor lee la URL del QR de la constancia, comprueba que sea del dominio oficial (`packages/shared/src/official-url.ts`), consulta la fuente y compara RFC, nombre y situación. Guarda el resultado. Si la fuente no responde queda como "no se pudo comprobar". La URL sale del archivo subido: el servidor lee el QR del PDF o de la imagen guardada y no usa la que mandó quien lo subió (hoy `attach_csf_qr` recibe la URL aparte del archivo y no lee el archivo). Además compara el RFC y el nombre impresos en el archivo con lo que contesta la fuente. Si el servidor no puede leer el QR del archivo, o algo no coincide, el documento se queda en la cola manual. (b) Una RPC interna aprueba con `review_source = 'automatic'` solo si el requisito tiene `auto_review_eligible`, la comprobación pasó sobre el archivo subido, el dígito del RFC pasa y `logistics_sat_state` da `clear`. Queda en `verification_reviews` y en `audit_log`. (c) Un interruptor en la configuración y un botón para que quien verifica revierta una aprobación automática. (d) La cola marca lo que se aprobó solo.
- Riesgo: que el SAT no atienda desde la región del proyecto, como ya se anotó para las listas ([release.md](release.md) §3.10). Se prueba primero. Si no responde, el bloque se queda en (a) como señal de la cola y nada se aprueba solo.
- La aprobación de la empresa sigue siendo manual.
- Hecho: función `check-csf`, migración `20270114000000_csf_check.sql`, suite 139. El interruptor es `verification.csf_check` y se publica apagado (`off`, `check`, `approve`). Cómo prenderlo: [release.md](release.md) §3.10.1. Reglas y amenazas: [seguridad.md](seguridad.md), "Constancia comprobada con el SAT".
- Prueba previa (2026-12-22): la página del validador contesta desde la imagen oficial de Edge Functions en una máquina local (`200` en 0.6 s, sin datos de nadie). No contesta a Node, que rechaza la llave de su certificado, así que la consulta no puede salir de Vercel. Desde la región del proyecto (`us-east-1`) no está probado: se sabrá con el modo `check`, que no aprueba nada.
- Además de lo que pide el alcance, no se aprueba sola una constancia de más de 3 meses, una cuyo texto puede no ser el que se ve, ni la siguiente a una que una persona rechazó o regresó.
- Falta: el aviso en la app (la web lo muestra) y revisar el texto con JP.

#### M4 · Push web

- Depende de M-D2, confirmada por JP el 2026-12-21.
- Alcance: tabla `web_push_subscriptions` con RLS (cada quien lee y borra las suyas) y RPC para registrar y borrar. Service worker en `apps/web/public/` y botón "Activar avisos en este dispositivo" en `/logistica/notificaciones`. Tercer canal en `dispatch-notifications` (`web_push_state`) con el mismo reclamo y los mismos reintentos que push y correo, así respeta el ruteo por permiso de L13 y a los empleados desactivados.
- Variables: `VAPID_PUBLIC_KEY` y `VAPID_PRIVATE_KEY`. Si faltan, el canal se omite y el botón no aparece.
- La suscripción es de la cuenta que la activó. Al cerrar sesión, la web la borra del servidor y del navegador antes de terminar la sesión, como hace la app con su token de push (`apps/mobile/src/lib/push-session.ts`). Si otra cuenta entra en el mismo navegador, la suscripción anterior se borra y la nueva cuenta tiene que activarla de nuevo. El envío comprueba que la suscripción siga siendo de quien recibe el aviso.
- Pruebas: pgTAP de la tabla y e2e con dos cuentas en el mismo navegador (la segunda no recibe los avisos de la primera, y después de cerrar sesión no llega ninguno).
- Límite: en iPhone solo funciona si la persona agrega la web a la pantalla de inicio.
- Hecho: migración `20270113000000_web_push.sql`, suite 140. Reglas en [seguridad.md](seguridad.md), "Avisos en el navegador de Logística". Queda apagado hasta que Mateo ponga las llaves ([release.md](release.md) §3.13).

#### M5 · Cierre

- e2e de autorizar y rechazar un pago, de la segunda página del Directorio y, si M3 entró, de una constancia aprobada sola.
- Filas nuevas en `supabase/seed-tests/security_matrix.test.sql`.
- Actualizar [plan-logistica.md](plan-logistica.md) §3, [producto-v1.md](producto-v1.md), [seguridad.md](seguridad.md), [demo-local.md](demo-local.md) y una entrada en Novedades.
- Hecho junto con N11. Autorizar y rechazar un pago ya se probaba en `e2e/tests/logistics-payments.spec.ts` (M1). Se agregaron la segunda página de documentos de una ficha (`logistics-directory.spec.ts`) y una constancia aprobada sola que Logística regresa (`csf-check.spec.ts`). Esa constancia viene en la seed: la aprobación en sí la prueba la suite 139, porque solo la hace el servidor.

---

## 3. Estado final (2026-12-23)

M0, M1, M1b, M2, M2b, M3, M4 y M5 están en `main`. M3 y M4 se publicaron apagados.

## 4. Pasos para Mateo

1. Generar el par de llaves VAPID y ponerlo en los secretos de Supabase y en Vercel ([release.md](release.md) §3.13). No se crea ninguna cuenta. Con eso se prende M4.
2. Revisar con JP el aviso a las empresas de que su constancia se comprueba contra el SAT, y prender M3 ([release.md](release.md) §3.10.1).
3. Las demás preguntas para JP están en [preguntas-jp.md](preguntas-jp.md).
