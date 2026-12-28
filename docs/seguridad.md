# Auditoría de seguridad y RLS (B24)

Revisión de la V1 antes del piloto: aislamiento entre empresas (RLS), Storage, funciones `security definer`, límites de frecuencia de las Edge Functions y dependencias. Fecha: 2026-10-16, sobre `main` con los bloques B00–B26 integrados.

**Resultado:** cero hallazgos altos abiertos. Lo que se encontró quedó corregido en este bloque o aceptado con su motivo (ver [Hallazgos](#hallazgos)).

## Modelo de seguridad (recordatorio)

- Toda la autorización vive en Postgres: RLS en cada tabla y RPC `security definer` con `search_path` fijo y validación explícita del que llama.
- Las apps solo usan la _anon key_ y el JWT del usuario. La _service role_ solo existe en Edge Functions y CI.
- Los clientes **no borran** filas (borrado lógico con `archived_at`) y solo escriben directo, por columnas concretas, en 7 tablas con política propia. Todo lo demás pasa por RPC.

## Cómo se verifica

Dos suites pgTAP, ambas en el job `db` de CI:

| Suite | Qué prueba |
| --- | --- |
| `supabase/tests/database/18_security_audit.test.sql` | Invariantes del catálogo, que también cubren lo que agreguen bloques futuros: anon sin privilegios en `public`; `authenticated` sin `DELETE`, `TRUNCATE` ni escrituras sobre la tabla completa; lista cerrada de tablas con escritura directa, cada una con su política; ninguna política para `anon`/`PUBLIC` ni con `true` a secas; tablas inmutables solo de lectura; vistas con `security_invoker`; Realtime solo en tablas con RLS; buckets privados con límite de tamaño y tipo; inventario cerrado de funciones `security definer`, con una sola firma por nombre (una sobrecarga no se cuela en la lista revisada). |
| `supabase/seed-tests/security_matrix.test.sql` | La matriz **rol × tabla × operación × otra empresa** sobre los datos demo (más una fila de prueba en cada tabla que la seed deja vacía). |

La matriz:

- **Lectura:** cada usuario de la seed (Cliente, Gerente, Coordinador y Operador de cada empresa, y el hombre-camión), un usuario "ajeno" de cada rol (empresas aprobadas sin relación con la seed) y anon leen todas las tablas y los objetos de Storage. Cada fila visible debe pertenecer a su empresa según las reglas de propiedad de la prueba (`tests.ownership`). Esas reglas incluyen las excepciones de producto: las cargas abiertas son visibles para transportistas aprobados y el Cliente ve el GPS solo mientras el viaje está activo.
- **Actualización:** lo mismo con las filas que cada uno logra actualizar en las tablas con escritura directa. Borrar no está permitido para nadie (lo prueba la suite 18).
- **RPC:** los usuarios ajenos llaman cada RPC de cliente sobre filas de la seed. Cada llamada debe fallar con `42501`, o no cambiar nada y no devolver nada. Cualquier otro error (una función que no existe, un argumento o una fila de prueba rota) hace fallar la matriz, porque significa que la llamada no llegó a su validación. Hoy todas fallan con `42501`. Un caso de control confirma que el Operador del viaje sí puede hacer la misma llamada.

- **Unidades de negocio (G1a.2 en adelante):** un Coordinador solo lee las filas de sus unidades de negocio (`tests.unit_ownership`): camiones, operadores, invitaciones, disponibilidad, unidades por liberar (G5), documentos, negociaciones y ofertas, viajes con sus eventos, evidencia, documentos de viaje, documentos compartidos (G6), incidencias, ubicaciones, chats y mensajes. Las demás tablas de la empresa (unidades de negocio, rutas habituales, documentos de la empresa, cargas publicadas) las comparten el Gerente y sus Coordinadores. Además, el Coordinador de otra unidad de negocio de la misma empresa llama cada RPC de la unidad ajena y debe recibir `42501`.
- **Tablas de §G:** `business_units`, `business_unit_coordinators`, `invitations` (G1b), `operator_provisioning_tickets` (G2, solo service role), `license_unit_compatibility` y `trip_document_requirements` (G3, catálogos de solo lectura), `vehicle_release_tasks` (G5), `document_shares`, `document_share_views`, `provider_approvals` y `provider_approval_events` (G6, la empresa de cada lado del par) y `share_links` (G7, la empresa que lo creó). H3 agrega `platform_settings` y `subscription_plans` (lectura para toda sesión; los planes inactivos solo para el admin), `company_subscriptions` (la empresa) y `billing_events` (solo admin). Todas tienen regla de propiedad y filas en la matriz.

La matriz crece con el esquema: falla si una tabla nueva no tiene regla de propiedad o no tiene filas, y también si una RPC de cliente nueva no está en la matriz ni en la lista revisada de RPC que solo actúan sobre el propio usuario.

## Storage

| Bucket | Ruta | Sube | Lee |
| --- | --- | --- | --- |
| `documents` | `{empresa}/{company\|vehicle\|operator}/{dueño}/{uuid}.ext` | Cliente o Transportista de la empresa; el Operador, solo en `operator/{su fila}` (R3) | La empresa, el Operador solo su carpeta (R3), y el Admin |
| `evidence` | `{viaje}/{etapa}/{uuid}.{imagen}` | Operador asignado, con el viaje activo o recién entregado | Partes del viaje |
| `trip-documents` | `{viaje}/{uuid}.{pdf\|imagen}` | Transportista del viaje (no cancelado) | Partes del viaje |
| `chat` | `{conversación}/{uuid}.{imagen\|pdf}` | Participantes | Participantes |

Los cuatro buckets son privados y limitan tamaño y tipo MIME. No hay políticas de `update` ni `delete`, así que nadie reemplaza ni borra un archivo subido. Las RPC que registran un archivo (`submit_document`, `add_trip_evidence`, `add_trip_document`, `send_message`) validan que la ruta sea la del dueño y que el archivo exista. Salvo en `submit_document`, también validan que lo haya subido quien llama.

### El operador y sus propios documentos (R3)

Desde R3 el operador sube su INE, su licencia y su selfie (D44) en la app. Lo que se abrió es lo mínimo: `submit_document` acepta el rol `operator` solo con `owner_type = 'operator'` y `owner_id = auth_operator_id()` (su fila activa; el mismo mensaje `owner does not belong to the caller company` para todo lo demás, así no revela si existe un dueño ajeno), y su subida nunca regresa a revisión una empresa rechazada. Dos políticas nuevas de Storage (`documents_bucket_insert_own_operator`, `documents_bucket_select_own_operator`) y una de tabla (`documents_select_own_operator`) le dan escribir y leer solo `{su empresa}/operator/{su fila}/…`. Un operador con la fila archivada no sube ni lee nada. La suite `69_onboarding_documents` cubre la matriz (otro operador de la empresa, el camión, la empresa, otra empresa, cliente, coordinador de otra unidad, admin sin segundo factor).

## Funciones `security definer`

Se revisaron las 54 que podían llamar los clientes (55 con `consume_rate_limit`, de este bloque; incluye `track_product_event` de B25, que solo registra eventos del propio usuario) y las 14 que solo usa la service role (triggers y RPC de Edge Functions). Las cron (`expire_stale_loads`, `process_document_expiry`, `remind_stale_trip_locations`, `invoke_notification_dispatcher`) no son ejecutables por ningún rol de la API. Las RPC de Edge Functions (`claim_notifications`, `record_notification_dispatch`, `delete_push_tokens`, `consume_service_rate_limit`) no dependen solo del permiso de ejecución: además exigen el claim `role = service_role` del JWT (F2), así que un `grant` accidental a `authenticated` no las abre.

Criterios: `search_path` fijo, `auth.uid()` obligatorio, validación explícita de rol y empresa antes de leer o escribir, error `42501` sin revelar si la fila existe, revocadas de `PUBLIC` y `anon`, y escritas en SQL o PL/pgSQL. Todas cumplen. La suite 18 guarda el inventario: una función nueva que los clientes puedan ejecutar hace fallar CI hasta que se revisa y se agrega a la lista (y a la matriz).

**G1b (invitaciones por enlace).** Se agregan `create_invitation`, `revoke_invitation`, `accept_coordinator_invitation` e `invitation_preview` para clientes, y `redeem_operator_invitation_service` solo para la service role (exige además el claim `role = service_role`, como las RPC de Edge Functions). `invitation_preview` es la única función `security definer` que `anon` puede ejecutar, a propósito: el enlace es la credencial (token de 32 bytes aleatorios, 256 bits, del que solo se guarda el SHA-256), y el preview responde lo mismo (`22023`) para un token desconocido, mal formado, vencido, usado o revocado, sin devolver ningún id. Los tests 00 y 18 la listan como excepción revisada. Un restablecimiento de acceso solo se emite y se canjea para una cuenta con rol `operator` de la misma empresa (nunca para el Gerente de un hombre-camión), y solo lo emite el Gerente o un Coordinador de la unidad de negocio del operador.

**Excepción revisada (G7, D23): enlaces compartidos.** `public_shared_load` y `public_shared_trip` son, junto con `invitation_preview` (G1b), las **únicas** funciones `security definer` que `anon` puede ejecutar (las suites 00 y 18 lo fijan con una lista cerrada). Su única credencial es un token de 32 bytes aleatorios (`gen_random_bytes`, 256 bits, base64url) del que la tabla `share_links` guarda solo el SHA-256; el token se devuelve una vez en `create_share_link` y los clientes no pueden leer `token_hash` (permiso por columnas). Un token desconocido, vencido o revocado da el mismo `42501`. Devuelven JSON saneado (ciudades y estados, ventanas, tipo de carga, peso, unidad; en el viaje, estado, línea de tiempo sin notas, última posición solo mientras está activo, razón social del transportista y placa enmascarada) y nunca precio, direcciones, contactos, documentos, chat ni operador: la suite 37 compara las llaves con una lista permitida y la web las vuelve a validar con esquemas estrictos. `create_share_link`, `revoke_share_link` y `open_internal_share` (enlace interno: solo personal y operadores de la empresa que lo creó) exigen sesión.

**Viaje por enlace al operador (H2, D29).** Reutiliza `share_links` con el tipo `trip_operator` (mismo token de 256 bits, solo su SHA-256 guardado) y **exige sesión**: `anon` no ejecuta `create_trip_operator_link` ni `open_trip_operator_link`. Solo lo emite el Gerente o un coordinador de la unidad de negocio del viaje (`can_operate_unit`) con el viaje entre `assigned` y `unloading`; hay a lo sumo un enlace vivo por viaje (índice único parcial) y emitir otro revoca el anterior. Abrirlo devuelve solo `{ tripId, target }`: `operator` si quien llama es el operador del enlace y sigue asignado, `carrier` si es personal de la unidad; cualquier otro caso da el mismo `22023 invalid or expired link`, sin ids. Un trigger en `trips` lo revoca al cambiar de operador o al cerrar o cancelar el viaje, bajo el mismo bloqueo del viaje que `assign_trip` (suites 47 y 48). La página pública `/viaje/<token>` no consulta el token ni muestra datos del viaje (`no-referrer`, `noindex`, sin caché).

**G4 (Mi empresa).** Se agregan para clientes `create_business_unit`, `rename_business_unit`, `archive_business_unit`, `set_coordinator_units`, `remove_company_member`, `move_vehicle_to_unit` y `move_operator_to_unit`. Todas empiezan por `require_manager_company_id()` (la empresa de `auth_fleet_company_id()`, o `42501`), así que solo el Gerente las usa y solo sobre filas de su propia empresa; un Coordinador, un operador o el Gerente de otra empresa reciben `42501` sin saber si la fila existe. `create_business_unit` solo crea en la empresa del que llama (lista de RPC con alcance propio de la matriz). Dar de baja a un Coordinador le quita la empresa y sus unidades de negocio en la misma transacción: como todas las políticas leen el perfil, pierde el acceso al instante, y se revocan los enlaces pendientes que emitió. El trigger `require_active_business_unit` (service role) impide agregar o mover camiones, operadores o negociaciones a una unidad de negocio archivada.

**H3 (suscripción, D30).** Se agregan para clientes `company_billing_state` (sin argumento, la empresa del Gerente o Coordinador que llama; con argumento, solo un admin puede pedir otra empresa: si no, `42501`), `admin_set_platform_setting` y `admin_update_subscription_plan` (solo admin, con validación por llave y por columna; los triggers `audit_admin_action` dejan cada cambio en `audit_log`). La bandera de piloto vive en `platform_settings`, que los clientes solo leen: nadie fuera del admin la cambia. Para la service role: `companies_create_subscription` (trigger) y las RPC de las Edge Functions de cobro, `billing_session_context_service` (solo el Gerente de una empresa transportista activa, tomado de su JWT; Checkout solo con el piloto terminado y un plan con precio), `billing_link_customer_service` (liga el cliente de Stripe una vez), `billing_begin_checkout_service` y `billing_save_checkout_service` (una sola sesión de Checkout por empresa a la vez: se reutiliza la abierta y un arriendo de 60 s bajo el candado de la fila impide crear dos) y `billing_apply_event_service` (idempotente por id de evento; el webhook guarda la suscripción actual del cliente leída en Stripe, nunca la que nombra el evento; ordena las lecturas por la hora en que se hicieron, así una lectura anterior nunca pisa una posterior, y una suscripción cancelada nunca vuelve a activa). Las tres exigen además el claim `role = service_role`. El webhook verifica `Stripe-Signature` con `STRIPE_WEBHOOK_SECRET` sobre el cuerpo crudo antes de leer nada, y lee la suscripción en Stripe en vez de confiar en el evento; la empresa sale del cliente ligado, nunca de metadatos del evento. Ninguna clave de Stripe llega a la web ni a la app (solo son secretos de Edge Functions). El bloqueo futuro (`assert_billing_allows`, interna) solo actúa con el piloto terminado y `billing.enforcement = 'block'`, y solo lo llaman `make_offer` y `set_vehicle_availability`: la suite 44 comprueba que ninguna otra función lo llama (viajes en curso, ubicación, evidencias, chat, cancelación y documentos nunca se bloquean).

**I3 (libro del flete, D08-E2, D33-E1).** `freight_ledgers` y `freight_payments` solo las lee el admin (RLS) y nadie las escribe directo. Cada lado lee sus columnas con su RPC: `shipper_freight_ledger` (la empresa cliente que llama: monto, plazo, vencimiento, estado y sus pagos `client_to_fulmis`; nunca comisión ni neto) y `carrier_freight_ledger` (el Gerente toda su empresa, el Coordinador sus unidades de negocio, el operador nada: flete, comisión, neto, su fecha, su estado y sus pagos `fulmis_to_carrier`; nunca el plazo, el estado ni los pagos del cliente). `admin_freight_ledger`, `admin_record_freight_payment`, `admin_set_company_payment_terms`, `admin_set_company_commission` y `admin_resolve_freight_review` son solo del admin (`42501` para cualquier otro) y quedan en `audit_log` por los triggers. Los pagos son idempotentes (clave de rastreo única por dirección; desde O1, entre los pagos sin anular) y se serializan con el candado del libro del viaje (suite 52). La comisión general (`freight.commission_bps`) solo la lee el admin: una política restrictiva oculta las llaves `freight.*` de `platform_settings` al resto. Los avisos (`freight_payment_received`, `freight_overdue`, `freight_on_hold`) llevan solo el monto del lado que los recibe. Para la service role solo queda el trigger `freight_ledger_sync_trip`; `process_freight_due` (pg_cron) no lo ejecuta ningún rol de la API.

**I5 (facturas del flete, D37).** `freight_invoices` tiene RLS por lado: el cliente lee solo los CFDI de Fulmis (`fulmis_to_client`) de sus viajes; el Gerente y el Coordinador de la unidad de negocio del viaje, solo el CFDI del transportista a Fulmis (`carrier_to_fulmis`); el operador y las otras empresas, nada; el admin, los dos. Cada fila trae solo el total de su lado, así que el cliente nunca ve el neto ni el transportista el monto al cliente (I.0.3). La columna `uploaded_by` no se concede a `authenticated`. Nadie escribe la tabla directo: las Edge Functions `validate-carrier-cfdi` e `issue-client-cfdi` toman el usuario del JWT, limitan por usuario (`freight_invoice_upload`), leen el cuerpo con tope (XML 1 MiB, PDF 5 MiB), parsean el XML sin DTD ni entidades (`packages/shared/src/freight/cfdi.ts`: rechaza `<!DOCTYPE`/`<!ENTITY`, solo las cinco entidades predefinidas y referencias numéricas, con límites de profundidad, elementos y atributos) y llaman `check_freight_invoice_service` y `record_freight_invoice_service` (solo service role, revisan la claim de rol): quién sube (Gerente o Coordinador de la unidad para el del transportista; solo admin para el del cliente), emisor, receptor (solo con `fulmis.rfc`; si no, "Sin validar"), total ± 1 centavo, MXN, UUID único, uno por lado y viaje, no cancelado y, para el cliente, con plazo. El registro vuelve a revisar todo bajo el candado del libro y la subida del admin queda en `audit_log`. El bucket privado `invoices` no tiene política de subida (solo la service role escribe, con nombres aleatorios) y su lectura exige una factura registrada que el usuario pueda leer, así que nadie descarga la del otro lado; la web firma cada archivo 60 s con la sesión del usuario. Suite 56.

**I6 (cargas intermediadas, D39).** El precio al cliente vive solo en `load_client_prices` (RLS: su cliente y el admin; nadie la escribe directo; fuera de Realtime) y en el libro del flete (solo admin). La tarifa al transportista es `loads.proposed_price_cents`, así que ningún camino del transportista lee otra columna de precio. Al cliente se le ocultan, con políticas **restrictivas** (aplican también a Realtime), la fila de `loads` de su carga intermediada, sus `negotiations`, `offers` y el chat de negociación; sus pantallas leen `client_loads()`, que pone su precio en lugar de la tarifa. `load_is_brokered` (para las políticas) solo responde `true` al cliente de la carga, a un transportista que la negoció y al admin; las funciones internas usan `load_brokered`, sin permiso para la API. En la negociación, el lado `shipper` de una intermediada es Transport y solo lo opera un admin (`lock_offer_for_response`); nunca por encima del precio al cliente (`assert_brokered_margin`). `request_brokered_load` comparte el límite de `create_load` (trigger de `loads`). Suites 57 y 58 y la matriz de seguridad.

**I4 (pago rápido, D38).** No hay tabla nueva: el pago rápido vive en columnas de `freight_ledgers` (solo las lee el admin por RLS y nadie las escribe directo). La tarifa (`freight.quick_pay_fee_bps`) y el límite de exposición (`freight.quick_pay_exposure_limit_cents`) son llaves `freight.*`, ocultas a todos menos al admin por la política restrictiva de I3; el personal del transportista lee solo la tarifa vigente con `carrier_quick_pay_fee_bps` (el cliente y el operador reciben `42501`). `request_quick_pay` la pide el Gerente o el Coordinador de la unidad de negocio del viaje (`42501` para cualquier otro, incluido el admin, sin decir si el viaje existe), toma el viaje (compartido) y luego el libro (como I3 e I5), exige la entrega registrada, el CFDI del transportista a Fulmis (I5), su lado `pending` u `on_hold` sin pagos y la tarifa que vio quien la pide (si cambió, `55000 fee_changed` y no cobra otra); congela la tarifa y su monto (calculado con `freight_commission_cents`, el único redondeo; una restricción lo vuelve a comprobar). `admin_approve_quick_pay` y `admin_reject_quick_pay` son solo del admin y quedan en `audit_log`; la aprobación toma primero un candado consultivo de transacción, así que dos aprobaciones nunca pasan juntas el límite (sin confirmar, `55000 over_limit`). Mientras la solicitud espera no se registra pago al transportista; aprobada, se le debe el neto menos la tarifa. El cliente no se entera (I.0.3): `shipper_freight_ledger` no cambia, no recibe avisos de pago rápido y su deuda sigue igual. Los avisos (`quick_pay_requested` al admin; `quick_pay_approved` y `quick_pay_rejected` al Gerente y a los coordinadores de la unidad) llevan solo el neto rápido o el motivo. Suites 59 y 60.

**R4 (candado de viajes, D45, D10-E1).** Una sola RPC nueva para clientes, `carrier_owner_operator_gate` (solo Gerente o Coordinador de un transportista; `42501` para los demás): dice a las pantallas de flota qué frena los camiones del hombre-camión por sus propios documentos (si la empresa es de hombre-camión, el nombre de su fila de operador activa o `null`, y los códigos y nombres del catálogo vencidos o sin aprobar), porque un Coordinador no lee esa fila por RLS y una fila oculta no debe parecer inexistente; no devuelve ids ni archivos. Se recrean `assign_trip`, `set_vehicle_availability`, `release_vehicle`, `match_pairs` y `review_document` ("Same as …"). Las comprobaciones viven en funciones internas sin permiso para la API (`assert_vehicle_documents_ready`, `assert_operator_documents_ready`, `assert_vehicle_can_travel`, `owner_operator_id`, `owner_operator_ready` y `operator_license_current`), que solo se llaman **después** de autorizar al que llama y de encontrar el camión y el operador en su empresa, bajo los candados de siempre (viaje, operador, camiones, tarea de liberación). Así, el `55000` con los códigos del catálogo (`vehicle has missing documents: vehicle_permit`, `operator has expired documents: federal_driver_license: <nombre>`) solo lo ve quien ya puede ver esa fila; a otra empresa le sigue respondiendo `vehicle not found` sin leer documentos. El admin tampoco se salta el candado. `operator_missing_requirements` y `operator_expired_requirements` son `security invoker`, como las del camión: con RLS, otra empresa no aprende nada. La vigencia de la licencia sale solo del documento aprobado: `operators.license_expires_on` (tecleada) ya no cuenta. Al hombre-camión lo frenan también sus propios documentos, y archivar (o no tener) su fila de operador no se los salta: sin fila activa no puede marcar disponible ni liberar su camión (`55000 owner operator not found`) y `match_pairs` no lo recomienda. `documents.review_source` no se concede a ningún cliente; solo `review_document` lo escribe (`manual`). `document_requirements.auto_review_eligible` lo edita solo el admin (RLS del catálogo) y queda en `audit_log`. No hay carreras nuevas: un documento solo cambia por `review_document` (con candado de fila) o por vencimiento, y el candado lee el estado confirmado bajo los candados del viaje y del camión. Suite 68. El admin del candado necesita su segundo factor (`aal2`, R5), como cualquier RPC de admin.

## Límites de frecuencia

| Edge Function | Límite | Llave | Al excederlo |
| --- | --- | --- | --- |
| `recommendations` | 30 llamadas por minuto | Usuario (`auth.uid()` del JWT) | `429` con `Retry-After`. La app ordena los candidatos con distancias estimadas, sin gastar Routes |
| `dispatch-notifications` | 10 ejecuciones por minuto | Global | `429`. pg_cron vuelve a intentar al minuto siguiente |
| `import-sat-lists` (W1) | 10 ejecuciones por hora | Global | `429`. pg_cron la llama dos veces al día, una por lista |
| `check-csf` (M3) | 40 ejecuciones por hora | Global | `429`. pg_cron la llama cada 2 minutos, solo si hay una constancia en espera |
| `shared-document-url` (G6) | 30 llamadas por minuto | Usuario (`auth.uid()` del JWT) | `429` con `Retry-After`. Cada llamada firma un documento del transportista y escribe la bitácora de consultas |

Las RPC de cliente más costosas o abusables también tienen límite propio (F12), por usuario y por minuto:

| RPC | Límite | Qué cuenta | Motivo del valor |
| --- | --- | --- | --- |
| `send_message` | 60 mensajes por minuto | Cada mensaje nuevo | Una persona escribe muy por debajo de esto; frena el spam y las notificaciones que genera cada mensaje |
| `report_incident` | 20 incidencias por minuto | Cada incidencia nueva | Un viaje real tiene pocas; deja margen para que la cola del teléfono envíe de golpe las que guardó sin conexión |
| `add_trip_evidence` | 120 fotos por minuto | Cada foto registrada | Cada foto se sube antes a Storage (segundos por foto), así que vaciar la cola offline queda muy por debajo |
| `create_load` | 30 cargas por minuto | Cada borrador nuevo | Crear una carga lleva un formulario completo; 30 por minuto solo lo alcanza un script |
| `make_offer`, `counter_offer` (y `admin_create_offer`) | 60 ofertas por minuto, en conjunto | Cada oferta o contraoferta nueva | Negociar es manual; frena las ofertas en masa y sus notificaciones |
| `record_trip_locations` | 120 llamadas por minuto | Cada lote (hasta 500 puntos), no cada punto | La app manda un lote cada pocos minutos y, al recuperar señal, hasta 10 lotes por corrida: un atraso de horas se vacía sin chocar |
| `create_invitation` (G1b) | 20 enlaces por minuto | Cada invitación creada | Invitar es manual; frena a un script que acuñe enlaces en masa |
| `create_share_link` (G7) | 30 enlaces por minuto | Cada enlace nuevo | Una persona comparte unos pocos enlaces; solo frena scripts que llenen `share_links` |
| `open_trip_operator_link` (H2) | 30 aperturas por minuto | Cada enlace del viaje abierto con éxito | El operador abre su enlace unas cuantas veces; un fallo deshace su conteo con la transacción, pero el token de 256 bits no se puede adivinar |
| `create_pipeline_request` (P5) | 10 solicitudes por hora | Cada solicitud de cambio nueva | Cada solicitud pone a trabajar a los agentes (modelo y sandbox); una persona manda unas pocas al día |

Al excederlo, la RPC falla con SQLSTATE `PT429` (PostgREST responde HTTP `429`) y el mensaje `rate limit exceeded`; la pista dice en cuántos segundos se libera. Las colas del teléfono (pasos e incidencias, fotos y ubicaciones) lo tratan como reintentable: conservan lo pendiente y lo mandan en la siguiente corrida, sin perder ni reordenar nada. Se cuenta con un trigger sobre la tabla que escribe cada RPC (`enforce_rate_limit`), dentro de la misma transacción: una llamada rechazada (por el límite o por otra validación) no consume, y un reintento que la RPC contesta por su llave de idempotencia tampoco, porque no crea fila. Las escrituras sin usuario (service role, pg_cron, seed) no se limitan. Estos buckets (alcance `rpc`) no se pueden consumir con `consume_rate_limit`.

Se implementan con una ventana fija en Postgres (`rate_limit_counters`, sin acceso directo de clientes) mediante `consume_rate_limit` (con el JWT del usuario) y `consume_service_rate_limit` (solo service role: el permiso de ejecución y, además, el claim `role` del JWT). Los límites viven en `rate_limit_policy`, así que el cliente no puede elegirlos. Si el contador no responde, las funciones fallan cerradas (`502`). La ventana vigente se decide con la fila bloqueada y nunca retrocede: una llamada atrasada del minuto anterior cuenta en la ventana nueva en lugar de reiniciarla.

Supabase Auth ya limita registro, inicio de sesión y correos (`[auth.rate_limit]` en `supabase/config.toml`).

## Seguridad del acceso (R5, D46)

Tres piezas: segundo factor para los administradores, bloqueo temporal por cuenta y fin de las sesiones. Migración `20261112200000_auth_hardening.sql`; suites 66 y 67, la 18 (inventario) y la matriz; Vitest en `packages/shared/src/auth-security.test.ts`, `apps/web/src/lib/session-limits.test.ts`, `routing.test.ts` y el helper TOTP de `e2e/support/totp.test.ts`; Playwright en `e2e/tests/admin-second-factor.spec.ts`.

### Segundo factor de los administradores

- **Qué es:** la app autenticadora (TOTP de Supabase Auth). Una sesión que solo escribió la contraseña es `aal1`; al confirmar el código pasa a `aal2` (claim `aal` del JWT).
- **Postgres:** `is_admin()` ("Same as B01, except …") exige además `auth.jwt() ->> 'aal' = 'aal2'`. Así todas las políticas y RPC de admin lo piden sin tocarlas una por una: un admin en `aal1` es, para la base de datos, una cuenta sin empresa (lee su propio perfil y nada más).
- **Revisión de los usos de `is_admin()`** (172 en 44 migraciones, el 2026-11-12): en las políticas (`using`/`with check`) solo **agrega** filas al admin; en las funciones aparece como `if not public.is_admin() then raise …` (niega), como `is_admin() or <dueño>` (permite al admin además del dueño) o en los disparadores que dejan al admin cambiar datos verificados de una empresa (`companies_guard_verified_fields` y el de `registration`) y abrir conversaciones (`open_conversation`). En ningún caso un `false` abre algo: con `aal1` todo queda igual o más cerrado. Las políticas restrictivas de I3 e I6 (`freight.*`, cargas intermediadas) ocultan filas a quien **no** es admin, así que con `aal1` el admin tampoco las ve.
- **Fuera de `is_admin()`:** `notify_admins` y `freight_invoice_uploader_allowed` leen `profiles.role = 'admin'`. El primero solo elige a quién avisar. El segundo lo usa la Edge Function `issue-client-cfdi` (el CFDI de Fulmis al cliente, solo admin), que ahora llama además `is_admin()` con el JWT del usuario antes de leer el cuerpo: sin `aal2` responde `404 not_found`, lo mismo que a quien no ve el viaje. Las demás Edge Functions no dan nada especial al admin (`redeem-invitation` usa la API de administración de Auth con la service role, no el rol del usuario).
- **Web:** `resolveRoute` (y con ella `proxy.ts` y `requireAccess`) manda a un admin en `aal1` a `/segundo-factor?next=…` desde cualquier pantalla con sesión; las públicas (legales, enlaces compartidos, invitaciones, `/auth`) siguen abiertas. El nivel sale del JWT verificado (`getClaims`), no de la cookie. `/segundo-factor` está abierta en `aal1` **solo** para admins: si no tienen factor, lo inscriben ahí (QR y clave, y el primer código lo confirma), así que el primer ingreso de Mateo en producción no lo deja fuera; si ya tienen uno, escriben el código. La página no se guarda en caché (`Cache-Control: private, no-store`) y la clave solo vive en la memoria de la pantalla.
- **App:** el admin ya va a "Solo web" (`/unsupported`); con `aal1` sus llamadas de admin fallan por `is_admin()`.
- **Respaldo:** Supabase no da códigos de respaldo con esta configuración. Al inscribirse, el admin puede escanear el mismo QR en dos apps (su teléfono y su gestor de contraseñas) o guardar la clave que muestra la pantalla en un lugar seguro: las dos generan los mismos códigos. Si pierde el acceso, Mateo borra su factor desde el panel de Supabase: en Authentication → Users, el usuario y su factor, o, si el panel no lo ofrece, con `delete from auth.mfa_factors where user_id = '<id del usuario>';` en el editor SQL del proyecto. En su siguiente ingreso el admin lo vuelve a inscribir. Mateo puede hacerlo también para sí mismo, porque el panel de Supabase no depende del factor de la plataforma.

### Bloqueo temporal por cuenta

- **Dónde:** los *hooks* de Supabase Auth *Password Verification Attempt* (`public.hook_password_verification_attempt`) y *MFA Verification Attempt* (`public.hook_mfa_verification_attempt`). Son la única forma autoritativa: Auth los llama en cada intento con `{ user_id, valid }`.
- **Regla:** tras **5 fallos seguidos** de una cuenta en una ventana de **15 minutos**, se rechaza durante **15 minutos**, aunque la contraseña (o el código) sea correcta. Un acierto antes del quinto fallo reinicia la cuenta. Los intentos durante el bloqueo no lo alargan, y el bloqueo no cierra las sesiones abiertas (`should_logout_user = false`): quien bloquee una cuenta ajena a propósito solo retrasa su siguiente ingreso unos minutos. Contraseña y código tienen contadores separados. Los valores viven en `LOGIN_LOCKOUT` (`packages/shared/src/auth-security.ts`) y en la función.
- **Datos:** `auth_attempt_lockouts` (una fila por usuario y tipo, con RLS y sin políticas: ningún rol de la API la lee ni la escribe). Los *hooks* son `security definer` de `postgres` y solo los ejecuta `supabase_auth_admin` (suite 18); la lógica (`auth_attempt_decision`) no la ejecuta nadie más. Una fila se bloquea con `for update`, así que intentos simultáneos cuentan todos (suite 67). **No hay RPC anónima** para contar fallos: permitiría bloquear cuentas ajenas sin conocer la contraseña y averiguar qué correos existen.
- **Mensaje:** la web y la app reconocen el rechazo (`invalid_credentials` con el texto del *hook*, o `mfa_verification_rejected`) y dicen "Por seguridad bloqueamos el acceso a esta cuenta durante 15 minutos…". Ese mensaje revela que la cuenta existe; se acepta porque el registro ya lo dice ("Ya existe una cuenta con ese correo") y porque solo aparece tras 5 intentos.
- **Sin el *hook*** (producción mientras el plan no lo permita): quedan los límites por IP de Supabase (`[auth.rate_limit]`) y, para los admins, el segundo factor.

### Fin de las sesiones

- **Valores** (`SESSION_LIMITS`, con test): el admin, **8 horas** desde que entró o **30 minutos** sin actividad; los demás perfiles, **30 días** desde que entraron, sin límite de inactividad (un transportista en carretera no se queda fuera a mitad del viaje).
- **Cómo:** `proxy.ts` revisa cada petición: la hora de inicio sale del claim `amr` del JWT verificado (la primera autenticación de la sesión) y la última actividad del admin, de la cookie `transport-activity` (`httpOnly`, `SameSite=Lax`, `Secure` en HTTPS, ligada al `session_id`; sin ella cuenta la última autenticación). Al vencer, cierra la sesión en Supabase (`signOut({ scope: 'local' })`, que revoca su *refresh token*) y manda a `/login?sesion=inactiva|expirada`, que lo explica. `requireAccess` repite la revisión. Un admin sin `amr` legible se trata como vencido.
- **Límite:** es una regla de la web. La cookie de actividad la puede reescribir quien ya tiene la sesión, y la app no la usa. Lo autoritativo para todas las superficies es `timebox` e `inactivity_timeout` de Supabase Auth (plan Pro o superior), paso para Mateo.

### Pasos para Mateo (panel de Supabase de producción)

1. **Antes de que R5 llegue a producción:** confirmar en Authentication → Multi-Factor que "Authenticator app (TOTP)" está activo (inscribir y verificar). Supabase lo trae activo por defecto. Al desplegar, su sesión de admin pasa a pedir el código: en su siguiente visita a `/admin` la web lo lleva a `/segundo-factor` para inscribir su app.
2. **Bloqueo por cuenta** (plan Team o Enterprise): Authentication → Hooks → *Password Verification Attempt* → Postgres → `public.hook_password_verification_attempt`; y *MFA Verification Attempt* → `public.hook_mfa_verification_attempt`. Las funciones y sus permisos ya los crea la migración.
3. **Duración de la sesión** (plan Pro o superior): Authentication → Sessions → *Time-box user sessions* `720h` (30 días) e *Inactivity timeout* `168h` (7 días: corta solo cuentas abandonadas; los 30 minutos del admin los aplica la web).
4. **CAPTCHA** (opcional, necesita cuenta en hCaptcha o Turnstile): no se activó.

## Acceso sin fricción (S1, D42-E1, D48, D15-E3, D50, D51)

S1 es la base de la ola S ([plan-acceso.md](plan-acceso.md)): no abre ninguna pantalla, pero deja probado que S2 puede abrir el panel de la web a una empresa sin aprobar (o a una cuenta sin empresa) sin que la base de datos regale nada. Migraciones `20261119000000_company_review_notification_types.sql` y `20261119000100_access_base.sql`; suites 70 y 71, la 18 (inventario, sin cambios: no hay función nueva) y la matriz (`create_invitation` con teléfono); Vitest en `packages/shared` (`schemas/access.test.ts`, `account-checklist.test.ts`, `resend-cooldown.test.ts`, `registration-errors.test.ts`); Playwright en `e2e/tests/access-base.spec.ts`.

### Auditoría de D48: qué ve y qué hace una empresa sin aprobar

**Regla:** D48 abre pantallas, no permisos. La aprobación se sigue exigiendo en Postgres con `lock_company_approved` (bloquea la fila de la empresa: no se puede suspender entre la revisión y el `commit`) e `is_company_approved`. Se revisaron las 71 RPC no administrativas que llama la web (las de `/cliente`, `/transportista` y el acceso; se listan con `grep -rhoE "\.rpc\('[a-z_]+'" apps/web/src`) y las políticas de las tablas y buckets que leen sus páginas (`pg_policies`). **No se encontró ningún hueco: S1 no cambia ninguna de estas RPC ni políticas.**

Sigue bloqueado para una empresa que no está `approved` (`pending_review`, `rejected`, `expired` o `suspended`); la suite 71 tiene **una prueba por acción y por estado**:

| Lado | Acción | Dónde se exige | Respuesta |
| --- | --- | --- | --- |
| Cliente | Publicar una carga (cerrado para todos, N-D4) | `publish_load` | `42501 company is not approved`; aprobada, `55000 direct_publishing_closed` |
| Cliente | Cambiar una carga publicada | `update_load` | igual |
| Cliente | Enviar una carga a Logística (intermediada) y aceptar su precio | `request_brokered_load`, `approve_brokered_quote` | igual |
| Cliente | Aceptar o contraofertar | `accept_offer`, `counter_offer` (`lock_offer_for_response`; `apply_offer_acceptance` exige las **dos** empresas aprobadas) | igual |
| Transportista | Ver cargas publicadas | política `loads_select` | cero filas |
| Transportista | Ofertar, aceptar o contraofertar | `make_offer`, `accept_offer`, `counter_offer` | `42501 company is not approved` |
| Transportista | Asignar un viaje | `assign_trip` | igual |
| Transportista | Recomendaciones | `match_candidates`; `match_pairs` (de ahí salen los avisos `load_match` y las cargas de regreso de `check_backhaul`) solo toma unidades de empresas aprobadas | `42501`; ningún aviso |
| Transportista | Compartir una carga con el equipo | `create_share_link('load_internal')`; un enlace de antes abre con `canOffer = false` | `42501 load not found` |
| Ambos | Cambiar el estado de su empresa | `companies.status` no está en los permisos de columna | `42501` |

Lo que **sí** puede hacer, a propósito (D48: lo que no compromete a nadie): el cliente crea y edita cargas en borrador (`create_load`, `update_load` sobre `draft`); el Gerente, el hombre-camión y sus coordinadores arman la flota (unidades de negocio, camiones, operadores, invitaciones, documentos y la disponibilidad de un camión, que no se recomienda a nadie mientras la empresa no esté aprobada). Todo lo demás que leen esas páginas es de su propia empresa por RLS; lo que depende de un viaje (seguimiento, documentos del viaje, chat, flete, pago rápido) no existe para una empresa que nunca contrató.

**Empresa que deja de estar aprobada con algo en curso** (suspendida, vencida): sus cargas publicadas siguen visibles para los transportistas aprobados y pueden recibir ofertas, pero nadie puede aceptarlas ni contraofertarlas hasta que vuelva a estar aprobada; un viaje ya contratado sigue su curso (el operador registra estados), pero no se puede asignar. Es el comportamiento de antes de S1; no depende de D48.

**Cuenta sin empresa** (cliente, Gerente o Coordinador que confirmó su correo y aún no captura datos fiscales o no acepta su invitación): lee su propio perfil y los catálogos que lee cualquier cuenta (requisitos de documentos y de viaje, licencias, ajustes públicos, planes y carreteras), y nada de ninguna empresa. La suite 71 recorre **todas** las tablas y vistas de `public` con esa cuenta y prueba que no crea ni publica cargas, no oferta, no asigna, no invita, no sube documentos, no registra camiones u operadores en otra empresa y no cambia ninguna empresa. Lo único que puede escribir es su propia empresa, con `register_company`.

### Lo que S1 sí cambia

- **Avisos de la revisión (D51).** `review_company` ("Same as G2, except …") deja `company_approved` o `company_rejected` (con el motivo) al cliente, los Gerentes y los Coordinadores de la empresa. Nunca al operador, a otra empresa ni al admin que decidió; una suspensión no avisa. El motivo es texto libre del admin: se guarda en `data.reason`, solo lo lee su destinatario (RLS de `notifications`) y el correo lo escapa. No viaja en el push: el texto del push sale de `pushNotificationContent`, que para un rechazo es genérico ("abre la app para ver el motivo"), y `pushData` solo manda ids. El motivo se lee en la bandeja y en el correo.
- **RFC repetido (D50-5).** `register_company` responde `23505` con el detalle `rfc_taken` en lugar de la violación cruda del índice. Solo una cuenta con sesión y **sin** empresa llega a esa comprobación (una con empresa recibe antes `user already belongs to a company`), así que la respuesta no permite sondear RFC sin sesión ni más de lo que ya permitía el índice único. La web y la app lo traducen al campo "RFC".
- **Teléfono del operador invitado (D50-2).** `invitations.invitee_phone` (E.164, solo en enlaces `operator`; restricción `invitations_invitee_phone_format`). Lo escribe `create_invitation` (misma autorización de antes: Gerente o Coordinador de esa unidad de negocio) y lo devuelve `invitation_preview` a quien trae el token, igual que el nombre. La columna **no** tiene permiso de lectura para ningún rol de la API (los clientes leen `invitations` por columnas): ni el equipo que lo capturó lo lee de la tabla. `invitation_preview` sigue siendo una de las tres únicas funciones que ejecuta `anon` y sigue respondiendo lo mismo a un token desconocido, usado, revocado o vencido. El teléfono lo ve quien tenga el enlace: es el mismo riesgo que el nombre del invitado, y el enlace es de un solo uso y vence. Las dos funciones se recrean con otra firma (`drop` + `create`), con sus mismos permisos.
- **Sin RPC anónimas nuevas.** Nada permite saber sin sesión si un correo, un teléfono o un RFC existe. La lista cerrada de la suite 18 no cambió.
- **Confirmación con código (D15-E3).** Las plantillas muestran `{{ .Token }}` (6 dígitos, una hora) además del enlace, que ahora es siempre el de la web (`/auth/confirm` con `token_hash`). Un código de 6 dígitos tiene un millón de valores: lo cubren los límites de Supabase Auth por IP (`token_verifications`: 30 cada 5 minutos), la vigencia de una hora y que un correo nuevo invalida el anterior. Supabase responde lo mismo a un código equivocado y a uno vencido (`otp_expired`), y lo mismo a un reenvío para un correo que existe y para uno que no.
- **`/auth/confirm` y `/correo-confirmado`.** Cuando el `redirect_to` del enlace es exactamente `transport://auth/callback` (una cuenta creada en la app), la ruta termina en `/correo-confirmado`, que ofrece abrir la app. Ese valor se **compara**, nunca se sigue: la redirección sale de una constante y de `safeNextPath`, así que no hay redirección abierta. Abrir el enlace deja una sesión web en ese navegador, igual que el enlace de un registro web; el enlace sirve una sola vez.
- **INE del hombre-camión (D50-4): no se construyó.** Un archivo pertenece a un solo documento (`documents_storage_path_key`) y su ruta nombra a su dueño (`{empresa}/{owner_type}/{owner_id}/…`, que revisan `submit_document` y las políticas de Storage de la carpeta del operador). Usar el archivo de la empresa como identificación del operador exigiría quitar las dos invariantes o una copia privilegiada en Storage. Se queda la nota "Puede ser la misma INE…" y él la sube dos veces.

### Paso para Mateo (panel de Supabase de producción)

Plantillas de confirmación y recuperación con el código, `otp_length = 6` y el límite de correos del SMTP: el texto exacto está en [release.md §3.6](release.md#36-plantillas-de-correo-con-código-s1-d15-e3). Hasta entonces producción manda solo el enlace y todo sigue funcionando.

## Ajustes de perfiles, flota y ruta (T1, D24-E2, D19-E1, D19-E2, D53, D31-E1)

T1 es la base de la ola T ([plan-ajustes.md](plan-ajustes.md)): backend y lógica compartida, sin pantallas. Migraciones `20261206000000_no_subscription.sql`, `…000100_own_business_units.sql`, `…000200_collection_manager_only.sql` y `…000300_trip_routes.sql`; suites pgTAP nuevas 75 (ruta asignada), 76 (unidades propias), 77 (Cobranza) y 78 (unidades propias con dos sesiones a la vez), más la 18, la 44, la 53, la 56, la 59, la 60 y la matriz actualizadas.

### Cobranza solo del Gerente (D53)

Hasta T1 el Coordinador de la unidad de negocio del viaje tenía en Cobranza lo mismo que el Gerente. Se cerró **cada** camino en Postgres, no solo el menú; la suite 77 tiene una prueba por camino, con el caso más fuerte (el Coordinador que negoció el viaje y coordina su unidad):

| # | Camino | Qué cambió | Respuesta al Coordinador |
| --- | --- | --- | --- |
| 1 | `freight_invoices` (CFDI del transportista a Fulmis) | política `freight_invoices_select_carrier`: solo `auth_fleet_company_id()` | cero filas |
| 2 | Archivos del bucket `invoices` | su política lee la tabla anterior con RLS | cero objetos |
| 3 | Subir el CFDI (`validate-carrier-cfdi`) | `freight_invoice_uploader_allowed`: solo el Gerente | `42501 trip not available` |
| 4 | `carrier_freight_ledger()` | solo el Gerente | cero filas |
| 5 | Tablas `freight_ledgers`, `freight_payments` y ajustes `freight.*` | sin cambio: ya eran solo del admin | cero filas |
| 6 | `request_quick_pay()` | solo el Gerente | `42501 trip not available` |
| 7 | `carrier_quick_pay_fee_bps()` | solo el Gerente (y el admin) | `42501` |
| 8 | Avisos de cobro (`freight_payment_received`, `freight_on_hold`, `quick_pay_approved`, `quick_pay_rejected`) | `notify_carrier_staff` los manda solo a los Gerentes; los demás avisos salen igual | no los recibe |
| 9 | Avisos de cobro que ya tenía | política **restrictiva** `notifications_collection_not_for_coordinators` (también aplica a Realtime); las filas no se borran | cero filas |

El Coordinador conserva lo de D19: los viajes, las negociaciones, los documentos del viaje y la flota de sus unidades. `canSeeCollections` (`packages/shared`) es el espejo para que T2 y T3 quiten la sección de su menú.

### Unidad interna (D19-E1)

`business_units.is_default` marca la unidad **interna** de una empresa que no ha registrado ninguna. No cambia ninguna política: `auth_business_unit_ids` y `can_operate_unit` siguen igual, así que el Coordinador solo opera las unidades que el Gerente le asignó.

- **No le abre nada a un Coordinador.** Una unidad interna nunca tiene coordinadores: asignarle uno (por RPC, por invitación o por escritura directa) la convierte en una unidad normal, visible en "Mi empresa" con su coordinador (trigger `business_unit_coordinators_register_unit`). Un Coordinador sin unidades no ve nada de la interna, ni antes ni después de que el Gerente registre la primera (suite 76).
- **La primera unidad propia absorbe la interna** renombrando la misma fila (`create_business_unit`, `register_company`): no se mueve ningún camión, operador, negociación ni viaje y ningún id cambia.
- **Migración de datos.** Solo cambia `is_default` de los "Principal" que nadie renombró, que son la única unidad que ha tenido su empresa y que no tienen coordinadores (`business_units_mark_internal`, la misma sentencia que corre la suite 76). Un "Principal" con coordinadores se queda como unidad normal: nadie gana ni pierde acceso.
- `register_company` acepta `businessUnits` (lista validada, máximo 10, sin vacíos ni repetidos; rechazada para una empresa cliente). Sigue exigiendo sesión y una cuenta sin empresa.

### Ruta asignada (D31-E1)

- **`trip_routes`** (una fila por viaje asignado; hasta X8, solo con corredor): RLS activada; la leen el Gerente, el Coordinador de la unidad del viaje, **su** operador y el admin. No la leen el Coordinador de otra unidad, otro operador (ni de la misma unidad), el cliente del viaje, otra empresa ni `anon`. Ningún cliente la escribe: no hay permisos de `insert`, `update` ni `delete`.
- **`acknowledge_trip_route`** (`security definer`, `search_path` fijo, revocada de `public` y `anon`): la única RPC nueva para clientes. Solo el operador asignado al viaje, por `lock_trip_as_operator` (la misma respuesta `42501 trip not found` para todos los demás, exista o no el viaje); solo antes de salir; idempotente.
- **Quién elige la ruta.** La plataforma, no el cliente: `assign_trip` la calcula con `trip_route_plan` (interna, nadie la ejecuta por la API) y guarda una copia de los tramos. La regla es la de `suggestRoute` de `packages/shared`.
- **`record_trip_event('departed')`** exige la confirmación **solo** si el viaje tiene una ruta obligatoria (`trip_route_mandatory`, D31-E4). Un viaje sin corredor que todavía no tiene su trazo por carretera, uno asignado antes de T1 (no se rellenó nada) y uno ya en curso no se bloquean (suites 75 y 97).

### Suscripción (D24-E2)

`assert_billing_allows` ya no rechaza nunca y `company_billing_state` responde lo mismo para todas las empresas. No se borró nada: tablas, planes, RPC de servicio y las tres Edge Functions de Stripe siguen ahí, sin uso. `company_billing_state` conserva su control de quién llama.

### Vista previa de la invitación (T4)

`invitation_preview` devolvía el nombre de las unidades de la invitación, y para un operador invitado a la unidad interna ese nombre era el interno ("Principal"), que ninguna pantalla debe mostrar (D19-E1). Desde T4 (`20261206000400_invitation_preview_internal_unit.sql`) lista solo las unidades que la empresa registró; para la interna, la lista va vacía y la web y la app omiten el renglón. La función devuelve **menos** que antes, nunca más: misma firma, mismo tipo de fila, mismos permisos (`anon` a propósito: el enlace es la credencial, G1b) y el mismo `22023` para un enlace desconocido, usado, revocado, vencido o con todas sus unidades archivadas. Suite 79.

### Lo que T2 y T3 quitaron de las pantallas

Nada de esto era un permiso, así que no cambia ninguna política:

- **Selector de unidad de negocio (D19-E2).** La web ya no lee la cookie `transport_business_unit`; cada pantalla lista todo lo que quien entra opera, que es lo que RLS le entrega (el Gerente, toda la empresa; el Coordinador, sus unidades). El filtro de Flota (`?unidad=<id>`) solo **reduce** esa lista: un id ajeno, mal formado o el de la unidad interna se ignora (lo prueba `profiles.spec.ts` con la Coordinadora y una unidad que no es suya).
- **Suscripción (D24-E2).** Las páginas `/transportista/suscripcion` y `/admin/suscripciones` redirigen al inicio; ninguna pantalla llama a las Edge Functions de Stripe. T4 borró del paquete compartido el copy y los helpers de la suscripción (`billing.ts`, `copy/billing.ts`), que ya nadie usaba.
- **Cobranza del Coordinador (D53).** Esto sí era un permiso y lo cerró T1 en Postgres (arriba); T2 y T3 quitaron la entrada del menú y del inicio, y `/transportista/cobranza` lo manda al inicio.
- **Mapas (D31-E1).** Las llaves de Google Maps de la web y de la app viajan dentro del cliente, como cualquier llave de Maps: lo que las protege es su restricción de sitio, paquete o bundle id y su restricción de API ([release.md §3.7](release.md)). La llave de servidor (`GOOGLE_ROUTES_API_KEY`) solo existe como secreto de las Edge Functions. Para trazar la ruta, la web le manda a Google (Directions) las coordenadas de la recolección y de la entrega de la carga y los extremos de los tramos del catálogo: los mismos puntos que ese mapa ya dibuja para quien puede ver la carga. Nunca manda la posición del camión, el folio ni datos de la empresa.

### Pasos para Mateo

- **Llaves de Google Maps** por plataforma, con sus APIs y restricciones: [release.md §3.7](release.md).
- **App publicada.** Las builds anteriores a T3 no saben confirmar la ruta: en un viaje **nuevo** con corredor en el catálogo (hoy, Monterrey ↔ Guadalajara) su operador no podrá registrar la salida hasta instalar la build de T3. Conviene publicar esa build junto con la ola.
- Edge Functions de Stripe en producción: dejarlas sin secretos (recomendado) o desmontarlas con un PR; los pasos están en [release.md §3.8](release.md).

## Identidad (W1, D15-E4, D58, D16-E4, D57)

Migración `20261210000000_identity_base.sql`, suite 82 y la matriz. No se relajó ninguna política ni RPC: `accept_coordinator_invitation`, `register_company` y `create_company` piden **más** que antes.

### Teléfono confirmado por SMS (D15-E4)

- **Quién dice que un teléfono está confirmado: Supabase Auth.** `profiles.phone_verified_at` es una copia que calculan dos triggers con `confirmed_phone_at` (interna): la fecha de `auth.users.phone_confirmed_at` mientras el teléfono confirmado sea el del perfil. Lo que alguien escriba en la columna se reemplaza, y ningún cliente tiene permiso de escribirla.
- **Cambiar el teléfono** borra la confirmación. Volver al que Auth todavía tiene confirmado la recupera: Auth no manda otro código para un número que ya tiene, así que de otro modo la cuenta quedaría atrapada.
- **El trigger sobre `auth.users` nunca hace fallar a Auth.** Lee la fila como JSON, sin depender de sus columnas, y un error termina en un aviso: el ingreso, el alta y la invitación de operadores siguen. `account_phone_status` vuelve a preguntarle a Auth, así que un aviso perdido no deja a nadie fuera.
- **`account_phone_status()`** responde solo sobre quien llama. No hay forma de preguntar por el teléfono de otra cuenta; que un número ya esté confirmado por otra solo se sabe al pedir el código con sesión (`phone_exists` de Auth).
- **Con `auth.phone_verification` apagado no cambia nada.** Prendido, unirse a una empresa como Coordinador exige el teléfono confirmado, porque Auth puede dar por confirmado cualquier correo. Era la única autorización apoyada en `email_confirmed_at`: la invitación de operador por correo (B04) se retiró en G2.
- **El administrador no se detiene** en la confirmación (`phoneVerificationStep`): ya pasa el segundo factor (D46) y es el único que puede apagar el ajuste si el proveedor de SMS falla.

Riesgos que quedan al apagar "Confirm email", para decidir con ellos a la vista:

| Riesgo | Qué lo limita |
| --- | --- |
| Alguien se registra con el correo de otra persona. Quien controla ese correo puede pedir "¿Olvidaste tu contraseña?" y entrar a esa cuenta | El admin revisa la empresa antes de aprobarla (D10-E1); los avisos salen a ese correo |
| Con el proveedor de teléfono prendido, Auth acepta entrar o registrarse con un SMS por su API, aunque ninguna pantalla lo ofrezca: quien controla la línea (SIM duplicada) entra a la cuenta | Una cuenta nueva por esa vía pasa por `handle_new_user` (mismo rol, teléfono obligatorio); el admin pide además `aal2` |
| Abuso de SMS a números caros del extranjero | Permitir solo México en Twilio (Geo Permissions) o en `send-sms` (`+52` por defecto) y el límite `sms_sent` de Auth |

### Edge Functions nuevas

- **`send-sms`** (opcional, "Send SMS Hook"): solo acepta peticiones firmadas por Auth (Standard Webhooks, HMAC-SHA256, 5 minutos de tolerancia). Sin el secreto del hook o sin proveedor responde 503 y no manda nada. Ni el teléfono ni el código llegan a los logs.
- **`import-sat-lists`**: la llama pg_cron con el secreto del despachador; 10 ejecuciones por hora. El SAT publica los archivos solo por `http`, así que alguien en la red podría alterarlos: por eso la lista **solo informa** al admin y no bloquea a nadie. Guarda RFC, situación y fecha, nunca nombres. Límite de 30 MB, sin redirecciones, y la dirección solo cambia con una variable del servidor.

### RFC, listas del SAT, INE y dirección

- **RFC (D58-E1, W7):** se acepta en cualquier formato. `register_company` y `create_company` solo lo normalizan y lo limitan a 30 caracteres, y `companies_rfc_normalized` lo mantiene así en la tabla. Sigue siendo único. El admin revisa a mano los que no tienen el formato del SAT.
- **Persona física o moral (X4):** la elige quien registra y solo la cambia `admin_set_company_taxpayer_type`, de un admin con `aal2` (`42501` para cualquier otro). Bloquea la fila de la empresa, como `submit_document`; si el tipo no cambia, no escribe nada. Una persona moral necesita representante legal: se usa el de la empresa y, si no tiene, el que escriba el admin (nunca reemplaza el de la empresa). Cada cambio queda en `audit_log` por `companies_audit_admin`. Suites 93, 18 y la matriz.
- **`sat_list_imports` y `sat_listed_taxpayers`:** RLS activada, sin políticas ni permisos para nadie; se escriben con tres RPC del service role y se leen con `admin_company_sat_listings`, solo admin con `aal2`. Las filas de una carga a medias no se ven.
- **`attach_ine_qr`:** quien subió el documento (mientras todavía pueda subirlo) o el Gerente de su empresa, solo en identificaciones oficiales en revisión, con el mismo error para un documento ajeno y uno que no existe. La dirección se revisa tres veces: la app con `new URL`, la RPC y un `check` de la tabla con `is_ine_url`, que acepta una sola forma anclada (`https://`, `ine.mx` o un subdominio, sin usuario ni puerto). El admin la abre en la página del INE; no aprueba nada.
- **`attach_csf_qr` (X1):** las mismas reglas que `attach_ine_qr`, solo en la Constancia de Situación Fiscal en revisión. La dirección se revisa con `normalizeCsfQrUrl` (`new URL`), la RPC y un `check` con `is_sat_url`: `https://`, `sat.gob.mx` o un subdominio (el validador del SAT está en `siat.sat.gob.mx`), sin usuario ni puerto. Las señales de autenticidad del panel se calculan en el navegador del admin con lo que copia del documento y no se guardan.
- **`companies.address`:** la leen los miembros de la empresa y el admin; la cambian el cliente y el Gerente, también si la empresa ya está aprobada. Los datos fiscales siguen congelados.

### En la web y la app (W3, W4)

- **La pantalla del teléfono no es una frontera de seguridad.** La web y la app (`lib/routing.ts` en las dos) piden el código antes del panel, pero quien llame a la API con su sesión no pasa por ellas. Lo que se exige en Postgres es lo que autoriza: `accept_coordinator_invitation`. Si la web no puede leer `account_phone_status`, deja pasar; la app muestra la pantalla de reintento.
- **El QR de la INE se lee en el dispositivo:** en el navegador, desde una foto que no se sube, y en la app, con la cámara, sin guardar imagen. Al servidor solo llega la dirección, que `attach_ine_qr` valida otra vez.
- **Ubicación de la foto de la carga (D59):** la pide la app antes de abrir la cámara. `add_trip_evidence` no cambió: sigue aceptando una foto sin ubicación, así que una versión anterior de la app puede mandarla sin ella.
- **Rol de Logística:** los botones de `/admin/usuarios` llaman a `admin_set_logistics`; la RPC repite todas las comprobaciones.
- **Persona física o moral:** "Cambiar" en `/admin/empresas/[id]` llama a `admin_set_company_taxpayer_type`; la RPC repite todas las comprobaciones.

### Pasos para Mateo

Proveedor de SMS y ajuste: [release.md §3.9](release.md#39-sms-para-confirmar-el-teléfono-w1-d15-e4). La lista de la ola completa, en orden: [release.md §3.12](release.md#312-ola-w-los-pasos-de-mateo-en-orden).

## Logística (W2, D39-E1)

Migraciones `20261211000000` a `20261211000200`, suite 83, la 18 y la matriz (la cuenta de Logística de la seed se prueba contra todas las tablas y todas las RPC). Logística es personal de la plataforma que solo ve y opera lo **intermediado**.

- **El rol.** Nadie se registra con él (`handle_new_user` lo rechaza) ni se lo da: solo `admin_set_logistics`, de un admin con `aal2`, que queda en `audit_log` como cambio de `profiles`. Solo para una cuenta sin empresa ni fila de operador; un `check` impide que después tenga una. `role_before_logistics` guarda el rol anterior, que vuelve al quitarlo; con él se borran los avisos de intermediadas de esa cuenta, porque puede registrar una empresa después.
- **Cuenta aparte para JP.** La cuenta con la que JP opera su empresa transportista no puede ser también Logística: así nadie acepta en nombre de Transport una oferta de su propia empresa con la misma sesión. El sistema no sabe que las dos cuentas son de la misma persona: como Logística, JP ve las ofertas de otros transportistas que compiten con su empresa.
- **`is_logistics()`** exige `aal2`, como `is_admin()`, y no incluye al admin. Con solo la contraseña, Logística lee su propio perfil y nada más.

**Los usos de `is_admin()`, uno por uno.** Acepta además a Logística, y solo sobre cargas intermediadas:

| Dónde | Qué le permite |
| --- | --- |
| `admin_brokered_loads`, `admin_quote_brokered_load` | Leer los dos precios y cotizar. Las dos ya filtraban por `brokered` |
| `lock_offer_for_response` (la usan `accept_offer`, `reject_offer`, `counter_offer` y `withdraw_offer`) | Responder como Transport. En una carga directa responde `offer not found` |
| `open_conversation` (trigger) | Que al aceptar una oferta el viaje abra sus chats. No le da lectura de ninguno |
| `load_negotiation_carriers`, `load_offer_vehicles` | Quién oferta y con qué camión |
| `load_is_brokered` | La respuesta que usan las políticas |
| Políticas propias de `select` en `load_client_prices`, `loads`, `negotiations`, `offers` y `trips` | Solo las filas de cargas intermediadas |
| `audit_admin_action` (trigger) | Nada: audita lo que Logística cambia |

Todo lo demás sigue solo para el admin: documentos y su bucket, empresas, usuarios, ajustes, bitácora, libro del flete y sus facturas, camiones, operadores, cargas directas, `cancel_load`, `cancel_trip`, `admin_create_offer`, `admin_accept_offer`.

**Lo que se cerró de paso.** Las políticas de `trip_events`, `trip_evidence`, `incidents` y el bucket `evidence` se abren a quien lee la fila del viaje, así que la política nueva de `trips` habría abierto también los eventos con su posición, las fotos y las incidencias. Las cuatro excluyen a Logística: sigue el estado del viaje, no su detalle.

**Avisos.** Los de intermediadas llevan el precio del cliente y las ofertas, y `notifications_select_own` solo mira de quién son. Una política restrictiva pide `aal2` al personal de la plataforma (Logística y admin, que tenía el mismo hueco) para leer los suyos, también por Realtime.

**Publicación directa (cerrada en definitiva, N-D4).** `publish_load` siempre responde `55000`, detalle estable `direct_publishing_closed` (migración `20270102000000_send_to_logistics.sql`, suite 130). El ajuste `loads.direct_publishing` está retirado: ninguna función lo lee y `admin_set_platform_setting` lo rechaza (`22023 unknown setting`). Era la única vía de un borrador sin intermediar hacia los transportistas: la única función que publica un borrador es `approve_brokered_quote`, el cliente no escribe `loads`, y `make_offer` y `admin_create_offer` solo aceptan cargas ya publicadas. Por eso una carga nueva no puede tener negociación entre cliente y transportista. Las cargas directas anteriores no se tocan: sus ofertas, su negociación y su viaje se leen igual y siguen su curso. `client_loads()` devuelve además el estado del viaje de cada carga propia, que el cliente ya podía leer en `trips`. `request_brokered_draft` manda a la plataforma un borrador propio con las validaciones de `request_brokered_load`; un borrador no tiene ofertas ni lo ha leído ningún transportista, y el cambio a intermediada no se deshace. El margen sigue igual que en I6: ni el cliente ni el transportista lo reciben.

## Equipo y permisos de Logística (L1, L-D1 y L-D7)

Migraciones `20261227000000` a `20261227000200`, suite 99, la 18 y la matriz (con un empleado y un enlace de empleado de prueba). **Propuesta pendiente de confirmar con JP (19-dic)**; es aditiva y se revierte quitando los `or has_logistics_permission(...)` que agreguen los bloques siguientes.

- **Dos identidades.** El principal (JP) sigue siendo `logistics` con `is_logistics()`, sin cambios. El empleado es `logistics_employee`: `is_logistics()` es falso para él, así que **ninguna política ni RPC de Logística de hoy lo deja pasar** (la suite 99 llama cada una con un empleado que tiene las 16 claves y no recibe nada). El rol se puede pedir al registrarse (`handle_new_user`), igual que el de Coordinador, pero no concede nada: sin una fila en `logistics_staff` la cuenta no tiene ningún permiso. `admin_set_logistics` no lo toma (`55000`), nadie escribe su propio rol y un `check` impide que tenga empresa.
- **`has_logistics_permission(perm)`** (`security definer`, `search_path` fijo): verdadera solo para un empleado **activo**, con `aal2` en el JWT, que tiene la clave. Falsa para el principal (que pasa por `is_logistics()`), para cualquier otro rol, para una clave desconocida y para un empleado desactivado, aunque su token siga vigente: lee `active` en vivo. `anon` no puede llamarla.
- **Tablas** `logistics_permission_keys` (lista cerrada de 16 claves, con `margin.view` apagada por defecto), `logistics_staff` y `logistics_permissions`: RLS, sin escritura directa para ningún cliente. El principal (y el admin, solo lectura) las lee; el empleado, solo su fila y sus permisos, con `aal2`. Cada escritura es una RPC y queda en `audit_log`.
- **Solo el principal administra:** `create_`/`revoke_logistics_employee_invitation`, `set_logistics_employee_permissions` (el conjunto completo, claves de la lista), `set_logistics_employee_limits`, `deactivate_`/`reactivate_logistics_employee` y `logistics_team`. Cada una exige `is_logistics()` (con `aal2`): un empleado con todas las claves, el admin, un cliente, un Gerente, un operador y `anon` reciben `42501`. Lo que no se delega (equipo, invitar empleados, Finanzas, pagos, margen bajo el mínimo) no tiene clave.
- **Invitación (D43).** Misma tabla `invitations`: token de 32 bytes, solo se guarda su SHA-256, un solo uso, vence (1 a 720 h). Para este tipo `company_id` es nulo (el `check` `invitations_shape` lo exige para este tipo y lo prohíbe en los demás). `accept_logistics_employee_invitation` pide la cuenta con rol de empleado, correo confirmado y que quien invitó siga siendo principal; un enlace usado, vencido, revocado o desconocido da el mismo error `22023`. Una cuenta por empleado. **`revoke_invitation` genérica** ya no toca este tipo (un enlace sin empresa ni unidades coincidía con cualquier cuenta sin empresa): se revoca solo con `revoke_logistics_employee_invitation`. **Se cerró de paso:** `invitations_select` dejaba leer estas filas a cualquier cuenta (`'{}' <@ unidades`); ahora las excluye y solo el principal (y el admin) las lee, nunca `token_hash`.
- **Desactivar** (una transacción): borra los permisos, marca `active = false`, borra `auth.sessions` y `auth.refresh_tokens` (el efecto de `revoke_user_sessions_service`, que solo contesta al JWT del service role y por eso una RPC del principal no puede llamarla) y escribe `audit_log`. El efecto en la base es inmediato aunque el token de acceso siga vigente. Reactivar devuelve al empleado sin permisos. Con Cognito (hoy solo staging; producción sigue en Supabase Auth) la RPC no puede llamar `GlobalSignOut`: el refresh token sigue vivo, pero un refresh nunca da `aal2` y `has_logistics_permission` lo exige, así que esa sesión no abre nada hasta un inicio de sesión nuevo con el código. La UI de Equipo (bloque posterior) llamará `signOutEverywhere` al desactivar.
- **`logistics_recipients(perm)`**: el principal y los empleados activos con la clave, para los avisos de los demás bloques. No se otorga a ningún rol de la API.
- **Pasos para Mateo:** ninguno en el panel. El segundo factor del empleado usa el mismo flujo de `/segundo-factor` que Logística y admin.

## Responsable por carga e historial de actividades (L3, L-D1 y L-D4)

Migración `20261227000300_logistics_owner_audit.sql`, suite 100, la 18 y la matriz. **Propuesta pendiente de confirmar con JP (19-dic)**; se revierte borrando `load_responsibles` y las tres RPC.

- **`load_responsibles` en vez de `loads.responsible_id`.** `loads` tiene `grant select` a toda la tabla y la leen el cliente y el transportista de la carga: una columna nueva les mostraría quién del equipo de Logística la lleva. La asignación vive en su propia tabla (una fila por carga, RLS): la leen el principal, el admin y los empleados con `loads.view` o `loads.assign`; nadie la escribe directo.
- **`assign_load_responsible(load, persona)`** (`security definer`): el principal o un empleado con `loads.assign`, con `aal2`. Solo cargas intermediadas (otra carga o una inexistente dan `P0002`), la persona tiene que ser el principal o un empleado activo (`22023`), `null` la quita, repetirla no cambia nada y cada cambio queda en `audit_log` con quién la hizo. El admin, el cliente, el transportista, un empleado sin la clave o desactivado y `anon` reciben `42501`.
- **`logistics_assignees()`**: los nombres a los que se puede asignar (y si siguen activos, para nombrar asignaciones pasadas). Solo Logística.
- **`logistics_employee_activity(empleado, tipo, límite, antes)`**: el historial de un empleado, leído de `audit_log` filtrado por actor, solo para el principal con `aal2` (un empleado con todas las claves, el admin y `anon` reciben `42501`). `audit_log` sigue cerrada: la RPC devuelve campos permitidos (estado, motivos, montos, ids) y nunca una fila completa; el límite se acota a 100 y la paginación es por (fecha, id). Se agregó el índice `audit_log_actor_idx`.
- **La bitácora ahora registra a los empleados.** `audit_admin_action` solo escribía para el admin y el principal; ahora también para un empleado activo, que es lo que llena su historial. No cambia quién puede escribir en las tablas.

## Finanzas de Logística (L10, L-D2, M1b)

Migración `20261228000000_logistics_finance.sql`, suite 101, la 18 y la matriz (las tres tablas con su regla de propiedad y una fila de prueba cada una; las 16 RPC nuevas contra los cuatro externos y contra un empleado con todas las claves). **Propuesta pendiente de confirmar con JP (19-dic)**; se revierte borrando las funciones y tablas nuevas y devolviendo a `admin_approve_quick_pay` y `admin_reject_quick_pay` sus cuerpos de I4 e I5.

- **Solo el principal y el admin.** `logistics_finance_allowed()` es `is_logistics() or is_admin()` (el principal con `aal2`). Un empleado, con todas las claves, **no entra**: Finanzas no se delega y `has_logistics_permission` no se consulta. Tampoco un empleado desactivado, un cliente, un transportista, un operador, el principal sin `aal2` ni `anon` (sin privilegio sobre tablas ni funciones). La suite 100 prueba cada una de esas filas en las tablas y en cada RPC.
- **Tablas** `finance_expenses`, `finance_fixed_costs` y `finance_budgets`: RLS con una sola política de lectura (principal y admin), sin escritura directa para ningún cliente. Toda escritura es una RPC (`logistics_add_expense`, `logistics_update_expense`, `logistics_delete_expense`, `logistics_add_fixed_cost`, `logistics_update_fixed_cost`, `logistics_set_budget`, `logistics_delete_budget`) que valida (monto de 1 a 10^11 centavos, tipo de lista cerrada, descripción, sin fechas futuras, viaje que exista) y queda en `audit_log` con el id de quien la hizo (trigger `audit_admin_action`).
- **Devengado y flujo, por separado.** `logistics_finance_accrual` reconoce el ingreso en el mes de la entrega (viajes no cancelados) y los costos en su mes o, si son de un viaje entregado, en el de esa entrega; la cuota de pronto pago aprobada no es costo del transportista. `logistics_finance_cashflow` sigue el dinero por la fecha en que se movió (`freight_payments.paid_on` y `finance_expenses.paid_on`); un costo fijo no mueve efectivo por sí solo (no tiene fecha de pago): se paga registrando un gasto de tipo `fixed_payment`, que entra al flujo en su `paid_on` y nunca al devengado ni a los presupuestos. El margen del mes suma el de sus viajes: los gastos de un viaje sin entregar o cancelado cuentan como gastos de operación hasta que se entregue. Cada una devuelve filas en cero para los meses sin datos. Rango de 1 a 60 meses. Más `logistics_finance_open_items` (cuentas por cobrar y por pagar con vencimiento y antigüedad), `logistics_finance_trip_margins` y `logistics_finance_budget_vs_actual`. Son `security definer` con `search_path` fijo, validan al que llama en la primera línea y devuelven agregados y las columnas que el principal necesita, no abren `freight_ledgers` ni `freight_payments` (el principal sigue sin leerlas; `admin_freight_ledger` no cambia).
- **Autorizar pagos (L-D2): solo el principal.** `logistics_approve_quick_pay` y `logistics_reject_quick_pay` exigen `is_logistics()`; el admin y los empleados reciben `42501`. La regla (CFDI validado, tope de exposición, bloqueo del libro) vive una vez, en `freight_approve_quick_pay` y `freight_reject_quick_pay` (sin ningún privilegio de API); `admin_approve_quick_pay` y `admin_reject_quick_pay` las llaman con su comprobación de admin de siempre, con los mismos errores. `logistics_payment_inbox` y `logistics_quick_pay_exposure` son del principal; el admin las lee con `admin_freight_ledger` y `admin_quick_pay_exposure`. La decisión queda en `audit_log` (el trigger del libro) y en `quick_pay_approved_by`.
- **La pantalla (L11).** `/logistica/finanzas` solo la abre el principal (un empleado recibe 404 aunque tenga todas las claves) y todo lo que muestra o escribe es una función o tabla de L10: la UI no calcula ni autoriza. El Excel sale de `/logistica/finanzas/exportar`, con la misma comprobación, `Cache-Control: private, no-store` y las mismas funciones que la pantalla; un cliente o un empleado no lo descargan. Dependencia nueva: `fflate` (zip, sin dependencias propias) para armar el `.xlsx`.
- **Pagos por autorizar (M1).** La vista `/logistica/finanzas?vista=pagos` lee `logistics_payment_inbox` y `logistics_quick_pay_exposure` y decide con `logistics_approve_quick_pay` y `logistics_reject_quick_pay`, siempre con el cliente del propio usuario (nunca con la clave de servicio) y sin relajar ninguna RLS ni RPC: la página responde 404 a quien no es el principal y las funciones vuelven a negarlo (`42501`) a un empleado con todas las claves. Pasar el tope de exposición pide una confirmación y reenvía con `p_confirm_over_limit`; una solicitud con el CFDI sin validar no se puede aprobar (lo rechaza la RPC, no la pantalla). Migración `20261231001100_logistics_payment_notice.sql`: `request_quick_pay` avisa también al principal (`quick_pay_requested`, con `logistics: true`); no hay permiso que abra ese aviso a un empleado (`logistics_notice_perm` da null), así que ni lo recibe, ni lo lee, ni le llega por correo. Suite 110 y `e2e/tests/logistics-payments.spec.ts`. Se revierte devolviendo a `request_quick_pay` su cuerpo de `20261206000200_collection_manager_only.sql`.
- **Límites conocidos.** El margen de cada viaje es visible en Finanzas para quien tiene `finance.view`; ahí no se consulta `margin.view` (§1.2).
- **Permisos de Finanzas para empleados y registro de pagos (M1b, M-D1).** Cambia lo que esta sección dice arriba sobre "solo el principal". Migración `20270110000000_logistics_finance_access.sql`, suite 138.
  - `logistics_finance_allowed()` se borró. La reemplazan `logistics_finance_permitted(clave)` (el principal, o un empleado activo con `aal2`, `finance.view` y la clave) y `logistics_finance_can(clave)` (lo mismo, o el admin). Leer pide `finance.view`; gastos, costos fijos y presupuesto, `finance.expenses`; registrar, `finance.record`; aprobar o rechazar pagos rápidos, `finance.authorize`, que sigue sin ser del admin en estas funciones. Un empleado con todas las demás claves recibe `42501` en cada una y no lee ninguna fila de las tres tablas.
  - `logistics_record_freight_payment` y `admin_record_freight_payment` llaman a la misma regla, `freight_record_payment`, que no tiene privilegios de API. Cada pago guarda en `recorded_by` a quien lo registró y queda en `audit_log`; el historial del empleado en Equipo lo muestra en la categoría Finanzas.
  - `logistics_finance_recordable` y `logistics_finance_payments` devuelven solo las columnas de la pantalla, 100 filas como máximo por llamada. El empleado no lee `freight_ledgers` ni `freight_payments`.
  - Avisos: `freight_overdue` llega a quien tiene `finance.view` y `quick_pay_requested` a quien tiene `finance.authorize`.
  - Las pestañas de Equipo salen de los permisos (`canOpenLogisticsTab`); no hay una lista de pestañas guardada.
- **Anular un cobro o un pago (O1, O-D1 a O-D6).** Migraciones `20270117000000_payment_reversed_kind.sql` y `20270117000100_reverse_freight_payment.sql`, suites 143 y 54.
  - `reverse_freight_payment` la ejecutan el principal y el admin, los dos con `aal2`. Un empleado con todas las claves, el cliente, el transportista, el operador y `anon` reciben `42501`. Es la única escritura de `freight_payment_reversals`; `freight_payments` no cambia y ninguna función edita o borra un pago.
  - La tabla solo la lee el admin (RLS) y queda en `audit_log`. Finanzas lee motivo, autor y fecha por `logistics_finance_payments`, que pide `finance.view`. El cliente y el transportista no leen el motivo ni el pago anulado en sus listas, y el aviso al Gerente lleva solo el monto.
  - Concurrencia: toma el candado del tope de pago rápido y luego el del libro, en el mismo orden que la aprobación. `payment_id` es único, así que la segunda anulación recibe `55000 already_reversed`. El índice único de la clave de rastreo pasó a ser un trigger con candado consultivo por dirección y clave, porque la regla ahora mira otra tabla.
- **CSV para Google Sheets (Y1).** Sin cambios en la base ni en los permisos.
  - Los CSV salen de la misma ruta que el Excel (`/logistica/finanzas/exportar?tabla=…`), con la misma comprobación (`finance.view`), los mismos datos y `Cache-Control: private, no-store`. Una tabla que no está en la lista responde 404.
  - Los nombres de empresas y las descripciones los escriben otras personas. Un texto que empieza con `=`, `+`, `-` o `@` (también después de espacios o en su forma ancha), con tabulador o con salto de línea lleva un apóstrofo delante, para que la hoja no lo ejecute como fórmula. Las cifras las escribe el servidor y no lo llevan: un monto negativo sigue siendo número.
  - Un archivo descargado ya no lo protege la plataforma: quitarle el permiso a un empleado no borra lo que bajó, igual que con el Excel. No hay enlaces públicos ni conexión con la cuenta de Google.
- **Pasos para Mateo:** ninguno en el panel.

## Cargas de Logística: filtros, cancelar y rechazo de cotización (L4, L-D1, L-D3 y L-D6)

Migraciones `20261230000000` y `20261230000100`, suite 103, la 18 y la matriz. **Propuesta pendiente de confirmar con JP (19-dic)**; se revierte borrando las RPC y las dos columnas nuevas de `load_client_prices` (los valores de enum se quedan).

- **Lecturas de Cargas, solo por RPC** (`security definer`, `search_path` fijo, `anon` sin permiso): `logistics_loads` (la lista con filtros y `total_count`), `logistics_load_facts` (la carga y su viaje) y `logistics_load_offers` (las ofertas con el transportista y el tipo de unidad). Las llama el principal o un empleado con `loads.view`, con `aal2`; el cliente, el transportista, el admin, un empleado sin la clave o desactivado y `anon` reciben `42501`. Ninguna política de tabla se abrió: el empleado no lee `loads`, `offers` ni `load_client_prices` directo. Los filtros de texto tratan `%` y `_` como texto y miden como mucho 100 caracteres.
- **Confidencialidad (matriz §1.2, I6).** Con `loads.view` ven las dos cifras, como el principal; el cliente sigue leyendo solo su precio (`client_loads`) y el transportista solo su tarifa. `reject_brokered_quote` y el aviso no cambian eso: el aviso lleva el precio del cliente y su motivo, y solo llega a Logística y a los admins. La suite 101 y la E2E `logistics-loads` repasan las dos direcciones.
- **Rechazo de cotización.** `reject_brokered_quote(carga, precio, motivo)`: solo el cliente dueño, solo un borrador con cotización por aceptar y solo el precio que vio (si cambió, `55000`). Deja la cotización en `rejected` con su fecha y su motivo (opcional, 1000 caracteres); una cotización aceptada no se rechaza. La carga vuelve a poder cotizarse: `admin_quote_brokered_load` acepta `rejected`, limpia el rechazo y avisa al cliente aunque el precio sea el mismo.
- **Cancelar con motivo** (L-D3). `logistics_cancel_load(carga, motivo)`: el principal o un empleado con `loads.cancel`, con `aal2`. Motivo obligatorio (1000 caracteres como mucho), solo cargas intermediadas y solo `draft`, `published` o `negotiating`; las ofertas pendientes pasan a rechazadas, como en `cancel_load`, que no cambió y sigue siendo del cliente y del admin. El trigger de `loads` registra quién cancelo en `audit_log`. **El cliente lee el motivo** en su carga: el diálogo se lo dice a quien cancela.
- **Aviso `brokered_quote_rejected`** al principal, a los empleados con `loads.view` (`logistics_recipients`) y a los admins; no al cliente, a los transportistas ni a un empleado sin la clave. Una política restrictiva nueva pide `aal2` al empleado para leer sus avisos (la de W2 solo cubría a `logistics` y `admin`).
- **Pendiente (L8):** la consulta de ofertas por un empleado no queda en `audit_log` (L-D4): la bitácora solo admite `insert`, `update` y `delete`, y cambiarla afecta el historial de L3. El mecanismo común de "consulta registrada" lo define L8 (Directorio); entonces se aplica aquí también.
- **Pasos para Mateo:** el cambio llega a la app del cliente solo como tipos y textos compartidos (el cliente sigue en "no soportado" en la app, D06-E1): `eas update` los lleva a los teléfonos; no hay pantalla nueva en el móvil.

## Camiones disponibles en Cargas (L6, L-D1)

Migración `20261231000300_logistics_available_trucks.sql`, suite 105, la 18 y la matriz. **Propuesta pendiente de confirmar con JP (19-dic)**; se revierte borrando la función.

- **Una sola RPC de lectura**, `logistics_available_trucks(tipo, ubicación, límite, desplazamiento)`: `security definer`, `stable`, `search_path` fijo, `anon` sin permiso. La llaman el principal (`is_logistics`) o un empleado con `loads.view`, ambos con `aal2`; el cliente, el transportista, el admin, un empleado sin la clave o desactivado y `anon` reciben `42501`. No se abrió ninguna política: Logística sigue sin leer `vehicle_availability`, `vehicles` ni `companies`.
- **Qué devuelve (matriz §1.2, "Camiones disponibles").** Solo las unidades con disponibilidad vigente (`archived_at is null`), de una unidad no archivada, de una empresa aprobada y que pasan la misma puerta que `match_pairs` (`vehicle_missing_requirements`, `owner_operator_ready` y `vehicle_pending_release`: una unidad con un documento vencido después de marcarse libre no sale, porque no podría tomar una carga): tipo de unidad (`kind`, `unit_type`), capacidad en kg, ciudad y estado donde está libre (no el punto), desde cuándo y el nombre de la empresa. **No** devuelve placas, número económico, año, operador, características, ni el id de la unidad o de la empresa; la prueba 104 revisa las columnas y que ningún valor privado aparezca en una fila. Es lo que la matriz llama "tipo, ubicación aproximada y empresa"; la capacidad es una medida de la unidad, no la identifica, y se puede quitar de la función si JP no la quiere.
- **Filtros.** Tipo de unidad (enum) y texto de ubicación (parte de la ciudad o del estado, `%` y `_` literales, 100 caracteres como mucho). Páginas de 25 con `total_count`.
- **Fuera de alcance.** Asignar o contactar unidades; la consulta no queda en `audit_log` (la matriz no lo pide para camiones; el mecanismo de consultas registradas es de L8).

## Margen mínimo y aprobaciones (L5, L-D1)

Migraciones `20261231000500` y `20261231000600`, suite 107, la 18 y la matriz. **Propuesta pendiente de confirmar con JP (19-dic)**; se revierte borrando las funciones, el trigger y las dos tablas, y volviendo a crear `lock_offer_for_response`, `accept_offer`, `counter_offer` y `open_conversation` con su versión anterior (`20261211000200`, `20261017000000`, `20261110090100`).

- **Entra apagado.** El margen mínimo general vale 0 hasta que el principal lo cambia: con 0 nadie queda por debajo y nada cambia. El del empleado (`logistics_staff.min_margin_cents`, L1) manda sobre el general cuando existe.
- **Tablas con RLS.** `logistics_margin_policy` (una fila) y `logistics_margin_approvals` (solicitudes con las cifras de ese momento). Las leen solo el principal (`is_logistics()`, `aal2`) y el admin; ningún rol del cliente escribe: todo cambio pasa por RPC. La bitácora (`audit_log`) registra cada solicitud y cada respuesta por el trigger `audit_admin_action`, y el cambio del mínimo, de forma explícita.
- **El empleado con `offers.respond` responde como Logística** (`lock_offer_for_response`, `open_conversation`). Para aceptar usa `logistics_accept_offer`: si el margen llega a su mínimo (igual también) contrata como siempre; por debajo crea **una** solicitud por oferta (dos aceptaciones de la misma oferta comparten la solicitud: el bloqueo de la carga y la oferta las serializa, y un índice único parcial lo respalda), la oferta queda `pending` (sin contratar) y avisa solo al principal. `accept_offer` rechaza al empleado con `42501`, así que no hay otro camino para contratar sin aprobación.
- **Contraofertas.** Una contraoferta de un empleado por debajo de su mínimo se rechaza (`margin_below_minimum`): el transportista podría aceptarla y la carga se contrataría sin aprobación. `assert_brokered_margin` no cambió: sigue impidiendo que la tarifa supere el precio del cliente.
- **Solo el principal decide** (`logistics_decide_margin_approval`): ni el empleado que pidió, ni otro empleado, ni el admin, ni cliente, ni transportista, ni `anon`, y el principal necesita `aal2`. Aprobar contrata la oferta con `apply_offer_acceptance` (rechaza las demás ofertas y crea el viaje en la misma transacción); no aprobar deja la oferta pendiente y el empleado ya no puede volver a pedirla (`margin_approval_rejected`), pero sí contraofertar o rechazar.
- **Solicitudes que se cierran solas.** Un trigger pasa a `void` la solicitud cuando su oferta deja de estar pendiente (se contrató otra, se canceló la carga, el transportista la retiró). Una solicitud cerrada no se puede aprobar.
- **Confidencialidad (§1.2).** El mínimo y las cifras son del principal. El empleado lee solo el estado de la solicitud de una carga y la nota del principal (`logistics_load_margin_approvals` le devuelve `margin_cents` y `min_margin_cents` en `null`) y no la bandeja. El cliente y el transportista no leen nada de esto ni reciben los avisos; un empleado sin la clave o desactivado tampoco.
- **Avisos.** `margin_approval_requested` al principal (con la oferta y quién la pidió, sin el mínimo) y `margin_approval_decided` al empleado que pidió (con la nota). Llegan también por correo.
- **Pendiente.** Una carga contratada así crea su libro de flete con el margen real; la bandeja de pagos sigue en L10. La consulta de ofertas por el empleado en `audit_log` queda para L8 (ver L4).
- **Pasos para Mateo:** ninguno en el panel. JP decide el margen mínimo general en Equipo y, si quiere, uno por empleado.

## Ruta de camión con HERE (W5, D31-E3)

Migración `20261212000000_truck_route.sql` y Edge Function `trip-route-path`. No hay tablas, roles ni políticas nuevas: las columnas nuevas de `trip_routes` (proveedor, camión y casetas de HERE) las lee quien ya leía la ruta (`trip_routes_select`) y las escriben solo las RPC.

- **La llave (`HERE_API_KEY`)** solo existe como secreto de las Edge Functions. HERE la recibe en la URL, así que de una llamada a HERE no se registra ni la URL ni el mensaje del error (el de `fetch` trae la URL completa): solo el estado HTTP, el nombre del error o el código del aviso de HERE. Lo prueba `handler.test.ts` con un error que incluye la llave.
- **Qué sale a HERE:** los puntos de la ruta y las medidas, el peso y los ejes del camión, y si la carga es peligrosa. Ni el viaje, ni la empresa, ni el operador.
- **`request_trip_route_path`** conserva su autorización (Gerente, Coordinador de la unidad, operador del viaje o admin; `42501` para los demás, igual que un viaje que no existe) y ahora contesta también el tipo de unidad, los ejes y el peso de la carga, que esas cuentas ya leían.
- **`store_trip_route_path_service`**, **`get_route_path_service`** y **`put_route_path_service`** siguen siendo solo del service role. Un trazo no puede decir que es de HERE sin el camión para el que se pidió, y uno de Google no puede traer casetas.
- **`vehicles_redraw_truck_routes`** (trigger, `security definer`, revocado de todos los roles): al editar la carrocería o los ejes de una unidad, borra el trazo de HERE de sus viajes que no han salido, para que se pida con el camión como quedó. No recibe datos del cliente más allá de la unidad que ya podía editar.
- **Un trazo de auto no se sirve como de camión:** la llave de la caché lleva proveedor, perfil del camión (con el peso) y puntos, y la función descarta una fila cuyo proveedor no es el que pidió. Con un aviso crítico de HERE (una vía prohibida para ese camión) el trazo se descarta entero.
- **La ruta no cambia con el camión en camino:** HERE solo reemplaza un trazo de Google antes de la salida, y se revisa otra vez al guardarlo, con el viaje bloqueado.

### Ruta sin corredor (X8, D31-E4)

Migración `20261223000000_route_for_every_trip.sql`. No hay tablas, roles ni políticas nuevas, ni RPC nuevas para clientes: `trip_routes` la leen los mismos y la escriben las mismas RPC.

- **Obligatoria solo con trazo por carretera.** Sin él no se puede confirmar, no bloquea la salida y no se mide ningún desvío. `trip_route_mandatory` y `trip_route_direct_segments` son internas, revocadas de todos los roles.
- **La confirmación es de un trazo.** Se borra con otro operador, otra unidad, otras direcciones, al editar las medidas de la unidad o cuando el proveedor entrega un trazo distinto. La app manda a `acknowledge_trip_route` la versión del trazo que mostró (`path_drawn_at`); si otro lo reemplazó mientras tanto, la RPC la rechaza y el operador revisa el nuevo. Las builds anteriores no la mandan y confirman el trazo guardado.
- **Nada nuevo después de salir.** El trazo se pide y se guarda solo antes de la salida; `store_trip_route_path_service` lo revisa con el viaje bloqueado. Así ningún camión en camino recibe una ruta que su operador no confirmó.
- **Qué sale al proveedor:** los puntos de recolección y entrega y el perfil del camión, como en W5.

### Ruta de una carga sin viaje (X13, D31-E5)

Migración `20261225000000_load_road_preview.sql`. No hay tablas, políticas ni roles nuevos.

- **Quién puede pedirla:** quien ya lee la carga. `request_load_route_path` es `security invoker`, así que lo deciden las políticas de `loads` (y `client_loads` para la carga de plataforma del cliente); los demás reciben `42501`, igual que con una carga que no existe. `anon` no la ejecuta.
- **`load_route_points_service`** es solo del service role. La función la llama después de ese permiso, y al cliente solo le contesta el trazo, los kilómetros y las casetas.
- **Preferencias de carretera:** el corredor usa las de la empresa de quien pregunta, que sale de su sesión y no del cuerpo de la petición.
- **Límite:** el mismo de los viajes, 20 llamadas por minuto y usuario.
- **Qué sale al proveedor:** los puntos y el perfil del camión, como en W5.

## SMS con AWS End User Messaging (AWS3, D60)

Proveedor `aws` de la Edge Function `send-sms` y stack `TransportSms` ([sms-stack.ts](../infra/src/stacks/sms-stack.ts)). No hay tablas, roles ni RPC nuevas. Producción no cambia mientras `SEND_SMS_PROVIDER` no sea `aws`.

- **Credencial de solo envío.** El usuario de IAM `/transport/…SupabaseSender…` no tiene contraseña de consola ni llave creada por CDK; Mateo crea la llave y la guarda solo en los secretos de la función. Su único permiso (en un grupo, sin políticas en línea) es `sms-voice:SendTextMessage` sobre el configuration set `transport-verification` (y el sender ID, si se registra). Con la llave no se puede leer, crear ni borrar nada, ni mandar voz o MMS. Una petición sin ese configuration set se evalúa contra `*` y se rechaza (**por verificar** con la llave real: ver release.md §7.4).
- **Solo México, también fuera de la función.** El configuration set lleva una *protect configuration* que bloquea por SMS todos los demás países. Un recurso personalizado de CloudFormation le pide al servicio su propia lista de países, bloquea todos menos México y vuelve a leer las reglas para comprobarlo; si el servicio devuelve menos de 100 países o queda alguno abierto, el despliegue falla. (Una lista fija en la plantilla, tomada de la guía de AWS, fue rechazada por el servicio con `INVALID_PARAMETER`.) El configuration set se crea después de ese recurso. Si la llave se filtra, no sirve para mandar SMS caros al extranjero (toll fraud). La función sigue revisando el prefijo (`+52` por defecto) antes de llamar a AWS.
- **Tope de gasto.** `MaxPrice` por mensaje (US$0.15 por defecto), el límite mensual de la cuenta (US$1 al empezar; Mateo lo sube solo hasta US$10 en staging y US$50 en producción) y alarmas al 50 % y al 90 % de ese límite, por volumen por hora y por mensajes bloqueados por Protect, en un tema de SNS cifrado con su propia llave de KMS (rotación anual) que exige TLS.
- **La firma.** SigV4 con Web Crypto (`sigv4.ts`), probada con los vectores publicados por AWS. La región forma parte del host, así que solo se acepta con forma de región (`us-east-1`); el configuration set, el remitente y el precio se validan con los patrones de la API. Sin llave válida la función responde 503 y no manda nada.
- **Logs.** Ni el teléfono, ni el código, ni la llave, ni la firma llegan a los logs; de un error de AWS solo se guarda el estado HTTP y el tipo (`ValidationException`, `AccessDeniedException`…), nunca el cuerpo, que puede repetir el número. El configuration set no tiene destino de eventos porque los eventos de SMS traen el número.
- **El texto** sigue siendo `phoneVerificationCopy.sms`: los 6 dígitos primero, en español, sin enlaces. `TimeToLive` de 600 segundos: un SMS que no salió en 10 minutos ya no sirve y no se entrega.

## Amazon Location (AWS2, D60)

Migración `20261215000000_amazon_location_route.sql`, stack `TransportLocation` (`infra/src/stacks/location-stack.ts`) y Edge Function `trip-route-path`. Todo detrás de `MAPS_PROVIDER` / `NEXT_PUBLIC_MAPS_PROVIDER` = `aws`; sin esa variable (producción hasta el corte) nada cambia. No hay tablas, roles, RPC ni políticas nuevas.

- **Una llave de Amazon Location por cliente, cada una con lo mínimo.** La de la web (`transport-<stage>-web`) solo permite `geo-maps:GetTile`, `geo-places:Autocomplete` y `geo-places:GetPlace` sobre `provider/default`, y solo desde los sitios de la web (encabezado Referer, como las llaves de Google). Viaja dentro del cliente, como cualquier llave de mapas. La del servidor (`transport-<stage>-server`) solo permite `geo-routes:CalculateRoutes` y nunca llega a un navegador: es secreto de las Edge Functions (`AWS_LOCATION_API_KEY`). Ninguna lleva comodines de acciones (lo fija `location-stack.test.ts`). Los valores no están en el repo ni en las salidas del stack: se leen con `DescribeKey` ([release.md §7.6](release.md#76-amazon-location-aws2)).
- **El token de las ligas no sale en el Referer.** `/compartido` y `/viaje` mandan `Referrer-Policy: no-referrer`, pero la llave web exige un Referer. Las peticiones a Amazon Location (MapLibre con `transformRequest` y Places) usan `referrerPolicy: strict-origin`: Amazon solo ve el origen (`https://<sitio>/`), nunca la ruta con el token (`lib/maps/referrer.ts`).
- **La app de iPhone no tiene llave de Amazon:** dibuja con react-native-maps y su trazo sale del servidor (`trip_routes.path_polyline`); no hace búsqueda de lugares.
- **La app de Android tiene una llave solo para dibujar el mapa (X11).** `transport-<stage>-android` permite `geo-maps:GetTile` y nada más, y Amazon Location la acepta solo con el paquete y la huella SHA-1 de la app (encabezados `X-Android-Package` y `X-Android-Cert`). Va compilada en el APK y los encabezados los pone el cliente, así que no es un secreto: quien copie las dos cosas puede pedir teselas con cargo a la cuenta, pero no rutas ni lugares. La app manda los encabezados solo al host de mapas, y los registros de MapLibre, que traen la URL con la llave, no pasan a la consola ni a Sentry.
- **La llave de servidor va en la URL** (así la recibe Amazon Location), así que, como con HERE, de una llamada no se registra ni la URL ni el mensaje del error: solo el estado HTTP, el nombre del error o el código del aviso. Lo prueba `handler.test.ts` con un error que incluye la llave.
- **Qué sale a Amazon:** lo mismo que a HERE (los puntos de la ruta y las medidas, el peso, los ejes y si la carga es peligrosa) y, desde la web, el texto que la persona escribe en la dirección de la carga y el id del lugar que elige. Ni el viaje, ni la empresa, ni el operador.
- **El trazo de Amazon es de camión, como el de HERE:** `store_trip_route_path_service` lo exige con el camión para el que se pidió y lo rechaza si el camión del viaje ya es otro; solo reemplaza uno de Google antes de la salida; Google nunca lo reemplaza. La llave de la caché empieza con el proveedor (`aws:`), así que un trazo de Amazon nunca se sirve como de HERE ni al revés. Suite 87.
- **Avisos de alto impacto** de Amazon (una restricción del camión que la ruta rompe) descartan el trazo entero y se pide al siguiente proveedor.

## Dependencias

`pnpm audit` corre en CI (job `audit`) y falla con cualquier aviso alto o crítico que no esté en la lista revisada (`auditConfig.ignoreGhsas` en `pnpm-workspace.yaml`).

| Aviso | Paquete | Por dónde entra | Decisión |
| --- | --- | --- | --- |
| GHSA-vfj7-8cjw-p6xm (alto) | `braces` ≤ 3.0.3 | `@next/eslint-plugin-next` (lint) | Aceptado: solo lint. Sin versión corregida |
| GHSA-mrhx-c7xc-m3w5 (alto) | `zod` 3.25.76 | `@expo/cli` (CLI de Expo) | Aceptado: herramienta de desarrollo, no va en la app (las apps usan `zod` 4.6.7, ya corregido). La corrección solo existe en `zod` 4 y `@expo/cli` 57 usa `zod` 3. Revisar al actualizar Expo |
| GHSA-vcc3-ghjq-m6fr (moderado) y GHSA-qr28-fpjm-wq7f (alto) | `decode-uri-component` 0.2.2 | `query-string` de `expo-router` | Aceptado el 2026-10-29 (decisión de Mateo): solo corre en la app móvil al leer los parámetros de una ruta, así que lo peor es que un enlace malicioso congele la app de quien lo abre; no toca el servidor ni los datos. La corrección (0.5.1) solo existe como ESM y rompería `query-string` 7. Revisar cuando `expo-router` la adopte |
| GHSA-w5hq-g745-h8pq (moderado) | `uuid` 7 | `xcode` (config plugins de Expo, en build) | Aceptado: solo en build, y la app no usa la API afectada (`buf`) |

`pnpm audit` no cubre las Edge Functions (Deno). Su código importa el del repo y una sola dependencia remota: `npm:@sentry/deno@11.7.0` (B25). Se carga solo si hay `SENTRY_DSN`, con la versión exacta fijada y su árbol bloqueado con integridad en `supabase/functions/*/deno.lock`. Para actualizarla hay que revisar sus avisos (`npm audit` de `@sentry/deno` en esa versión, o GitHub Advisories) y regenerar los `deno.lock` en el mismo PR. Las acciones de CI están fijadas por SHA.

`plist` (por `xcode` y `simple-plist`, en la configuración de Expo) se subió a 5.2.2 con un override el 2026-12-21: corrige GHSA-rwwr-mcmf-whxp (alto). Es solo ESM, y `simple-plist` lo carga con `require` gracias a Node 24.

`node-forge` (por la CLI de Expo) se actualizó a 1.4.3 el 2026-11-10: corrige GHSA-86w9-cpqp-85rv, que estaba aceptado, y los avisos altos publicados después (GHSA-7wch-p9px-956x, GHSA-jc66-7q78-782g, GHSA-8hrf-8g6f-7xwp, GHSA-hqq3-7jhf-c5jx y GHSA-5x38-2vff-x55p).

## Hallazgos

| # | Severidad | Hallazgo | Estado |
| --- | --- | --- | --- |
| 1 | Media | Los privilegios por defecto de Supabase en `public` daban a `anon` y `authenticated` **todos** los permisos sobre cada tabla nueva, incluido `TRUNCATE`, que RLS no cubre. Las tablas actuales los revocaban una por una; una migración futura que lo olvidara quedaba abierta. | Corregido: la migración `20261019000000_security_hardening.sql` cierra tablas y secuencias por defecto, y la suite 18 lo prueba. |
| 2 | Media | `recommendations` no tenía límite de frecuencia: una cuenta podía agotar el presupuesto de Google Routes. | Corregido: 30 llamadas por minuto por usuario. |
| 3 | Baja | `dispatch-notifications` no limitaba las ejecuciones: quien tuviera el secreto podía saturar Expo y el proveedor de email. | Corregido: 10 ejecuciones por minuto. |
| 4 | Baja | `register_push_token` reasigna al usuario actual un token que ya era de otro (traspaso de dispositivo). Requiere conocer el token Expo del otro dispositivo, que nunca sale del teléfono ni del servidor. | Aceptado (comportamiento esperado al cambiar de cuenta en un teléfono). |
| 5 | Baja | Avisos altos en dependencias de desarrollo sin corrección publicada. | Aceptado y vigilado por CI (ver [Dependencias](#dependencias)). |
| 6 | Informativa | Las RPC de cliente (por ejemplo `send_message`) no tenían límite de frecuencia propio; PostgREST no lo trae. | Corregido (F12): límite por usuario en `send_message`, `report_incident`, `add_trip_evidence`, `create_load`, ofertas y contraofertas, y `record_trip_locations` (ver [Límites de frecuencia](#límites-de-frecuencia)); la suite 25 lo prueba. |
| 7 | Informativa | `decode-uri-component` moderado en el runtime de `expo-router`. | Seguimiento (ver [Dependencias](#dependencias)). |

## Cómo correrla

```sh
supabase db reset && supabase test db supabase/seed-tests   # seed + matriz
supabase test db                                  # suite pgTAP (con o sin seed)
pnpm audit --audit-level high
```

## Base de datos en AWS (AWS5)

La base de AWS ([infra/postgres/README.md](../infra/postgres/README.md)) usa las mismas migraciones y la misma suite pgTAP que Supabase; el job `db-aws` de CI las corre en un PostgreSQL sin Supabase. Lo que se revisó en el bloque:

- Aurora está en subredes aisladas (sin ruta a internet), cifrado, con TLS obligatorio y sin acceso público. Su security group solo acepta 5432 desde la tarea de migraciones.
- El log de PostgreSQL que va a CloudWatch registra conexiones y errores, pero nunca el texto de una sentencia (`log_statement = none` y `log_min_error_statement = panic`), porque puede llevar datos personales o tokens de invitación.
- La contraseña del usuario maestro la genera y la rota RDS en Secrets Manager. La tarea la recibe como secreto de ECS y no aparece en el template, el log ni las variables. El rol de ejecución solo lee ese secreto, su repositorio de ECR y su grupo de logs (más `ecr:GetAuthorizationToken`, que no admite recurso).
- `auth.uid()` lee el claim `app_user_id` cuando existe. En un token de Cognito (claim `token_use`) nunca usa `sub`, así que un token sin `app_user_id` no tiene usuario en vez de tener el equivocado.
- `vault.secrets` rechaza toda fila: ningún secreto se guarda en la base. `net.http_post` no registra las peticiones y ningún rol de la API puede ejecutarla.
- Los roles de la API no tienen login. `authenticator` lo recibe en AWS8, solo en Aurora: la tarea de migraciones le pone la contraseña de su secreto.
- Los archivos de `compat/` corren una sola vez (checksum en `supabase_migrations.compat_migrations`), para que volver a aplicarlos no reabra los privilegios por defecto que cierra la migración de B24.

## Archivos en S3 (AWS6)

Con `STORAGE_BACKEND=aws` los archivos van a S3 ([infra/functions/storage-signer/README.md](../infra/functions/storage-signer/README.md)). Lo que se revisó en el bloque:

- La autorización sigue en Postgres. `storage_object_access` es `security invoker`: corre las políticas de `storage.objects` como el usuario. Para leer hace un `select`; para subir, un `insert` dentro de un bloque que siempre se deshace. PostgreSQL revisa RLS antes del índice único, así que la respuesta `exists` solo la recibe quien podría subir a esa ruta; a otra empresa le sale `denied`. La suite 18 exige que la función no sea `security definer` y que `anon` no la ejecute.
- `storage_register_object_service` es solo del rol de servicio (revisa el claim, no solo el permiso), aplica el límite de tamaño y los tipos del bucket y no deja que otro usuario se quede con una fila ya registrada. La fila se crea solo cuando la Lambda vio el archivo en S3 con `HeadObject`, nunca al firmar.
- La Lambda no valida el token por su cuenta: lo manda a PostgREST, que revisa firma y vencimiento. Un token rechazado (401 o 403) nunca recibe URL. Si la respuesta de la RPC no es la esperada, responde 502 y no firma. La llave de servicio nunca se acepta como token de usuario.
- Bucket con acceso público bloqueado, sin ACL, SSE-S3 con bucket keys, SSE-C bloqueado, solo TLS (1.2 o más), versionado y logs de acceso. No se borra con el stack.
- El rol de la Lambda solo tiene `s3:PutObject`, `s3:GetObject`, `s3:PutObjectTagging` y `s3:DeleteObjectTagging` (AWS14) en las cinco carpetas y lee su secreto. Una negación explícita rechaza todo `PutObject` sin `If-None-Match`, así que ninguna URL que firme puede reemplazar un archivo. La URL de subida firma tipo, tamaño exacto, `If-None-Match` y el id de quien sube.
- La function URL no usa IAM (la llama el navegador con el token de sesión). CORS solo admite los orígenes de la web de cada entorno, sin comodines.
- Los logs guardan acción, bucket, estado y motivo. Nunca el token, las llaves, la ruta ni la URL firmada.

Lo que agregó AWS14 (documentos compartidos, CFDI y limpieza, [release.md §7.15](release.md#715-documentos-facturas-y-cfdi-en-s3-aws14)):

- Cada función alcanza solo su carpeta: `shared-document-url` tiene `s3:GetObject` en `documents/*`; las dos de CFDI leen, suben y etiquetan en `invoices/*`. Las otras cinco no tienen permisos de S3 (prueba de aserciones). Ninguna puede borrar objetos. `FILES_BUCKET` lo pone CDK y un secreto no lo puede cambiar.
- Dos negaciones explícitas valen para toda URL de subida que firmen estos roles: sin `If-None-Match` o sin la etiqueta `transport-upload=pending`, S3 la rechaza.
- `submit` no confía en las rutas que manda el cliente: tienen que ser del viaje y la dirección de la petición, con nombre uuid, y el objeto tiene que llevar el id de quien llama en `owner` (va en la firma del `PUT`). El archivo de otro usuario responde 404. Tamaño y contenido se leen de S3; lo que el cliente declaró en `sign` no cuenta.
- La URL de `sign` no revisa todavía el viaje: un usuario con sesión puede subir hasta 20 pares de archivos por minuto que nadie puede leer y que se borran solos. La factura no se registra sin `check_freight_invoice_service` y `record_freight_invoice_service`, que sí revisan el viaje y el rol.
- La limpieza no borra una factura registrada: `submit` quita la etiqueta antes de crear la fila y nunca la vuelve a poner, porque otro `submit` de los mismos archivos pudo registrarla. Si la base rechaza la factura en ese último paso, los archivos se quedan en S3 y nadie los puede leer. El firmador solo la vuelve a poner cuando la base rechazó un archivo que no tenía fila.

## Acceso con Cognito (AWS7)

El grupo de usuarios de Cognito ([auth-stack.ts](../infra/src/stacks/auth-stack.ts), [release.md §7.6](release.md#76-acceso-con-cognito-aws7)) queda listo en staging; producción sigue en Supabase Auth. Lo que se revisó en el bloque:

- **El id de la plataforma no se puede falsificar.** `custom:app_user_id` es inmutable, solo lo escribe el trigger *Migrate user* al crear la cuenta y ningún app client tiene permiso de escritura sobre él (prueba de aserciones). Cuentas creadas en Cognito usan su `sub`. El *Pre token generation* rechaza emitir un token si el id no es un uuid.
- **`role` siempre es `authenticated`.** Nunca el rol de la plataforma, que sigue saliendo de las tablas (RLS sin cambios).
- **`aal2` falla cerrado.** Solo en un inicio de sesión de una cuenta con TOTP activo (Cognito lo pide en cada inicio de sesión y el grupo no recuerda dispositivos); si la consulta a Cognito falla, el token sale con `aal1` y `is_admin()` responde falso.
- **Un refresh nunca da `aal2`.** El refresh no pide el código y el evento del trigger no trae nada de la sesión que se refresca (ni `auth_time` ni `origin_jti`), así que un refresh token de antes de activar TOTP no se distingue de uno posterior. Por eso `aal2` solo sale de un inicio de sesión (`TokenGeneration_Authentication`) de una cuenta con TOTP, y los tokens refrescados salen con `aal1`: el admin y Logística vuelven a entrar con el código cuando vence su token de acceso (1 hora). Además, al activar TOTP la capa de acceso llama `GlobalSignOut` para cerrar las sesiones anteriores. Por verificar: si el claim `amr` de Cognito dice que la sesión pasó TOTP y se conserva en el refresh; si es así, se puede mantener `aal2` al refrescar sin pedir el código cada hora.
- **La migración no abre una puerta trasera al segundo factor.** Las cuentas con TOTP verificado en Supabase (admin, Logística) no se migran solas: Cognito las crearía sin TOTP y quien supiera la contraseña podría activar el suyo. Tampoco se migra en la recuperación de contraseña (no hay contraseña que comprobar).
- **Contraseñas y tokens fuera de los logs.** Los triggers solo registran el tipo de error; nunca el evento (trae los atributos), la contraseña ni el token de Supabase. La sesión de Supabase que abre la comprobación se cierra enseguida. El secreto de la migración solo acepta `https://` y guarda la llave anon (pública), nunca la service role.
- **Permisos mínimos.** El trigger de token solo puede `AdminGetUser` sobre su grupo; el de migración solo leer su secreto; el rol de SMS solo `SendTextMessage` (sobre `*`, porque Cognito rechazó el rol acotado al configuration set) y con `ExternalId`; la *protect configuration* de AWS3 queda como la de la cuenta, así que todo SMS de la cuenta solo llega a México. Ninguno está en la VPC.
- **En la web, los tokens viven en cookies httpOnly** (`SameSite=Lax`, `Secure` en producción), que el JavaScript de la página no puede leer; el token de ID no se guarda. El reto de TOTP vive 3 minutos en su propia cookie httpOnly. En la app, en SecureStore como la sesión de Supabase.
- **Sin enumeración de cuentas:** los app clients tienen `PreventUserExistenceErrors` y la migración responde lo mismo a una contraseña equivocada que a una cuenta que no existe.

## Registro y recuperación con Cognito (AWS12)

Con `AUTH_BACKEND=cognito` y `DATA_BACKEND=aws` ([09_cognito_accounts.sql](../infra/postgres/compat/09_cognito_accounts.sql), [pre-sign-up.ts](../infra/src/lambda/auth/pre-sign-up.ts)). Lo que se revisó en el bloque:

- **`cognito_sync_account` decide la cuenta con el token, no con el cliente.** Es `security definer` y solo existe en AWS (suite 18 la exige en la lista revisada cuando existe). El id, el correo y el teléfono salen de los claims que PostgREST verificó (`app_email` y `app_phone` solo los pone el trigger de token si Cognito los verificó). Los metadatos del registro se filtran a las llaves de un registro público y `handle_new_user` los valida como en Supabase; nunca pasa `provisioning_nonce`. Un choque de correo o teléfono con otra fila da `account conflict`: nunca une dos cuentas. Probado en `infra/postgres/tests/cognito-accounts.test.sql`.
- **La llave service role de Supabase solo la leen dos Lambdas que invoca Cognito** (*Pre sign-up* y *Migrate user*), solo para `GET /auth/v1/admin/users`, y nunca se registra. Las Lambdas guardan el secreto 5 minutos, así que vaciarlo al apagar Supabase surte efecto en ese tiempo.
- **Falla cerrado.** Si Supabase no contesta o falta la llave, *Pre sign-up* rechaza el registro (dejarlo pasar podría duplicar una cuenta). La búsqueda lee todas las páginas antes de decir que no existe.
- **Enumeración:** *Pre sign-up* dice que un correo ya tiene cuenta en Supabase, igual que el error de correo repetido de hoy.

## PostgREST en AWS (AWS8)

PostgREST en Fargate ([api-stack.ts](../infra/src/stacks/api-stack.ts), [release.md §7.8](release.md#78-datos-con-postgrest-aws8)) queda listo en staging; producción sigue en Supabase. Lo que se revisó en el bloque (incluye pruebas contra un PostgreSQL y un PostgREST v16.8 locales con un JWKS propio):

- **Solo tokens de acceso de Cognito.** PostgREST verifica firma (RS256, por `kid`) y vencimiento contra el JWKS del grupo de usuarios. Una firma alterada da 401 (PGRST301) y un token vencido también (PGRST303). Como el token de ID se firma con las mismas llaves, `auth.check_request()` (`db-pre-request`) exige `token_use = access`, `role = authenticated` y un `app_user_id` uuid; un token de ID o uno que pida `service_role` da 401 (PT401). `service_role` puede ejecutar la función justo para que ese rechazo sea el mismo 401. Probado: el usuario A ve solo su perfil, el B solo el suyo, sin token no se ve ninguno (401, `anon` no tiene `select` en `profiles`).
- **El JWKS no puede apuntar a otro sitio.** La Lambda que lo copia solo acepta un issuer `https://cognito-idp.<región>.amazonaws.com/<región>_<id>`, no sigue redirecciones, rechaza llaves que no sean RSA de firma o que traigan partes privadas, y si falla deja las llaves anteriores. Solo puede escribir ese secreto (no leerlo).
- **Nada público salvo CloudFront.** El balanceador es interno, en subredes aisladas, y su security group solo acepta el puerto 80 desde el grupo que CloudFront crea para el VPC origin (sin CIDR). Las tareas aceptan 3000 y 3001 solo desde el balanceador; la base acepta 5432 de las tareas. CloudFront solo responde HTTPS (HTTP da 403) y solo deja pasar `/rest/v1/*`; el puerto de administración (3001) no está detrás del balanceador.
- **Sin caché.** Cada respuesta depende del token, así que CloudFront usa `CachingDisabled` y manda todos los encabezados del navegador menos `Host`.
- **Secretos.** La contraseña de `authenticator` (40 caracteres, generada por Secrets Manager) entra a la tarea como secreto de ECS; la tarea de migraciones la lee con `\getenv` de psql, así que no queda en una línea de comandos ni en el log, y Aurora no registra sentencias. El JWKS también va como secreto, aunque es público, para que la definición de la tarea no tenga configuración en claro.
- **Logs.** PostgREST registra solo errores (`log-level=error`); nunca encabezados ni tokens. El balanceador y CloudFront no guardan logs de acceso porque las URL llevan filtros con datos personales.
- **El esquema no se publica.** `openapi-mode=disabled`: la raíz responde 404.
- **La prueba de humo no deja contraseñas.** Cada corrida les pone a los dos usuarios de prueba una contraseña nueva al azar, enmascarada en el log y pasada a la CLI por archivos temporales del job. Sus cuentas solo existen en la base de staging: la tarea de migraciones rechaza `SMOKE_FIXTURES` fuera de staging.
- **En las apps, el token no sale del API de datos.** El `fetch` de `supabase-js` con `DATA_BACKEND=aws` pone el token de acceso solo en peticiones a `DATA_URL` y quita la llave de relleno (`apikey`); a cualquier otro origen no le manda el token. En la web el token sigue en las cookies httpOnly de AWS7 y solo lo usan el servidor y `proxy.ts`.

Pendiente antes del corte (seguimiento): ~~AWS WAF con límite de peticiones~~ (AWS15), rotación de la contraseña de `authenticator`, volver a copiar el JWKS si Cognito rota sus llaves, y certificado propio con TLS 1.2 como mínimo cuando haya dominio.

## Funciones en Lambda (AWS9)

Las Edge Functions corren también en Lambda con el mismo `handler.ts` ([infra/functions/edge/README.md](../infra/functions/edge/README.md)); producción sigue en Supabase. Lo que se revisó en el bloque:

- La capa de Lambda (`runtime.ts`) no decide permisos. Cada handler revisa a quien llama igual que en Supabase. Una función con URL nunca recibe el encabezado del secreto de cron, y una función de cron rechaza un evento de URL antes de llegar al handler.
- La function URL no tiene un borde que ponga la dirección del cliente, así que `runtime.ts` borra `cf-connecting-ip`, `x-forwarded-for`, `x-real-ip` y `forwarded` del caller y pone la IP de origen que vio Lambda. Sin eso, un caller podía cambiar `cf-connecting-ip` en cada petición y saltarse el límite por dirección de `redeem-invitation`.
- Las dos funciones de cron no tienen URL. Solo las puede invocar un principal de la cuenta con `lambda:InvokeFunction`; el rol de Aurora solo tiene ese permiso sobre `transport-cron-*` y su política de confianza exige la cuenta (`aws:SourceAccount`). El endpoint de Lambda solo deja invocar esas funciones, y solo a principales de la cuenta.
- El SQL solo puede invocar esas dos funciones (`invoke_function_lambda` rechaza otros nombres), ningún rol de la API lo puede ejecutar (pgTAP 90) y el evento no lleva secretos ni URL. El secreto que revisa el handler lo genera Secrets Manager y solo lo conoce la propia función.
- Cada rol solo escribe su log y lee sus dos secretos; las Lambdas no llaman ninguna API de AWS y están fuera de la VPC. No hay políticas administradas ni comodines en acciones (prueba de aserciones).
- Ningún valor secreto está en el template ni en las variables de las Lambdas: solo los ARN de los secretos. Un secreto no puede reemplazar las variables del runtime (región, credenciales del rol). Los logs de lectura de secretos dicen cuál falló por su posición y el tipo de error, nunca el valor.

Pendiente antes del corte (seguimiento): ~~una credencial de servicio que PostgREST en AWS acepte~~ (AWS13, abajo), ~~WAF o concurrencia reservada para las URL~~ (AWS15; la concurrencia espera la cuota), y rotar el secreto de cron.

## Ruta de funciones y AWS WAF (AWS15)

Las funciones en Lambda (AWS9) y el firmador de archivos (AWS6) se llaman por la distribución de CloudFront de PostgREST, `<DATA_URL>/functions/v1/<nombre>`, y toda la distribución queda detrás de AWS WAF ([edge-protection.ts](../infra/src/stacks/edge-protection.ts), [release.md §7.12](release.md#712-ruta-de-funciones-y-aws-waf-aws15)). Producción sigue en Supabase. Lo que se revisó:

- **Las function URL no se pueden usar sin pasar por WAF.** WAF no se asocia a una function URL, así que CloudFront agrega a cada petición un secreto generado por Secrets Manager (`x-transport-origin`). La Lambda lo compara en tiempo constante antes de llamar al handler y responde 403 si falta, no coincide o no lo pudo leer (falla cerrada). El valor no está en el template (referencia dinámica que resuelve CloudFormation), no llega al handler y no se registra. Lo puede leer quien tenga `cloudfront:GetDistributionConfig` o `secretsmanager:GetSecretValue` en la cuenta.
- **No se usó OAC** porque reemplaza el `Authorization` del usuario con la firma de CloudFront y, en POST, exige que el cliente mande el SHA-256 del cuerpo; las URL siguen sin IAM y cada handler revisa el token como antes.
- **La dirección del cliente no se puede falsificar.** Una CloudFront Function escribe `event.viewer.ip` en `x-transport-viewer-ip`, encima de lo que mande el cliente, y la Lambda solo la usa con el secreto válido; si no, usa la IP de origen. Los encabezados `cf-connecting-ip`, `x-forwarded-for`, `x-real-ip` y `forwarded` del cliente se siguen borrando.
- **El token solo va al API.** El `fetch` de `supabase-js` en AWS pone el token de Cognito solo en peticiones a `DATA_URL`, que ahora incluye `/functions/v1`. En la web, los componentes del navegador que llaman funciones (CFDI y trazo de ruta) ya no reciben el token: pasan por el servidor de la web (AWS20, abajo).
- **Límites.** Por IP y sesión, por IP sola y uno más bajo para las funciones; reglas administradas de reputación de IP, entradas maliciosas conocidas y el conjunto común. Los límites por usuario de la base (`consume_rate_limit`) siguen igual. Una sesión inventada en cada petición no evita el límite por IP sola.
- **Logs.** WAF no guarda logs completos (las peticiones llevan el token y filtros con datos personales); quedan las métricas y las muestras de WAF, que AWS guarda unas horas.
- **Concurrencia reservada** por función, lista pero sin aplicar hasta que se suba la cuota de Lambda de las cuentas (hoy 10).

Pendiente: rotar el secreto de origen (hay que rotarlo y redesplegar `TransportApi` juntos), WAF para la web en Amplify (tiene su propio firewall) y revisar con el ensayo que las reglas no bloqueen tráfico legítimo.

## Archivos y funciones desde el navegador (AWS20)

Con Cognito el token está en una cookie httpOnly, así que el navegador le pide al servidor de la web lo que necesita sesión. Son dos rutas, cerradas (404) mientras el backend correspondiente sea Supabase:

- **`POST /api/archivos`** ([route.ts](../apps/web/src/app/api/archivos/route.ts)) firma o confirma una subida. Solo acepta los buckets `chat`, `documents` y `trip-documents`, con la forma de ruta, los tipos y el tamaño de cada uno. No firma descargas. El navegador recibe la URL de ese `PUT` y sus encabezados. Si el usuario puede subir ahí lo decide Postgres (RLS) con su token, como en AWS6.
- **`POST /api/funciones`** ([route.ts](../apps/web/src/app/api/funciones/route.ts)) llama a `trip-route-path`, `validate-carrier-cfdi` o `issue-client-cfdi`, cada una con el cuerpo exacto de su pantalla. Otro nombre u otro campo da 400. La dirección de destino sale de `DATA_URL`, nunca de la petición.
- **CSRF.** Las cookies son `SameSite=Lax`. Además la ruta exige `Content-Type: application/json` (un formulario no lo puede mandar) y `Sec-Fetch-Site: same-origin`; en navegadores que no mandan ese encabezado, un `Origin` igual al host público. Sin ninguno de los dos, 403.
- **El token no sale del servidor en estas rutas** (prueba en `archivos/route.test.ts`). Las respuestas llevan `no-store`. Las rutas pasan por `proxy.ts`, así que los límites de sesión de D46 y la contraseña de staging también aplican.
- **Una sesión vencida no parece un éxito.** El navegador trata la redirección a `/login` como error, así que nunca toma esa página como una confirmación.
- **`redeem-invitation` no pasa por el servidor.** No lleva sesión y su límite cuenta la dirección del visitante; por el servidor todos compartirían una.

El tiempo real sigue entregando el token de acceso al navegador (AWS10, abajo).

## Tiempo real en AWS (AppSync Events, AWS10)

El API de AppSync Events ([realtime-stack.ts](../infra/src/stacks/realtime-stack.ts), [release.md §7.10](release.md#710-tiempo-real-con-appsync-events-aws10)) queda listo en staging; producción sigue con Supabase Realtime. Lo que se revisó:

- **Nadie se suscribe a lo ajeno.** La conexión y cada suscripción pasan por una Lambda autorizadora que no tiene reglas propias: llama a `realtime_channel_allowed` por PostgREST con el token del usuario. PostgREST valida el token y la función es `security invoker`, así que contestan las mismas políticas RLS que hoy filtran `postgres_changes`. Solo un `true` literal autoriza; un error, un 401 o un tiempo de espera niegan. Probado con la base de demo en `supabase/seed-tests/realtime_channels.test.sql` (otro usuario, otra empresa, transportista competidor, cliente de una carga intermediada, coordinador de otra unidad de negocio, admin con `aal2`, sin token, comodines).
- **Sin comodines ni canales inventados.** El autorizador rechaza antes de preguntar todo lo que no sea una de las rutas conocidas con uuid en minúsculas (`/chat/*` incluido), y AppSync rechaza tokens que no tengan forma de JWT antes de llamarlo. Nadie puede publicar con token de usuario: publicar solo se permite con IAM, y solo el rol de la Lambda publicadora tiene `appsync:EventPublish`, en los tres namespaces. No hay API key.
- **Los avisos no llevan datos.** Postgres publica `{"table": "..."}` y nada de la fila; el cliente vuelve a leer por PostgREST. Una suscripción que siga abierta después de perder el acceso solo vería que algo cambió, nunca qué. Los clientes se reconectan antes de una hora y el caché del autorizador dura 60 segundos como máximo, sin pasar del vencimiento del token.
- **Un transportista no ve cuándo ofertan los demás.** Las ofertas de toda una carga (`offers-load`) son solo del cliente (no en intermediadas), del admin y de Logística en intermediadas; el transportista sigue `offers-carrier` con su propia empresa.
- **La base invoca solo sus funciones.** El rol asociado al cluster (el de AWS9) suma solo `lambda:InvokeFunction` sobre `transport-<entorno>-db-*`, y la política del endpoint de Lambda lo mismo; lo asume solo RDS de esta cuenta y la salida del security group de la base sigue siendo 443 hacia los endpoints. `app_realtime` no es accesible para ningún rol de la API; solo los triggers publican, y una invocación que falla no deshace el cambio.
- **Logs.** El autorizador y la publicadora registran la operación y el resultado, nunca el token ni el canal (nombra usuarios y conversaciones). El aviso de Postgres solo lleva el código de error.
- **En la web el token de acceso llega al navegador.** Para abrir el WebSocket, el navegador necesita el token de acceso de Cognito, así que una server action (`realtimeAccessToken`) se lo da cuando los datos están en AWS. Es el token de una hora que la app móvil ya tiene en memoria; el refresh token sigue solo en su cookie httpOnly. Esto cambia lo que decía AWS8 ("el token solo lo usan el servidor y `proxy.ts`").


## Web en Amplify (AWS16)

- **Staging pide contraseña.** `proxy.ts` responde 401 antes de leer la sesión o consultar datos, en todas las rutas salvo `/_next/static`, `/_next/image` y `favicon.ico`. Antes el proxy también se saltaba lo que terminara en `.png`, `.svg` y parecidos: una ruta dinámica como `/viaje/x.png` habría pasado sin contraseña y sin los límites de sesión de D46. La web no tiene carpeta pública, así que la excepción se quitó para todos los entornos.
- **La contraseña no se lee en ningún lado del despliegue.** El job la genera (128 bits), la enmascara, la pasa por la entrada estándar o por un archivo que solo él lee, y la escribe en Amplify (variable secreta) y en Secrets Manager. Cambia en cada despliegue. La comparación es de hashes SHA-256 en tiempo constante.
- **No reemplaza nada.** Es una puerta más: el acceso de la plataforma y RLS siguen decidiendo qué ve cada cuenta. Los despliegues de staging anteriores a AWS16 siguen abiertos en su propia dirección (runbook-corte-aws.md §9).
- **La copia de datos reales a staging se detiene** si la web de staging no responde 401 sin contraseña, o si alguna dirección de la app (cada entorno y cada despliegue, también los viejos) no está cerrada (AWS23, `scripts/amplify-web-closed.sh`). Lo que no responde o responde otra cosa cuenta como abierto. La revisión va antes de leer el origen y su sesión de AWS solo llega a ese paso.
- **Producción solo a mano.** Un push nunca elige `production`; la cuenta de cada entorno está escrita en el workflow y se compara con la variable, el rol y la identidad de las credenciales. La compilación, que corre código de dependencias, no recibe las credenciales de AWS ni con qué pedir un token OIDC.
- **Orígenes exactos.** La llave de mapas y el CORS de S3 de cada cuenta aceptan solo su web, sin comodines de `amplify.app`.

## Credencial de servicio de PostgREST (AWS13)

Las Lambdas firman tokens `service_role` cortos con una llave de KMS ([release.md §7.13](release.md#713-credencial-de-servicio-para-postgrest-aws13)). Lo que se revisó:

- **La llave privada no sale de KMS.** No hay secreto que copiar ni que rotar a mano, y cada firma queda en CloudTrail. La política de la llave niega `kms:Sign` a cualquier principal sin la etiqueta `transport-service-token = sign`, aunque su IAM lo permita (un administrador, el rol de despliegue, otra Lambda), y cualquier algoritmo que no sea RS256. La prueba de humo de staging confirma que el rol de despliegue recibe `AccessDenied`.
- **Solo nueve roles firman.** Las 8 Lambdas de AWS9 y `storage-signer`, con `kms:Sign` sobre la llave de firma y la condición del algoritmo; ningún rol de la app tiene `*`, `kms:*` ni `kms:Sign*` (prueba de aserciones sobre toda la app). La web y la app no reciben la llave, su ARN ni un token: no hay variable, parámetro, RPC ni respuesta que los lleve.
- **El token dice para qué es y dura poco.** `iss`, `aud`, `token_use`, `role` y 10 minutos de vida. PostgREST revisa firma, vencimiento y `aud` (`PGRST_JWT_AUD`); `auth.check_request()` exige el resto, incluida la audiencia (PostgREST la deja pasar si falta) y un máximo de 15 minutos entre `iat` y `exp`. Un token con cualquiera de esas marcas y no todas se rechaza, así que un token de Cognito no puede pedir `service_role` y uno de servicio no puede tener usuario. Probado contra PostgREST real en CI (`infra/postgrest/test.sh`) y en pgTAP.
- **Firma ajena.** PostgREST elige la llave por `kid`; un token firmado con otra llave, con el `kid` real o sin `kid`, da 401 (CI y prueba de humo). Un token sin firma (`alg: none`) también.
- **El token no sale de la función.** Solo se manda a la URL del parámetro `/transport/api/url`, que escribe CDK; el nombre del parámetro y `SERVICE_TOKEN_KEY_ARN` son variables de CDK que un secreto no puede reemplazar, y el rol solo puede leer ese parámetro. Si KMS falla, el log guarda el nombre del error, nunca el mensaje. Las funciones con URL y `storage-signer` rechazan con 401 un token de servicio que llegue como credencial de un usuario, así que uno filtrado no se puede reusar por ellas.
- **Límite conocido.** PostgREST no le dice a Postgres qué llave firmó, así que quien pueda firmar con la llave de servicio también podría armar un token de usuario. Esos mismos roles ya tienen `service_role`, que puede más, así que no les da poder nuevo; la protección es que solo ellos pueden firmar.
- **Rotación** con `SERVICE_TOKEN_KEYS` en tres despliegues, sin cortar el servicio (release.md §7.13).

## Sesión de Cognito en las funciones (AWS21)

`trip-route-path`, `shared-document-url`, `validate-carrier-cfdi` e `issue-client-cfdi` actúan con la credencial de servicio en nombre de un usuario. En AWS lo identifican con [cognito-caller.ts](../infra/functions/edge/cognito-caller.ts) en lugar de `/auth/v1/user` ([README](../infra/functions/edge/README.md#quién-llama-la-sesión-de-cognito-aws21)). Producción sigue en Supabase y sus Edge Functions preguntan a Auth como antes. Lo que se revisó:

- **Un solo verificador, con la librería de AWS** (`aws-jwt-verify`). Pruebas con llaves generadas en cada corrida: firma de otra llave con nuestro `kid`, contenido cambiado, `alg: none`, HS256 con la llave pública como secreto, `kid` desconocido o ausente, token vencido o sin vencimiento, otro grupo de usuarios, otro `client_id`, token de ID, token de servicio, `role` distinto de `authenticated` y `app_user_id` ausente o que no es uuid. Todos son 401 y ninguno llega a PostgREST ni a S3.
- **Una sesión cerrada deja de servir.** La firma no dice si la sesión sigue viva, así que además se pregunta a Cognito (`GetUser` con el token del usuario). Rechaza sesiones cerradas y cuentas deshabilitadas o borradas. PostgREST no pregunta: ahí un token revocado dura hasta su hora, igual que en Supabase.
- **Falla cerrado.** Con los datos en AWS el handler siempre recibe el verificador; sin la configuración de Cognito no acepta a nadie, y nunca cae a `/auth/v1/user`. Una caída de Cognito es 502, no 401 ni un usuario.
- **Nadie elige el grupo de usuarios.** El id y los app clients los pone CDK desde `TransportAuth` y un secreto no los puede reemplazar. El emisor y la dirección del JWKS salen de ese id, nunca del token.
- **Los permisos no cambiaron de lugar.** El rol, `aal2` (`is_admin()` con el token del usuario) y la empresa suspendida los decide Postgres en las mismas RPC. El id que recibe la RPC de servicio sale del token verificado, no del cuerpo.
- **Sin permisos de IAM nuevos** (`GetUser` no usa IAM) y sin tokens en los errores ni en los logs (prueba).

## App con backend en AWS y versión mínima (AWS17)

- **Una RPC más para `anon`.** `mobile_app_requirements` se suma a la lista cerrada de funciones `security definer` que ejecuta `anon` (suites 00 y 18). Es pública a propósito: una versión bloqueada puede no tener sesión. Solo acepta `ios` o `android` y devuelve dos ajustes `mobile.*` de esa plataforma. `anon` sigue sin permisos sobre `platform_settings` (suite 95). En AWS pasa por los límites de WAF.
- **Solo el admin con segundo factor la cambia**, por `admin_set_platform_setting`, con auditoría. Una versión mínima equivocada deja a todos fuera de la app: la pantalla del admin lo advierte y "Quitar" lo deshace.
- **El botón solo abre tiendas.** El enlace se valida en Postgres, en la web y en la app: https y `apps.apple.com`, `testflight.apple.com`, `play.google.com` o `expo.dev`. Una cuenta de admin robada no puede mandar a los operadores a otro sitio.
- **No es una barrera de seguridad.** La versión la dice la propia app, así que quien la modifique se la salta. La autorización sigue en Postgres. Si la consulta falla, la app abre.
- **El workflow de la app separa credenciales.** El job con OIDC no tiene `EXPO_TOKEN`, no baja el repo y su sesión solo lee tres parámetros de SSM. El job con `EXPO_TOKEN` no tiene `id-token`. `eas-env.ts` rechaza lo que no tenga la forma de un valor público y no lo imprime, para que un secreto mal puesto no acabe compilado en la app.
- **Sin llave nueva en la app por el backend.** Con `EXPO_PUBLIC_MAPS_PROVIDER=aws` tampoco lleva las de Google. La del mapa de Android (X11) va aparte.

## Invitaciones con Cognito (AWS22)

Con los datos en AWS, `redeem-invitation` crea las cuentas de los operadores en Cognito ([cognito-redeem.ts](../supabase/functions/redeem-invitation/cognito-redeem.ts), [cognito-accounts.ts](../infra/functions/edge/cognito-accounts.ts), [10_cognito_invitations.sql](../infra/postgres/compat/10_cognito_invitations.sql)). En Supabase todo sigue como antes. Los coordinadores se registran con su correo (AWS12) y aceptan el enlace con su sesión, sin pasar por esta función. Lo que se revisó:

- **Orden de las escrituras.** La función crea la cuenta en Cognito, le pone la contraseña y al final hace una sola transacción en Postgres (cuenta, perfil, operador y enlace usado). Si algo falla antes de ese commit, borra la cuenta de Cognito y el enlace sigue sirviendo. Si se pierde la respuesta del commit, `cancel_cognito_operator_service` espera a la transacción en curso y dice si quedó.
- **Un canje que llega tarde no entra.** Cada intento lleva un ticket de un solo uso (G2) que `handle_new_user` consume dentro de la transacción. Cancelar el intento borra solo su ticket (sale del id de su cuenta), nunca el de otro intento con el mismo teléfono.
- **Cuentas a medias.** Si la Lambda se cae antes del commit, queda en Cognito una cuenta sin fila en Postgres, que no puede leer nada. El siguiente intento con ese teléfono la borra cuando tiene más de 2 minutos (la Lambda vive 60 segundos como máximo). Nunca borra una cuenta que Postgres conoce, y borra por el nombre interno de Cognito, que no se reutiliza.
- **Dos canjes a la vez.** El correo sintético del teléfono es único en Cognito y el enlace se bloquea en Postgres: gana uno y el otro no deja nada. Probado con dos sesiones en `infra/postgres/tests/cognito-invitations-concurrency.test.sql`.
- **Teléfonos que ya tienen cuenta.** Se rechazan si un operador entra con él, si otra cuenta lo confirmó por SMS o si la cuenta sigue solo en Supabase. Esto último lo revisa *Pre sign-up*, así que la función no lee las llaves de Supabase. El mensaje dice que el teléfono ya tiene cuenta, igual que hoy, y solo lo ve quien trae un enlace válido. Si Supabase no responde, no se crea nada.
- **Nadie aparta un teléfono.** *Pre sign-up* rechaza los registros públicos con un correo `@tel.transport.invalid`. Antes cualquiera podía registrar en Cognito el de otro teléfono y bloquear a ese operador.
- **Restablecer acceso.** El enlace se usa primero; si Cognito no guarda la contraseña, se devuelve (solo si se usó hace menos de 5 minutos y no hay uno más nuevo). Un operador que seguía solo en Supabase pasa a Cognito con su mismo id. Solo se toca la cuenta cuyo `app_user_id` es el del operador del enlace. Al terminar se cierran sus sesiones.
- **Permisos.** Solo el rol de `redeem-invitation` tiene `AdminCreateUser`, `AdminGetUser`, `AdminSetUserPassword`, `AdminUserGlobalSignOut`, `AdminDeleteUser` y `ListUsers` (X7), sobre el ARN de nuestro grupo (prueba de aserciones). Cognito no permite acotar esas acciones a ciertos usuarios, así que quien controle esta Lambda puede cambiar la contraseña de cualquier cuenta del grupo. En Supabase la misma función tiene la llave service role, que puede más.
- **Las cinco RPC nuevas** son solo de `service_role`, lo revisan también en el token y existen solo en AWS (suite 18).
- **Límites.** Siguen los de antes por dirección y por enlace, y el navegador llama a la función directo para que cuente la dirección del visitante. Los logs no llevan teléfono, correo, contraseña ni token (prueba).

## Teléfono con el que entra un operador (X7)

Un operador sin correo entra con su teléfono: su cuenta tiene un correo sintético que sale del número (D15-E1). Cuando confirma otro número por SMS, ese correo cambia también ([20261222000000_operator_phone_login.sql](../supabase/migrations/20261222000000_operator_phone_login.sql), [phone-login.ts](../infra/src/lambda/auth/phone-login.ts), [11_phone_login.sql](../infra/postgres/compat/11_phone_login.sql)). Lo que se revisó:

- **Por dónde cambia un teléfono.** Solo el propio operador cambia `profiles.phone` (la pantalla del código, "Completa tu teléfono" o la API con su sesión), y eso nunca cambia con qué entra. `operators.phone`, el de la ficha, es un dato de contacto. El acceso cambia únicamente al confirmar el código. Con `auth.phone_verification` apagado, como está hoy producción, nadie pide el código y el acceso no cambia.
- **En Supabase es una sola escritura.** El trigger `rename_phone_login` cambia el correo en el mismo `UPDATE` con el que Auth confirma el teléfono. O pasan las dos cosas o ninguna. Las versiones de la app ya instaladas también lo reciben, porque no llaman a nada nuevo.
- **La prueba la pone Auth.** El número nuevo tiene que ser el que estaba pendiente y tener un código emitido. Un teléfono escrito con la API de administración, o en un proyecto con la confirmación apagada, no cambia el acceso. Un correo real nunca se toca.
- **Número en uso.** Si otra cuenta entra con él, la confirmación se deshace completa y el operador sigue con su número. Dos intentos a la vez los resuelve el índice único de `auth.users.email`. `phone_login_taken()` dice el motivo solo a quien ya pidió un código para ese número, así que no sirve para buscar teléfonos.
- **Número reciclado.** El anterior queda libre también en `auth.identities`, y otro operador puede registrarse con él.
- **En Cognito lo hace el trigger del token.** Con el teléfono que Cognito marca como verificado, *Pre token generation* cambia el correo de la cuenta con una sola llamada. Hasta esa llamada sirve el número anterior y desde ahí el nuevo. Si falla, el token sale igual y el siguiente lo vuelve a intentar. `cognito_sync_account` lleva el correo a Postgres con la siguiente sesión, y no acepta un token anterior al del último cambio: otro dispositivo puede tener uno de hasta una hora y no debe regresar el número viejo.
- **Cuentas que siguen en Supabase.** Antes de cambiar el correo se busca el número en Supabase; si lo tiene otra cuenta, o Supabase no responde, no se cambia. La cuenta que cambió queda marcada con su id en `preferred_username`, que ninguna app puede escribir. Con esa marca, *Migrate user* no revive el número anterior y *Pre sign-up* deja que lo use un operador nuevo.
- **Al migrar una cuenta.** El teléfono de un operador sin correo pasa a Cognito como verificado solo si coincide con el de su acceso. Si no coincide, Supabase lo dio por confirmado sin código y no sirve de prueba.
- **Sesiones.** Las abiertas siguen; es la misma cuenta y la misma contraseña.
- **Copia de datos.** Copia `auth.users` con el correo que tenga en ese momento y une por id, así que no hay que hacer nada.
- **Permisos nuevos.** *Pre token generation* puede `AdminUpdateUserAttributes` y leer el secreto de Supabase. Los tres triggers y `redeem-invitation` pueden `ListUsers`. Todo sobre el ARN de nuestro grupo (prueba de aserciones).

Límites:

- Si una cuenta entró a Cognito antes de la copia definitiva y después cambia su teléfono en Supabase, Cognito no se entera: su número anterior sigue sirviendo ahí y el nuevo crearía una segunda cuenta de Cognito con el mismo id. Antes del corte hay que revisar que en el grupo de producción no haya operadores.
- La búsqueda en Supabase es por el correo sintético. Si el número lo confirmó por SMS una cuenta con correo real que todavía no entra a Cognito, el operador pasa a entrar con él, pero Postgres no lo toma como confirmado: la pantalla le dice que otra cuenta ya lo confirmó y le pide otro. Antes de X7 ese choque impedía iniciar sesión.
- La marca se busca con `ListUsers`. AWS no garantiza que aparezca al instante, así que alguien que entre con el número anterior y la contraseña correcta justo después del cambio podría recrear ese acceso, mientras Supabase siga encendido.
- Después de vaciar el secreto de Supabase ya no se puede ver si el número es de un operador que nunca entró a Cognito. En ese caso el cambio se hace en Cognito y `auth.users` conserva el correo anterior.
- `AUTH_BACKEND=cognito` con los datos en Supabase no confirma teléfonos en Postgres (ya era así desde AWS7).

## Viajes de Logística (L7, L-D1, L-D3, L-D8)

Migraciones `20261229000000` y `20261229000100`, suite 102, la 83, la 18 y la matriz. Revierte, solo para Logística y solo en viajes de cargas intermediadas, lo que W2 cerró.

- **Lectura:** el principal (`is_logistics()`) y el empleado con `trips.view` leen el viaje, sus eventos, evidencias, incidencias, posiciones, documentos y archivos (`logistics_reads_trip`, `can_see_trip`). Los viajes de cargas directas siguen siendo del admin. Sin `aal2`, empleado desactivado o sin la clave: nada.
- **Listas y detalle por RPC** (`logistics_trips`, `logistics_trip_map`, `logistics_trip_detail`, `logistics_incidents`): solo nombres de las dos empresas, unidad y operador; nunca precios ni documentos de empresa. `costs_registered` es un booleano.
- **Cancelar** (`logistics_cancel_trip`, `trips.cancel` o el principal): solo antes de `in_transit`, con motivo; el lado registrado es `admin` (la plataforma) y el actor queda en la línea de tiempo y en `audit_log`.
- **Chat (L-D8):** se lee solo el chat `trip` (nunca el interno del transportista ni una negociación) con `trips.chats`; se escribe solo con una incidencia abierta (`logistics_post_trip_message`, auditado). El cliente y el transportista ven un aviso permanente (`trip_chat_supervised`) y el aviso de privacidad lo dice (borrador; la revisión legal es de JP). `TERMS_VERSION` no se subió: subirla obliga a todas las cuentas a aceptar de nuevo y se decide con el texto legal revisado.
- **Avisos:** `trip_confirmed_logistics` e `incident_reported` van al principal y a los empleados con `trips.view`, no a quien hizo la acción.

## Demo y matriz de permisos de Logística (L14)

Sin migraciones. Cierra la ola L con la prueba de todo el modelo, empleado por empleado (`supabase/seed-tests/security_matrix.test.sql`, `e2e/tests/logistics-demo.spec.ts`).

- **Matriz de la base.** Un empleado de prueba tiene, una corrida a la vez, cada clave sola, las dieciséis, ninguna, las dieciséis ya desactivado y las dieciséis con una sesión `aal1`. Cada sonda (una RPC de lectura o una tabla que debe mostrar filas) dice qué claves la abren; la respuesta del empleado debe ser exactamente esa. Una clave nueva en `logistics_permission_keys` entra sola a la corrida: si abriera algo que el plan no dice, la prueba falla. El principal es el oráculo de lo suyo.
- **Lo que ninguna clave abre.** Equipo y el margen mínimo (`logistics_team`, `logistics_min_margin`), y las tablas de cargas, precios al cliente, ofertas, libro del flete y aprobaciones de margen: el empleado entra a lo intermediado solo por las RPC de su pestaña, nunca por las tablas.
- **Sin segundo factor, desactivado o sin clave:** nada, aunque el token siga vigente (`has_logistics_permission` lee `active` en vivo y exige `aal2`).
- **Recorrido completo (E2E).** El cliente envía una carga, Logística recibe el aviso y cotiza, el cliente acepta, el transportista oferta, Logística negocia y contrata, el coordinador asigna, el operador carga y entrega con fotos, Logística sigue el viaje y Finanzas da ingreso, costo y margen. En el camino el cliente nunca lee ofertas ni la tarifa, el transportista nunca el precio al cliente, y ninguno de los dos llama una RPC de Logística.
- **Empleados en la web.** Cuatro perfiles (cargas, viajes, directorio, sin permisos) abren exactamente sus pestañas; el servidor lleva al resto de las rutas a otra pantalla (o al aviso de "sin acceso"), el margen es una cifra solo con `margin.view` y desactivar a alguien corta sus RPC de inmediato.
- **Pasos para Mateo:** ninguno en el panel.

## Directorio y cola de verificación sin topes (M2, L-D1, L-D4, L-D5)

Migración `20261231001200_logistics_directory_pagination.sql`, suite 111 (`supabase/tests/database/111_logistics_directory_pagination.test.sql`), la 18 y la matriz. La ficha de una empresa cortaba en 200 unidades y 300 documentos, y la cola de verificación en 300 documentos y 300 empresas. Estas funciones leen el resto, una página a la vez. No abren ninguna tabla, no cambian ninguna política y devuelven las mismas columnas que las funciones anteriores (matriz §1.2 del plan de Logística).

| Función | Quién | Qué devuelve |
| --- | --- | --- |
| `logistics_directory_company_summary(p_company_id)` | principal o `directory.view`, `aal2` | la ficha sin unidades ni documentos (mismas llaves que `logistics_directory_company`) |
| `logistics_directory_company_vehicles(p_company_id, p_limit, p_offset)` | igual | una página de la flota, por placas e `id` |
| `logistics_directory_company_documents(p_company_id, p_limit, p_offset)` | igual | una página de documentos sin archivos, por dueño, requisito, el más nuevo primero e `id` |
| `logistics_verification_queue_documents(p_limit, p_offset)` | principal o `directory.verify`, `aal2` | una página de documentos por revisar |
| `logistics_verification_queue_companies(p_limit, p_offset)` | igual | una página de empresas en revisión |

- **Límites.** `p_limit` de 1 a 100 y `p_offset` de 0 en adelante; fuera de eso responden `22023`. No se recorta en silencio, para que el número de página nunca mienta. La web pide 25 por página en la ficha y 50 en la cola.
- **Orden de la cola.** La base pagina por el grupo que ya usaba el tope (RFC mal formado o en lista del SAT primero, luego lo que no se pudo validar, luego el resto), después por antigüedad y `id`. La web ordena cada página con todas las señales (`checkWeight`), incluida la del QR, que solo puede leer el servidor de la web. El orden es exacto dentro de la página y por grupo entre páginas. No cambia qué documentos aparecen ni quién los ve.
- **Bitácora (L-D4).** Ver una ficha o la cola es una fila de `directory_views`, no una por página. Todas las funciones pasan por `logistics_directory_record_view`, que escribe la fila salvo que la misma persona ya tenga una para la misma empresa (o para la cola) en los últimos 10 minutos; un cerrojo consultivo evita que dos llamadas paralelas de la misma carga escriban dos. Una página abierta directo desde un enlace también queda registrada. Pasados los 10 minutos, otra lectura es otra fila.
- **Lo que no cambia.** `logistics_directory_company` y `logistics_verification_queue` siguen igual (la primera arma su encabezado con la misma función interna que el resumen) y escriben su fila en cada llamada; la web ya no las usa. El dinero (facturado y pendiente) sigue siendo nulo para un empleado.
- **Internas** (sin permiso para nadie): `logistics_directory_record_view` y `logistics_directory_company_summary_json`.
- **Revertir:** `drop function` de las cinco funciones públicas y de las dos internas, y volver a crear `logistics_directory_company` con el cuerpo de `20261230000200_logistics_directory.sql`. La web de esta versión necesita las funciones nuevas; revierte primero la web.

## Expediente del revisor sin tope (M2b, L-D1, L-D4, L-D5)

Migración `20261231001300_logistics_verification_file_pagination.sql`, suite 112 (`supabase/tests/database/112_logistics_verification_file_pagination.test.sql`), la 18 y la matriz. El expediente de una empresa para quien verifica (`logistics_verification_company`) devolvía como máximo 300 documentos. Esta función lee todos, una página a la vez. No abre ninguna tabla, no cambia ninguna política y devuelve las mismas columnas que los documentos de ese expediente.

| Función | Quién | Qué devuelve |
| --- | --- | --- |
| `logistics_verification_company_documents(p_company_id, p_limit, p_offset, p_document_id)` | principal o `directory.verify`, `aal2` (`logistics_can_verify`) | una página de los documentos de la empresa, los pendientes primero, y el total |

- **Orden.** Pendientes de revisión primero, luego dueño, requisito y el más nuevo primero, con `id` de desempate. Es el orden que la ficha ya mostraba, así que una página nunca repite ni salta un documento.
- **Documento objetivo.** Con `p_document_id` la función reemplaza `p_offset` por el inicio de la página que lo contiene y devuelve el `offset` que usó. La posición se calcula solo entre los documentos de esa empresa: el `id` de otra empresa, o uno que no existe, no se distingue de uno ausente (`target_found` en falso, se usa `p_offset`) y no revela nada. La posición y las filas de la página salen de una sola consulta, así que un cambio de otro revisor a mitad de la llamada no las desfasa.
- **Límites.** `p_limit` de 1 a 100 y `p_offset` de 0 en adelante; fuera de eso responde `22023`. Una empresa que no existe responde `P0002`. La web pide 25 por página.
- **Bitácora (L-D4).** Registra la misma vista que la función anterior (`verification_company`), una fila de `directory_views` por persona, empresa y 10 minutos, con `logistics_directory_record_view` (M2). La función anterior sigue escribiendo su fila en cada llamada, y como la web aún la usa para la empresa, el SAT y el historial, una carga de la ficha deja una fila.
- **Lo que no cambia.** `logistics_verification_company` sigue igual y todavía devuelve sus primeros 300 documentos, que la web ya no muestra.
- **Revertir:** `drop function public.logistics_verification_company_documents(uuid, integer, integer, uuid)`. La web de esta versión necesita la función; revierte primero la web.

## Constancia comprobada con el SAT (M3, M-D3)

Migración `20270114000000_csf_check.sql`, Edge Function `check-csf`, suite 139 (`supabase/tests/database/139_csf_check.test.sql`), la 18, la 68 y la matriz. El interruptor `verification.csf_check` nace apagado: sin él no se lee ningún archivo ni se consulta al SAT.

| Amenaza | Qué la frena |
| --- | --- |
| Quien sube el documento manda la URL de otra constancia | La URL que mandó no se usa. El servidor lee el QR del archivo guardado |
| El QR del archivo apunta a otro sitio (SSRF) | Del QR solo se toman el idCIF y el RFC, con formato estricto, y la dirección se arma de nuevo con el servidor y la ruta fijos del validador. Las redirecciones se siguen a mano, 3 como máximo, solo por `https` dentro de `sat.gob.mx` y sin otro puerto ni credenciales |
| Un archivo hecho para agotar la función | 5 MB, 4 páginas leídas (20 como máximo), 9 millones de pixeles por imagen y 20 s; un PNG o un PDF que se infla más de eso se corta. Un archivo que la tumba se intenta 3 veces y se queda en la cola |
| Un QR verdadero pegado en una constancia alterada | Se compara el RFC, el nombre, el régimen de capital y el idCIF impresos con lo que contesta el SAT. Una foto o un escaneo no trae texto que leer: queda "Coincide en parte" y la revisa una persona |
| El texto que lee el servidor no es el que se ve en la página | `visible.ts` recorre lo que dibuja la página. Con texto invisible, transparente, del color del fondo, diminuto, fuera de la página o tapado, con una nota encima, otro QR o más de 4 páginas, el resultado es "Coincide en parte" y no se aprueba |
| Volver a subir el archivo que una persona rechazó o regresó | `csf_needs_person`: después de un rechazo, una corrección pedida o una reversión, las siguientes constancias de esa empresa las aprueba una persona, hasta que alguien apruebe una |
| La empresa cambia su RFC o su nombre después de la aprobación | Mientras la empresa no esté aprobada, el trigger `companies_undo_automatic_approval` regresa la constancia a revisión y se comprueba con los datos nuevos |
| Un nombre registrado con letras de otro alfabeto o caracteres que no se ven | No coincide con ningún contribuyente |
| Una constancia vieja | Se lee la fecha de emisión. Sin fecha, con una futura o de más de 3 meses, no se aprueba |
| Una constancia real de otra empresa | El RFC del QR, el del SAT y el impreso deben ser el de la empresa registrada |
| La empresa cambia su RFC o su nombre mientras se comprueba | La comprobación guarda los que usó y `finish_csf_check_service` los compara otra vez con el documento bloqueado |
| Dos ejecuciones a la vez, o una atrasada | Cada reclamo tiene su token; con uno viejo no se escribe nada |
| Alguien llama a la función o a sus RPC | La función pide `x-dispatch-secret` y falla cerrada. Las RPC son solo del rol de servicio |

- **Quién decide.** La función solo informa. `finish_csf_check_service` aprueba dentro de Postgres si el interruptor está en `approve`, el requisito tiene `auto_review_eligible`, el documento sigue pendiente y vigente, el dígito del RFC pasa y `logistics_sat_state` da `clear`. Una lista del SAT sin cargar no cuenta como limpia.
- **Registro.** `verification_reviews` con `source = 'automatic'` y sin revisor, y `audit_log`.
- **Revertir.** `logistics_revert_automatic_approval` pide ser el principal o tener `directory.verify`, con `aal2`, y un motivo. El documento vuelve a la cola, el que había reemplazado vuelve a contar y no se comprueba de nuevo.
- **Aviso a la empresa.** La web y la app (Y4) leen el interruptor de `platform_settings` y muestran el aviso donde se envía la Constancia, solo si no está apagado. Si no se puede leer, no sale y el documento se envía igual.
- **Quién lo ve.** `document_source_checks` no tiene escritura directa. El admin lee sus columnas menos el token; Logística, solo por sus RPC. Las empresas no ven el resultado.
- **Qué sale de la plataforma.** El idCIF y el RFC del QR, hacia el SAT, en la misma dirección que abre un teléfono. La bitácora de la función no escribe RFC, nombres ni direcciones.
- **Riesgo conocido.** Quien altere el texto de un PDF conservando RFC, nombre e idCIF (por ejemplo, el domicilio) pasa: el domicilio no se compara. El filtro del texto oculto no ve una letra cuyo dibujo no corresponde a su código, ni un nombre trazado como dibujo junto al texto verdadero. El validador del SAT no pide sesión, así que la garantía es la de esa página. Una constancia verdadera prueba que el RFC existe y está activo; no prueba que quien la subió represente a esa empresa. Eso lo decide quien aprueba la empresa.

## Equipo del cliente (N8, N-D8)

Migraciones `20270104000000_client_employee_invitation_kind.sql` y `20270104000100_client_team.sql`, suite 132 (`supabase/tests/database/132_client_team.test.sql`), la 18 y la matriz (con un empleado de Aceros del Norte). La lista de permisos es una propuesta pendiente de confirmar con JP ([decisiones.md](decisiones.md)).

- **Quién es quién.** El empleado tiene el mismo rol que el principal (`shipper`); lo que cambia es su fila en `client_members` (`is_principal`, `active`) y sus claves en `client_permissions`. Hay un principal por empresa (índice único) y una restricción impide dejarlo inactivo. Las tres tablas tienen RLS y ninguna escritura directa: solo las RPC.
- **Dónde se decide.** `client_allows(perm)` y `auth_client_company_id(perms...)` leen la fila en vivo. Las políticas de lectura del cliente tienen una política restrictiva encima, y las RPC del cliente piden su clave. La web esconde lo que no abre, pero no decide nada.
- **Desactivar.** `auth_company_id()` deja de devolver empresa para esa cuenta, así que su token vigente ya no lee ni escribe; además se borran sus sesiones y sus permisos. Solo conserva la lectura de su propia fila, con la que la web muestra `/acceso-desactivado`. Tampoco recibe avisos ni correos.
- **Delegar.** Quien tiene `team.manage` da solo claves que tiene, nunca `team.manage`, y no cambia su cuenta, la del principal ni la de otro que administre (`42501`). Una invitación vale lo que quien la hizo puede dar al momento de aceptarse; si ya no administra el equipo, el enlace no sirve.
- **El enlace.** Token de un solo uso, 7 días, guardado como hash. La cuenta del empleado se crea sin teléfono únicamente si sus metadatos traen el hash de un enlace vigente; eso no la une a la empresa. La une `accept_client_employee_invitation`, con el correo confirmado.
- **Precios.** `client_loads()` devuelve los precios en nulo a quien solo tiene permisos de viajes.
- **Historial.** `client_team_history` lee `audit_log` de la propia empresa y devuelve campos escogidos. Los renglones de cargas salen solo para quien tiene `loads.view`.

## Transferir la administración de una empresa cliente (N9, N-D8)

Migraciones `20270111000100_client_admin_transferred_kind.sql` y `20270111000200_transfer_admin.sql`, suite 136 (`supabase/tests/database/136_transfer_admin.test.sql`), la 18, la 131 y la matriz. Quién y cómo está en [decisiones.md](decisiones.md), pendiente de confirmar con JP.

| Función | Quién | Qué hace |
| --- | --- | --- |
| `transfer_client_administration(user)` | el principal de la empresa, con la contraseña escrita en los últimos 10 minutos y sin haberla cambiado en 7 días | mueve la administración; el anterior queda como empleado sin `team.manage` |
| `client_administration(company)` | principal de Logística o admin, `aal2` | las personas de la empresa, con su correo |
| `create_client_recovery_invitation(company, name)` | los mismos | un enlace de 72 horas, uno vivo por empresa, sin permisos |
| `recover_client_administration(company, user, expected, reason, identity, representation)` | los mismos | mueve la administración; el anterior queda desactivado y sin sesiones |

- **Nadie se nombra a sí mismo.** Ninguna función acepta a quien la llama como destino y un empleado, con cualquier permiso, recibe `42501`. El enlace de la plataforma tampoco nombra a nadie: después de que la persona se une hace falta la recuperación.
- **El correo no basta.** La base lee del token (`amr`) que la sesión se abrió con contraseña hace menos de 10 minutos. Una sesión abierta con un enlace o código del correo no sirve. Quien tiene el correo, o una sesión abierta, puede poner una contraseña nueva, así que cualquier cambio de contraseña detiene la transferencia 7 días (`client_members.password_changed_at`, que escribe un trigger en `auth.users`). Pedir el correo de recuperación sin usarlo no detiene nada.
- **Un principal, siempre.** `client_members_one_principal_idx` impide dos y el trigger diferido `client_members_keep_principal` impide cero mientras haya alguien activo (`23514`). Las dos funciones toman un candado por empresa y bloquean las filas. La recuperación recibe el principal que la persona tenía en pantalla y se detiene si ya cambió (`55000`).
- **Borrar a mano la cuenta del principal** falla si queda otra persona activa. Si no queda ninguna se permite, y la plataforma recupera la empresa con un enlace.
- **Mientras se recupera.** Quien entró por el enlace de la plataforma no puede ser limitado ni desactivado desde Equipo durante 7 días, porque la cuenta del principal puede estar en malas manos. La empresa ve ese enlace como pendiente y no lo puede revocar.
- **Enlaces.** Al transferir se revocan los pendientes del principal anterior y los de la plataforma; al recuperar, todos los de la empresa.
- **Límites conocidos.** Quien tiene el correo del principal puede entrar a la cuenta y usarla hasta que la plataforma la recupere; lo que no puede es quedarse con la administración en otra cuenta durante los primeros 7 días. Los demás empleados conservan sus permisos tras una recuperación. La comprobación de identidad la hace una persona: la base guarda quién la marcó y el motivo, no el documento. Con Cognito, que está apagado, la transferencia voluntaria no está disponible porque su token no trae `amr`.

## Corregir una carga antes de contratar (N10, N-D26 a N-D33)

Migraciones `20270115000000_load_changed_kind.sql` y `20270115000100_correct_load.sql`, suite 141 (`supabase/tests/database/141_correct_load.test.sql`), las carreras en la 58, la 18 y la matriz.

| Función | Quién | Qué hace |
| --- | --- | --- |
| `correct_load(load, payload, revision, target, accept_new_quote)` | el principal de la empresa cliente o un empleado con `loads.send` | cambia una carga enviada a Logística y no contratada; si el cambio es importante, retira el precio |
| `logistics_load_changes(load)` | el principal de Logística, un empleado con `loads.view` o un admin | el historial, con el precio al cliente y la tarifa que se retiraron |

- **El precio no pasa a otro trabajo.** La base compara la fila guardada con la nueva y decide qué cambio es importante; el cliente no lo declara. Con un precio cotizado o aceptado borra los dos precios, regresa la carga a `draft` y rechaza las ofertas pendientes en la misma transacción. Sin `accept_new_quote` responde `55000` y no guarda nada.
- **Carreras.** `load_client_prices.revision` sube con cada corrección. `admin_quote_brokered_load`, `approve_brokered_quote`, `reject_brokered_quote` y `correct_load` reciben la revisión que la persona leyó y rechazan otra (`55000`). `make_offer` y `admin_create_offer` reciben `published_at`. Todas bloquean primero la carga: si la oferta se acepta antes, la corrección falla porque la carga ya está contratada; si la corrección entra antes, la oferta ya está cerrada.
- **Quien no manda la versión** (una app sin actualizar) solo puede actuar sobre una carga que nunca se corrigió.
- **El que ya negociaba no conserva el acceso.** `negotiations.load_changed_at` marca la negociación de la carga anterior: deja de abrir la carga, sus sugerencias y sus enlaces hasta que la regla de N3 la vuelva a incluir y la empresa oferte otra vez. Los enlaces compartidos no abren una carga en `draft`.
- **Historial.** `load_changes` no da permisos a ningún rol de la API, porque guarda los precios de los dos lados. El aviso al transportista no dice qué cambió ni montos, y el de Logística no lleva precios.
- **Límite de uso.** 20 correcciones por minuto y persona.
- **Límites conocidos.** `update_load` sigue abierta para las cargas publicadas directo antes de N4; cierra las ofertas pendientes con un cambio importante, pero `make_offer` no detecta una pantalla vieja en ellas, y un cambio en su nota pública no se registra. Un empleado que no ve los precios puede guardar casetas estimadas mayores que el precio: la base no se lo dice, para no revelarlo, y Logística las ve en el historial.

## Cotización urgente (Q5, Q-D1 a Q-D4)

Migración `20270119000000_urgent_quote.sql`, suite 161 (`supabase/tests/database/161_urgent_quote.test.sql`), la 18, la 103 y la matriz.

| Función | Quién | Qué hace |
| --- | --- | --- |
| `request_urgent_quote(load)` | el principal de la empresa cliente dueña de la carga o un empleado con `loads.send` | marca como urgente la cotización que Logística todavía debe y le avisa |

- **Única escritura.** `load_client_prices` no da `insert` ni `update` a `authenticated` y ninguna función pasa el formulario a esas columnas. Cualquier otra cuenta recibe `42501`, igual que con una carga que no existe.
- **Solo mientras se debe un precio.** La carga en `draft` y la cotización en `requested` o `rejected`; si no, `55000`. Una restricción de la tabla impide que una carga cotizada quede marcada. Repetir la llamada no cambia la fecha ni avisa otra vez.
- **El transportista no se entera.** La marca está en `load_client_prices`, que ningún transportista lee, que no está en Realtime y que ninguna función del transportista devuelve. No está en `loads`, que sí leen.
- **Quién la ve.** La empresa cliente (`client_loads`), Logística (`logistics_loads`, principal o `loads.view`) y el administrador (`admin_brokered_loads`). El aviso va a las mismas personas que el de una carga nueva y no lleva montos ni quién la pidió.

## Correo de un empleado y datos de los compañeros (Y2, Y2-D1 a Y2-D7)

**Correo.** Sin cambios de base de datos: `lib/auth/email-change.ts`, la página `/confirmar-correo` y la plantilla `supabase/templates/email-change.html`.

- **Quién cambia el correo: Supabase Auth.** La web solo llama `updateUser({ email })` con la sesión de la persona y `verifyOtp` de tipo `email_change`. Con `double_confirm_changes` hacen falta los dos correos. En el proyecto alojado es _Secure email change_: tiene que estar activado ([release.md](release.md) §3.6).
- **La respuesta no depende de si el correo tiene cuenta.** Auth contesta `email_exists` cuando la tiene. La web responde antes de preguntarle (`after`), así que ni el texto ni la demora lo dicen, y no muestra el error. La solicitud pendiente sale de `user_metadata.email_change_request`, lo que la persona escribió, y no de `new_email`, que Auth guarda solo si el correo está libre. Lo que Auth rechace queda en los logs con su código, sin la dirección.
- **Lo que la web no puede tapar.** Quien pide el cambio nota que a su propio correo no llegó nada cuando la dirección ya tiene cuenta. Y con la llave pública y una sesión, la API de Auth contesta `email_exists` a cualquier cuenta. Ya era así antes de Y2 y Supabase no da forma de cambiarlo. Sin sesión no se puede preguntar.
- **La opción es de pantalla.** Auth acepta `updateUser({ email })` de cualquier cuenta que lo llame por API, con la misma doble confirmación. Tampoco es nuevo.
- **El enlace** no abre sesión: se confirma con un cliente sin cookies y la sesión que Auth crea al terminar se cierra en el momento. La página va con `no-referrer`, `no-store` y `noindex`, porque el token viaja en la dirección. Un enlace a `/auth/confirm` con `type=email_change` llega a la misma página.
- **Dónde más está el correo.** En ninguna tabla nuestra: Equipo, Directorio, Usuarios y el envío de avisos lo leen de `auth.users` en el momento. `companies.contact_email` es el contacto de la empresa y no se toca. El token de la sesión conserva el anterior hasta que se renueva; por eso la transferencia de la administración (N9) ahora lo pide a Auth.
- **Segundo factor.** Una cuenta que lo tenga y no lo haya confirmado en la sesión no puede pedir el cambio (Auth exige `aal2`); la pantalla lo dice.
- **Cognito.** Con `AUTH_BACKEND=cognito` no hay opción, ni enlace ni acción: esa cuenta entra con el correo de Cognito.

**Compañeros.** Migración `20270120000000_teammate_phones.sql`, suite 163 (`supabase/tests/database/163_teammate_phones.test.sql`), la 01, la 18 y la matriz.

| Quién llama | Filas de `profiles` que lee, con teléfono |
| --- | --- |
| cualquier cuenta | la suya |
| el Gerente | las de su empresa |
| el administrador, `aal2` | todas |

- **Por qué por filas.** RLS no esconde una columna, y quitar el permiso de la columna `phone` también la quitaría de la fila propia, que la app instalada pide por nombre al abrir: ningún operador podría entrar.
- **`company_teammates()`** da `user_id` y nombre de la empresa de quien llama, nunca el teléfono. La usan el chat (quién es de mi lado) y el detalle del viaje del transportista (cuántas cuentas hay).
- **La app 0.3.0** hace cuatro consultas a `profiles`: la fila propia, guardar el teléfono propio, los coordinadores de Mi empresa (Gerente) y contar las cuentas de la empresa. La cuenta solo decide algo para un Gerente hombre-camión. Las cuatro responden igual; `e2e/tests/teammate-phones.spec.ts` manda esas mismas consultas.
- **Lo que sigue abierto.** El Gerente puede leer por API el teléfono de la cuenta de sus operadores, el mismo dato que Flota le muestra de `operators`. No depende de la versión de la app.

## Evaluaciones y pausa de publicación (N7, N-D7 y N-D21 a N-D25)

Migración `20270109000000_ratings.sql`, suite 137 (`supabase/tests/database/137_ratings.test.sql`), la 18 y la matriz.

| Evaluación (`trip_ratings.subject`) | Quién la escribe | Quién lee la fila, con comentario |
| --- | --- | --- |
| `carrier` | la empresa cliente del viaje: el principal, o un empleado con `trips.manage` | esa empresa (principal o `trips.view`) y Logística (principal o `directory.view`, `aal2`) |
| `coordinator` | un gerente de la empresa | los gerentes de la empresa y ese coordinador |
| `operator` | quien coordinó el viaje; un gerente si nadie lo coordinó | los gerentes, los coordinadores de la unidad de negocio del operador y ese operador |

- **Escritura.** Ninguna directa. `rate_trip` comprueba en el servidor que el viaje se entregó, que quien llama participó y que la persona evaluada estuvo en el viaje. Un índice único deja una por quien evalúa y viaje. No hay edición ni borrado.
- **Estrellas de un transportista.** `carrier_rating_summaries` devuelve solo el promedio y la cuenta, a los clientes con la empresa aprobada y a Logística. Cualquiera puede registrar una empresa cliente, también un transportista para ver sus propias estrellas; por eso una empresa sin aprobar no las lee. No devuelve comentarios, viajes ni quién evaluó. Los transportistas y sus operadores no reciben nada de esta función.
- **La calificación de la propia empresa (Q3, N-D23-E1 a E3).** Migración `20270118000000_company_ratings.sql`, suite 160 (`supabase/tests/database/160_company_ratings.test.sql`). `company_rating_summary` y `company_ratings` responden solo al gerente, sobre su empresa: no reciben una empresa como argumento, y el coordinador, el operador, los clientes, Logística y el administrador reciben `42501`. `company_ratings` devuelve estrellas, comentario y mes; nunca el autor, su empresa, el viaje, el día ni un id. La política de `trip_ratings` no cambia: el gerente no lee las filas `carrier`.
- **Lo que se escribió con la promesa anterior.** El formulario decía que el comentario solo lo leían el cliente y Logística. `trip_ratings.shared_with_carrier` guarda si el formulario avisó que lo lee el gerente, y `company_ratings` solo devuelve esas. Lo manda el formulario con su texto nuevo y no una fecha, así que una pantalla abierta desde antes, o una web sin desplegar, no comparte nada. Las demás solo cuentan en el promedio.
- **El administrador de la plataforma** no lee evaluaciones por estas funciones ni por la tabla.
- **Riesgo conocido.** Con una sola evaluación, el promedio es la calificación de ese cliente. Otro cliente no sabe de quién es; Logística sí puede deducirlo por el viaje. El gerente también puede deducir quién escribió una evaluación si tuvo pocos viajes ese mes, o si compara la pantalla antes y después de una entrega.
- **Pausa.** `carrier_publishing_holds` no la lee nadie directo. `logistics_hold_carrier` y `logistics_release_carrier` piden ser el principal o tener `directory.verify`, con `aal2`, y quedan en `audit_log`. `carrier_receives_loads` aplica la pausa. Desde N3 la lee `load_unit_matches`, la regla de a quién le llega una carga, y llega así a la política de `loads`, las sugerencias, los avisos, las ofertas nuevas y los enlaces internos. `logistics_available_trucks` la pide aparte. No toca viajes ni negociaciones abiertas. Desde N11 tampoco `admin_create_offer` abre una negociación nueva con una empresa en pausa (`55000`, N-D35).
- **Pausa por calificación (Z1, N-D21-E1 a E4).** Migraciones `20270122000000_carrier_held_kind.sql` y `20270122000100_rating_hold.sql`, suite 166 (`supabase/tests/database/166_rating_hold.test.sql`), la 18 y la matriz.
  - **Los dos números.** `carrier_hold_policy` (una fila) tiene RLS sin políticas y ningún permiso para `anon` ni `authenticated`. `logistics_hold_policy` los devuelve a quien lee las pausas; `set_logistics_hold_policy` pide ser el principal, con `aal2`, valida el rango y deja el cambio en `audit_log`.
  - **Quién la pone.** Solo el disparador de `trip_ratings`, después de una evaluación `carrier`. Nadie puede llamar a su función. Toma un candado por transportista, así que dos evaluaciones a la vez se cuentan las dos. Un cliente no puede detener a nadie por su cuenta: evalúa una vez por viaje entregado, y hacen falta las evaluaciones mínimas.
  - **Riesgo conocido.** Un solo cliente con muchos viajes entregados puede juntar las evaluaciones mínimas y detener a un transportista. Logística recibe el aviso, lee los comentarios y lo reanuda.
  - **El registro.** La fila guarda el promedio, la cuenta y el mínimo de ese momento, sin autor. No va a `audit_log`, porque no la hace una persona; reanudarla sí, sin el promedio ni la cuenta, porque el administrador lee la bitácora y no las evaluaciones. El aviso lleva la empresa y los dos números, nunca quién evaluó, y se borra a quien deja el rol de Logística.
- **El transportista en pausa** no recibe aviso ni ve el motivo. Puede deducirla porque su lista de cargas queda vacía.

## Nueva carga del cliente y cobertura (N2, N-D9 a N-D15)

Migraciones `20270105000000_coverage_confirmation_kind.sql` y `20270105000100_client_load.sql`, suite 133 (`supabase/tests/database/133_client_load.test.sql`), la 18, la 99 y la matriz.

- **Dónde está lo privado.** `loads` la leen los transportistas, así que los requisitos escritos, las notas para el gerente, las casetas, el valor declarado y los requisitos del seguro van en `load_private_details`. Esa tabla y `trip_coverage_confirmations` tienen RLS sin políticas y ningún permiso para `anon` ni `authenticated`: solo se llega por funciones.

| Función | Quién | Qué devuelve |
| --- | --- | --- |
| `client_loads()` | el cliente: el principal, o un empleado con `loads.view` | todo lo que escribió. Con solo `trips.view`, los requisitos escritos de las cargas con viaje |
| `logistics_load_facts(load)` | principal de Logística o `loads.view`, `aal2` | todo |
| `trip_load_details(trip)` | gerente de la empresa contratada, coordinador de la unidad del viaje, operador asignado | los requisitos; las notas, solo al gerente. Nada si el viaje se canceló |
| `logistics_trip_coverage(trip)` | principal o `trips.view`, `aal2` | valor declarado, requisitos del seguro y póliza vigente, sin las notas |
| `confirm_trip_coverage(trip, document)` | principal o `trips.coverage`, `aal2` | registra la confirmación |

- **El administrador de la plataforma** no recibe las notas por ninguna de estas funciones.
- **La salida.** `record_trip_event` pide la confirmación en el mismo punto en que ya pedía la póliza (I1). Vale para el documento que se revisó: si se reemplaza, deja de valer. `confirm_trip_coverage` recibe el documento que la persona tenía en pantalla y rechaza (`55000`) si ya no es el vigente.
- **Salida sin señal.** Como la póliza (I1), la confirmación se evalúa a la hora que registró el operador y no a la de sincronización. Si el cliente cambia la póliza después de esa hora, cuenta la confirmación de la anterior.
- **Bitácora.** La confirmación guarda el valor declarado con el que se revisó, y el administrador lo puede leer en `audit_log`. Las notas no se auditan.
- **La póliza anual del cliente** es un documento de la empresa. Quien tiene `trips.coverage` la abre con `logistics_document_file`, que queda en la bitácora, y solo mientras un viaje que cubre esté pendiente de salir.
- **Dinero.** Los importes son enteros en centavos con tope y se validan en el servidor. Las casetas van dentro del precio y no se suman en ningún cálculo.
- **Avisos.** `coverage_confirmation_pending` va al principal y a quien tiene `trips.coverage`, con la ruta y el viaje. No cita montos, requisitos ni notas.
- **Apagar la confirmación:** `trip_document_requirements.blocks_departure = false` para `cargo_insurance` (también deja de exigir la póliza).

## A qué transportistas les llega una carga (N3, N-D16 a N-D20)

Migración `20270111000000_load_matching.sql`, suite 135 (`supabase/tests/database/135_load_matching.test.sql`), la 18 y la matriz.

- **Una sola regla.** `load_unit_matches(load, company)` dice qué unidades de qué empresas aprobadas pueden llevar una carga. Es interna: ningún rol de la API la puede llamar. Lo que decida además si una empresa recibe cargas va en su CTE `carriers`, donde está la pausa de Logística (N7).
- **Dónde se aplica.** En la rama de cargas abiertas de `loads_select` (lista, detalle, mapa y ruta), `make_offer` (antes y después del candado), `match_pairs` (sugerencias, cargas de regreso y sus avisos, con push y correo), `create_share_link` y `open_internal_share`. La web y la app no filtran nada.
- **Quién la conserva.** Las ramas de negociación propia y de viaje de `loads_select` no cambian, y `make_offer` deja seguir a quien ya negocia.
- **Respuesta de una carga que no le llega:** la misma que la de una que no existe.

| Función | Quién | Qué devuelve |
| --- | --- | --- |
| `auth_reached_load_ids()` | gerente y coordinador, de su empresa aprobada | los identificadores de las cargas abiertas que le llegan |
| `carrier_load_missing_data(loads)` | los mismos | qué falta registrar y en qué unidad; la unidad solo si la puede editar. Nada de un borrador |
| `logistics_load_reach(load)` | administrador, principal o `loads.view`, `aal2` | cuántas empresas, no cuáles |

- **Empresa que dejó de estar aprobada.** Sigue abriendo los enlaces internos que creó antes, sin la opción de ofertar, como antes de N3 (`71_access_audit`). La lista y el detalle no le muestran cargas abiertas.
- **Con qué unidad se oferta (N11, N-D34).** Migración `20270116000000_offer_unit_rule.sql`, suite 142. La comparación por unidad quedó en `load_unit_fits`, interna, y la leen `load_unit_matches` y `unit_may_take_load`. `make_offer` y `counter_offer` rechazan (`22023`) una unidad propia con un dato que contradice la carga, después de bloquear la fila de la unidad. Un dato que falta no la excluye. `carrier_offer_units(load)` da al gerente y al coordinador sus unidades que pueden ofertar; de una carga que no les llega no devuelve nada.
- **Con qué unidad se viaja (Y4, Y4-D1 a Y4-D3).** Migración `20270121000000_unit_on_assign_rule.sql`, suite 164. `assign_trip` es la única función que escribe la unidad de un viaje y rechaza (`22023`), después de bloquear la fila de la unidad, la que contradice la carga, la pida quien la pida. No revisa la que el viaje ya tiene ni la de la oferta aceptada. La comparación quedó en `load_unit_comparison`, interna, que dice además qué no coincide; `load_unit_fits` y `load_unit_conflicts` leen de ella, así que ofertar y asignar usan la misma regla. `carrier_trip_refused_units(trip)` da al gerente y al coordinador que pueden asignar ese viaje sus unidades que no cumplen y por qué; a los demás no les devuelve nada, y al coordinador solo las de la unidad de negocio del viaje.
- **Qué no cubre.** Una oferta puede ir sin unidad: se revisa al asignarla. El administrador de la plataforma sí puede nombrar en `admin_create_offer` una unidad que no cumple: es la contratación manual.
- **Límite conocido.** El enlace público de una carga lo crea el cliente y lo abre quien lo tenga. No pasa por esta regla y no permite ofertar.

## Avisos en el navegador de Logística (M4, M-D2, N-D6)

Migración `20270113000000_web_push.sql`, suite 140 (`supabase/tests/database/140_web_push.test.sql`), la 18 y la matriz.

- **Quién.** Solo el principal de Logística y sus empleados activos, con `aal2`. `register_web_push_subscription` lo comprueba al registrar y `claim_notifications` al enviar. Un cliente o un transportista no puede registrar un navegador (N-D6).
- **Qué avisos.** Los mismos que ya le llegan a esa cuenta en la bandeja: el canal envía filas de `notifications`, que se crean según los permisos de cada empleado (L13).
- **La dirección del navegador es un dato no confiable (SSRF).** El servidor se conecta a ella, así que solo se aceptan direcciones `https`, sin usuario ni puerto, de Google, Mozilla, Apple y Microsoft. La regla está en `is_web_push_endpoint` (restricción de la tabla) y otra vez en `normalizeWebPushEndpoint`, justo antes de conectarse. El envío no sigue redirecciones, tiene 5 segundos de límite y no guarda la respuesta.
- **Tope.** 10 navegadores por cuenta.
- **De quién es la suscripción.** De la cuenta y la sesión que la activaron. Al cerrar sesión, la web la borra del servidor y del navegador antes de terminar la sesión. Si la web no pudo (sin conexión, sesión cerrada desde otro lado), `claim_notifications` borra las que se quedaron sin sesión y no les envía. Una sesión que no trae identificador (Cognito, D60) no puede registrar un navegador, porque nada avisaría de que terminó: en AWS el canal queda apagado. Si otra cuenta entra en ese navegador, la web borra la anterior desde la pantalla del segundo factor, y la cuenta nueva tiene que activar los avisos otra vez.
- **Desactivar a un empleado** o quitar el rol de Logística borra sus suscripciones con un trigger.
- **Llaves del navegador.** `p256dh`, `auth_secret` y la sesión no se pueden leer con la API, ni siquiera el dueño. Para borrar una suscripción ajena hay que presentar el secreto de ese navegador.
- **Texto en la pantalla bloqueada.** `webPushNotificationContent` arma el texto con una lista corta de campos (ciudades, tipo de evento, días). Montos, nombres y texto escrito por personas quedan fuera, también los de avisos futuros que no estén en la lista.
- **Cifrado.** El texto va cifrado para ese navegador (RFC 8291). El servicio de push ve la dirección, el tamaño y la hora.
- **Service worker.** `web-push-sw.js` no intercepta peticiones ni guarda datos. Al tocar un aviso solo abre pantallas de `/logistica`.
- **Riesgo conocido.** Entre que alguien entra con otra cuenta y que carga la primera pantalla, un aviso de la cuenta anterior todavía puede aparecer en ese dispositivo.
- **Llaves VAPID.** La privada está solo en los secretos de Supabase. Con ella y las suscripciones se podrían enviar avisos falsos; cambiarla: [release.md](release.md) §3.13.
