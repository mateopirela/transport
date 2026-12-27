# Plan de la ola W: SMS, identidad, intermediación por JP y mapa para camiones

Sale de lo que quedó pendiente de la reunión con JP del 2026-12-03 (lista que Mateo pidió construir el 2026-12-09: "hagamos todo eso"). Las decisiones están en [decisiones.md](decisiones.md), "Enmiendas del 2026-12-09": D15-E4, D16-E4, D57, D58, D59, D39-E1 y D31-E3.

**Lo que se construye:**

1. Verificación del teléfono por SMS en lugar del correo.
2. INE: escanear el QR del reverso, que lleva a la página oficial del INE.
3. RFC: validar el dígito verificador y revisar las listas públicas del SAT; solo empresas mexicanas.
4. Dirección de la empresa en el formulario de la empresa.
5. Foto de la carga tomada por el operador al recibirla.
6. Perfil "Logística" para JP: toda carga de un cliente llega a JP, que la publica a los transportistas con su precio.
7. Ruta para camión (HERE) en lugar de la de auto, con casetas por ejes.

**Qué se encontró** (auditoría de `main` en `701e562` y la investigación del 2026-12-09):

| Tema | Hoy | Lo que hay afuera |
|---|---|---|
| SMS | Solo se confirma el correo (D15-E2, D15-E3). `config.toml` trae `[auth.sms]` sin proveedor; la web y la app no usan OTP por teléfono | Supabase Auth manda SMS con Twilio, Twilio Verify, MessageBird, Vonage o Textlocal, o con un "Send SMS Hook" propio. Una cuenta con correo agrega su teléfono con `updateUser({ phone })` y lo confirma con `verifyOtp({ type: 'phone_change' })`. Twilio a México: ~US$0.15–0.18 por SMS; Verify ~US$0.20–0.23 por verificación (sin confirmar para México). WhatsApp solo con Twilio |
| INE | La INE se sube como archivo (`legal_representative_id`, `operator_official_id`) y el admin la revisa a mano (D10-E1) | La credencial (desde 2019) trae tres QR: uno chico, legible con cualquier cámara, que abre una página del INE sin datos personales; dos grandes cifrados, que solo leen las apps del INE ("Valida INE-QR"). Verificar datos contra el INE exige un convenio |
| RFC | `parseRfc` (`packages/shared/src/rfc.ts`) valida forma y fecha; `hasValidRfcCheckDigit` ya calcula el dígito verificador, pero ninguna pantalla ni `register_company` lo usa. El RFC no se puede cambiar después del registro. No se consulta al SAT | El SAT no tiene API gratuita de existencia del RFC. Sí publica gratis las listas 69-B y "no localizados" (CSV). La existencia con nombre y régimen exige un servicio de pago (Facturama u otro) o la consulta manual en el portal del SAT |
| Dirección | Los datos fiscales piden el domicilio fiscal por partes (calle, número, colonia, CP, municipio, estado) dentro de "Completa tu cuenta"; al aprobarse la empresa quedan congelados (`companies_guard_verified_fields`) | — |
| Foto de la carga | La recolección ya exige 2 fotos (`trip_evidence_requirements`, `pickup` = 2), tomadas solo con la cámara (`evidence-api.ts`) y con hora; la ubicación es opcional (`trip_evidence.latitude`/`longitude`) | — |
| Intermediación | I6 (D39): el cliente puede mandar una carga "a la plataforma"; el **admin general** cotiza, el cliente acepta el precio (con eso la carga queda publicada) y el admin negocia con ofertas, sin chat (`request_brokered_load`, `admin_quote_brokered_load`, `approve_brokered_quote`, `/admin/intermediadas`). El cliente también puede publicar directo (`publish_load`) | — |
| Ruta | T5: Google Routes (auto) desde el servidor (`trip-route-path`), con caché (`route_path_cache`); sin perfil de camión. `trip_routes.path_source` distingue `road` y `approximate`, no el proveedor | HERE Routing v8 tiene perfil de camión con cobertura completa en México (altura, peso, ejes, materiales), tráfico y `return=tolls`; ~5,000 rutas al mes gratis. Google no tiene camión en México. Waze solo enlaces, sin camión. TruckMap no tiene API |

**Qué no cambia:** la revisión manual de documentos (D10-E1), el candado de viajes (D45), la entrada antes de la aprobación sin relajar permisos (D48), las unidades de negocio (D19), el flujo del flete y la comisión (D08-E2, D33-E1), el margen solo para la plataforma (I6) y la alerta de desvío (D31-E2).

**Fuera de esta ola:** convenio con el INE (lectura de los QR cifrados, huella), consulta de existencia del RFC con un servicio de pago, navegación paso a paso nativa de camión (SDK de HERE, Sygic o CoPilot), términos y condiciones (borrador de JP), secciones exactas del Coordinador y del Operador (JP), nombre y dominio.

---

## 0. Cómo se ejecuta

### 0.1 Reglas comunes

Las de [plan-registro.md §0.1](plan-registro.md), [plan-acceso.md §0.1](plan-acceso.md) y [plan-ajustes.md §0.1](plan-ajustes.md). Además:

- **Sin cuentas ni llaves en la nube.** Twilio (o el proveedor de SMS), HERE y cualquier servicio del SAT los da de alta Mateo. Todo se construye para funcionar sin ellos: sin proveedor de SMS sigue la confirmación por correo; sin llave de HERE sigue Google Routes (y sin esa, el trazo aproximado).
- **El RFC nuevo se valida completo; lo que ya existe no se rompe.** El dígito verificador se exige al registrar o cambiar un RFC, nunca con un `check` sobre la tabla: las empresas que ya existen no se tocan. W1 corrige los RFC de prueba que no lo cumplen (cinco de los seis de `supabase/seed.sql`, los de pgTAP que pasan por `register_company` y `testMoralRfc` de `e2e/support/data.ts`).
- **Cada merge llega solo a producción (D27).** Ningún bloque deja un flujo roto mientras llega el siguiente: un dato nuevo entra como opcional en la RPC y lo exige el formulario, y cuando un bloque cierra un camino en Postgres, en el mismo PR cambia la pantalla que lo usaba.
- **Intermediación: no se relaja nada.** El rol nuevo ve lo que hoy ve el admin en intermediadas y nada más (ni verificación de documentos, ni usuarios, ni ajustes, ni bitácora). El margen sigue sin llegar al cliente ni al transportista.

### 0.2 Olas y dependencias

| Ola | Bloques | Depende de |
|---|---|---|
| W-A | W1 🔒 (identidad: SMS, RFC, INE, dirección) | — |
| W-B | W2 🔒 (Logística y cargas por JP) | W1 |
| W-C | W3 (web), W4 (app) y W5 (ruta de camión) en paralelo | W2 |
| W-D | W6 (cierre) | W3, W4 y W5 |

W1 y W2 van en serie porque los dos agregan migraciones, tipos y copy compartido; dejan en `packages/shared` la lógica y los textos que usan W3 y W4. En W-C cada bloque edita solo lo suyo:

- **W3:** `apps/web` y `e2e/`, salvo los archivos de la ruta asignada que son de W5.
- **W4:** `apps/mobile`, con la misma salvedad.
- **W5:** la ruta asignada completa, del servidor a la pantalla: `supabase/functions/trip-route-path`, sus migraciones y pgTAP, `packages/shared/src/roads/`, `directionsUrl` y su vecino de Waze (`packages/shared/src/carrier-loads.ts`), `packages/shared/src/copy/roads.ts`, los componentes de la ruta asignada en la web (`components/carrier/assigned-route.tsx`, `lib/carrier/assigned-route.ts`, `components/loads/route-map.tsx`) y en la app (`components/assigned-route.tsx`) y sus pruebas, y el aviso de casetas en `/admin/carreteras`. W3 y W4 no tocan esos archivos.

---

## 1. Bloques

#### W1 🔒 · Identidad: teléfono por SMS, RFC, INE y dirección (D15-E4, D58, D16-E4, D57)

- **Teléfono por SMS (D15-E4):**
  - Ajuste `auth.phone_verification` en `platform_settings` (apagado por defecto; lo prende el admin cuando Mateo configure el proveedor), con bitácora.
  - `profiles.phone_verified_at`, que copia `auth.users.phone_confirmed_at` con un trigger sobre `auth.users` cuando el teléfono confirmado coincide con el del perfil (normalizado con `normalize_mx_phone`). Si la cuenta cambia `profiles.phone` (hoy puede hacerlo), `phone_verified_at` se borra y hay que confirmar el nuevo. La cuenta nunca escribe esa columna.
  - Función `account_phone_status()`: si el ajuste está prendido, si la cuenta ya confirmó su teléfono y el teléfono en E.164 al que se manda el código.
  - Con el ajuste prendido, la entrada (web y app) pide confirmar el teléfono antes del panel, igual que hoy pide el correo; las cuentas existentes lo confirman en su siguiente ingreso. Con el ajuste apagado, nada cambia.
  - El correo deja de confirmarse con una opción del proyecto en Supabase (Auth → Email → "Confirm email"), no con el ajuste: Mateo la apaga al prenderlo (§2). Con ella apagada, Supabase da todo correo por confirmado, así que W1 revisa lo que hoy se apoya en `email_confirmed_at` (aceptar la invitación de coordinador y la de operador por correo) y, con el ajuste prendido, exige ahí el teléfono confirmado; ninguna autorización queda apoyada en un correo sin confirmar.
  - `auth.users.phone` es único y `profiles.phone` no: si otra cuenta ya confirmó ese teléfono, la pantalla lo dice y deja cambiarlo.
  - Edge Function opcional `send-sms` como "Send SMS Hook" (firma del hook verificada), para usar otro proveedor o WhatsApp después; sin secretos responde 503 y no manda nada. Twilio o Twilio Verify se configuran en el panel de Supabase sin código.
  - `config.toml` local con `[auth.sms] enable_confirmations = true` y `test_otp` para probar sin SMS reales.
- **RFC (D58):**
  - `hasValidRfcCheckDigit` ya existe (algoritmo del SAT, con Vitest): el esquema del registro (`schemas/company.ts`) pasa a exigirlo, con su propio mensaje, y su espejo en SQL (`public.rfc_check_digit_ok`) lo exige en `register_company`, también cuando la llama `create_company`. No hay otro camino para escribir un RFC; si después se agrega uno, usa la misma función. El comentario de `parseRfc` advierte que algunos RFC antiguos no cumplen el dígito: el mensaje pide revisarlo contra la Constancia de Situación Fiscal y ofrece soporte.
  - Tabla `sat_listed_taxpayers` (RFC, lista 69-B o no localizados, situación, fecha de publicación) que solo escribe el service role y solo lee el admin por RPC, y Edge Function `import-sat-lists` que baja los CSV oficiales y los carga; corre cada día con pg_cron. Sin red o si cambia el formato, deja la tabla como estaba y lo registra.
  - El detalle de la empresa en el admin marca "RFC en lista 69-B del SAT" (o "no localizado") con la fecha de la lista. No bloquea: el admin decide.
  - Copy: "Solo empresas mexicanas con RFC".
- **INE (D16-E4):**
  - `documents.ine_qr_url` (nullable), solo en identificaciones oficiales (`legal_representative_id` y `operator_official_id`); RPC `attach_ine_qr(p_document_id, p_url)` de quien subió el documento o el Gerente de su empresa, que acepta solo `https://ine.mx/...` o `https://<subdominio>.ine.mx/...` (sin usuario, puerto ni otro host) y lo guarda.
  - El admin ve "Abrir en el INE" en la revisión del documento.
  - No es obligatorio para aprobar (la revisión sigue siendo manual, D10-E1).
- **Dirección (D57):** `companies.address` (texto, 10–300 caracteres), con su permiso de lectura y de cambio para el cliente y el Gerente de la empresa. `register_company` la acepta como opcional, para no romper el registro antes de W3 y W4 ni en versiones anteriores de la app; la exigen los formularios de W3 y W4 al registrar empresas nuevas, con "Igual que el domicilio fiscal" para llenarla de un toque. Las existentes la ven vacía y la completan desde "Mi empresa" o "Empresa", también si ya están aprobadas: no es un dato fiscal y no entra en `companies_guard_verified_fields`.
- **Tests:** pgTAP de todo (RLS, RPC, trigger del teléfono, importación con un CSV de prueba, RFC inválido rechazado y RFC existente intacto), suite 18 y `security_matrix`; Vitest de RFC, URL del INE y esquemas; Deno de las funciones nuevas.

#### W2 🔒 · Logística: toda carga de un cliente pasa por JP (D39-E1)

- **Rol `logistics`** (valor nuevo de `user_role` en su propia migración). No se registra solo: el admin lo asigna a una cuenta existente con `admin_set_logistics(p_user_id, p_on)`, con bitácora. Como el admin, es personal de la plataforma: solo se asigna a una cuenta sin empresa, y quitarlo devuelve el rol anterior. Mateo se lo asigna a JP. En la app entra a "solo web", como el admin.
- **Permisos:** `is_logistics()`, con segundo factor (`aal2`) como `is_admin()`: D46 lo pide para todo lo que hoy solo puede hacer un admin. La inscripción de `/segundo-factor` acepta el rol. Las RPC y políticas de intermediadas que hoy exigen admin (`admin_quote_brokered_load`, `admin_brokered_loads` con su margen, `load_client_prices`, `lock_offer_for_response` y las políticas de cargas, negociaciones, ofertas y viajes) aceptan admin **o** logística, esta última solo cuando la carga es intermediada. Las RPC que abarcan todo (`admin_freight_ledger`, `admin_create_offer`, `admin_accept_offer`) siguen solo para el admin. La negociación de una intermediada no tiene chat (I6). Nada más: logística no lee documentos, usuarios, ajustes, bitácora ni cargas que no sean intermediadas. pgTAP de cada negación.
- **Toda carga del cliente es intermediada:** `publish_load` del cliente se rechaza con un código estable y la web del cliente manda todo por `request_brokered_load`, en el mismo PR (el formulario de carga nueva y "Publicar" de un borrador). El botón es el que ya existe en `brokeredCopy.shipper.submit` ("Enviar a" + `PLATFORM_NAME`; el nombre comercial sigue pendiente, D25). Los borradores que ya existen (D48) no son intermediados y `request_brokered_load` solo crea cargas nuevas: W2 agrega la RPC que convierte un borrador propio en intermediado, con las mismas validaciones. Las cargas ya publicadas siguen su curso. Un ajuste `loads.direct_publishing` (apagado) permite volver a abrir la publicación directa sin migración.
- **Avisos:** los que hoy van a los admins por una carga intermediada (`brokered_load_requested` y los de ofertas) van también a logística; aviso nuevo cuando el cliente acepta el precio → a logística y a los admins.
- **Seed:** una cuenta `logistics` en la local; en producción, Mateo asigna el rol a la cuenta de JP.
- **Tests:** pgTAP de rol, permisos y flujo completo (cliente envía → logística cotiza → cliente acepta y la carga se publica → logística negocia y contrata), suite 18 y `security_matrix`; Vitest del copy y helpers.

#### W3 · Web

- Confirmación del teléfono (pantalla de código, reenviar con espera) cuando el ajuste está prendido; ajuste en `/admin/ajustes`.
- Datos de la empresa: dirección con "Igual que el domicilio fiscal"; error del RFC en su campo con el dígito verificador; "Solo empresas mexicanas".
- Revisión de documentos del admin: "Abrir en el INE" y "QR del INE: no escaneado"; detalle de la empresa con el aviso de la lista 69-B.
- Subir INE en la web: leer el QR desde una foto del reverso (lector en el navegador) para quien no use la app.
- Área de Logística (`/logistica`): bandeja de cargas por cotizar, cotizar, cargas publicadas (se publican cuando el cliente acepta el precio), ofertas y contraofertas, viajes de esas cargas; navegación propia. El admin general sigue viendo `/admin/intermediadas`.
- Cliente: sobre lo que deja W2, quitar de la pantalla lo que queda de "Publicar" directo y mostrar el estado de la cotización en la lista y el detalle.
- Admin → Usuarios: "Dar rol de Logística".
- Playwright por rol y capturas en `assets/W3-screenshots`.

#### W4 · App

- Confirmación del teléfono por SMS (pantalla de código, reenviar) cuando el ajuste está prendido.
- INE: "Escanear QR del reverso" con la cámara (`expo-camera`, dependencia nativa nueva: pide un build nuevo de la app) al subir la INE del titular o del operador; valida el dominio antes de guardarlo.
- Foto de la carga (D59): la primera foto de la recolección se llama "Foto de la carga", se toma con la cámara en ese momento (sin galería, como ya es hoy) y lleva hora y ubicación: sin ubicación, la app pide activarla antes de tomarla. La segunda sigue igual. No cambia `add_trip_evidence`.
- Datos de la empresa: dirección y RFC como en la web.
- Maestro de cada flujo y capturas en `assets/W4-screenshots`.

#### W5 · Ruta de camión con HERE (D31-E3)

- `trip-route-path` pide primero a HERE Routing v8 en modo camión (dimensiones, peso y ejes: los ejes, de la unidad, con la misma regla que `vehicle_toll_class`; las dimensiones, la tara y el peso bruto máximo, de un catálogo por tipo de unidad en `packages/shared/src/roads/`, porque la flota no los captura; el peso bruto y el de cada eje se calculan con la tara más `loads.weight_kg`, y si faltan se usa el máximo del tipo), con `return=polyline,tolls`; si no hay `HERE_API_KEY` o falla, Google Routes; si no, el trazo aproximado. La caché de T5 separa por proveedor y perfil (con el peso). HERE responde su propio formato de polilínea ("flexible polyline"): se convierte al de Google con precisión 5, que es el que guardan `trip_routes.path_polyline` y PostGIS.
- **Cada trazo dice qué es.** `trip_routes` guarda el proveedor además de `path_source`. Solo el de HERE se muestra como "Ruta para camión". El de Google y el aproximado llevan el aviso "Esta ruta no considera restricciones para camión (altura, peso). Sigue los señalamientos", en la web, en la app y antes de que el operador la confirme. El de HERE avisa que las dimensiones y el peso son los del tipo de unidad, no los medidos. Un trazo de Google se vuelve a pedir a HERE cuando hay llave (hoy un trazo `road` no se vuelve a pedir).
- Las casetas de HERE (costo por ejes) se guardan con la ruta del viaje y se muestran junto a las del catálogo, con su fuente y fecha; si difieren mucho, se avisa al admin para revisar el catálogo.
- "Abrir en Waze", además de Google Maps, con el aviso "Waze y Google Maps no consideran restricciones para camión".
- Deno con HERE simulado (con y sin llave, falla, conversión de la polilínea, parámetros de peso), pgTAP de lo nuevo, Vitest del catálogo de camiones y de los avisos, y capturas de la ruta en `assets/W5-screenshots`.

#### W6 · Cierre

- E2E completos, `docs/release.md` (Twilio o proveedor de SMS en Supabase, plantilla del SMS sin enlaces, `auth.phone_verification`, `HERE_API_KEY`, asignar Logística a JP), `producto-v1.md`, `seguridad.md`, Novedades (una línea corta por punto) y seguimiento consolidado.

---

## 2. Pasos de Mateo

| Paso | Dónde |
|---|---|
| Cuenta de Twilio (Verify o mensajes) y sus credenciales en Supabase → Auth → Phone; dejar prendida la confirmación del teléfono en ese proveedor (apagada, Supabase da por confirmado cualquier número sin mandar SMS); luego prender `auth.phone_verification` en Ajustes y apagar "Confirm email" | Twilio y Supabase |
| `HERE_API_KEY` en los secretos de Supabase | HERE (cuenta gratuita) y Supabase |
| Dar el rol de Logística a la cuenta de JP (una cuenta sin empresa; JP inscribe su segundo factor al entrar) | Admin → Usuarios |

El orden, el detalle de cada paso y qué pasa mientras no se haga: [release.md §3.12](release.md#312-ola-w-los-pasos-de-mateo-en-orden).

---

## 3. Seguimiento consolidado (W6)

Lo que W1–W5 dejaron anotado en sus PR (#138, #139, #140, #141 y #142), sin repetidos y sin lo que W6 cerró: la prueba inestable de la dirección de la empresa, el texto `brokeredCopy.logistics.comingSoon` que ya nadie usaba, `release.md`, `producto-v1.md`, `seguridad.md`, `demo-local.md` y Novedades.

### Por probar con cosas reales

Faltaban las cuentas o un teléfono para probarlo al construirlo:

- **El QR de una INE de verdad**, con un teléfono y con una foto en la web. Todo se probó con códigos generados.
- **Un SMS de verdad**, con el proveedor que se contrate. En local los códigos son fijos.
- **HERE con una llave.** La petición y la respuesta salen de su especificación y se probaron simuladas.
- **Las listas del SAT desde la región de producción.** Se probaron con los archivos reales, desde la Mac ([release.md §3.10](release.md#310-listas-públicas-del-sat-w1-d58)).

### Decisiones pendientes

- **Mateo (resuelta el 2026-12-14, D58-E1):** no se paga validación del RFC. Se acepta en cualquier formato y el equipo lo revisa (W7).
- **Corregir la persona física o moral (resuelta en X4):** W7 dejó anotado que no había forma de corregir `companies.taxpayer_type` si alguien se equivocaba al registrarse. Ahora el admin la cambia con "Cambiar" en el detalle de la empresa (`admin_set_company_taxpayer_type`). El diálogo dice qué documentos se empiezan a pedir y cuáles ya no; a una persona moral sin representante legal se le pide el nombre antes, como en el registro. El estado de la empresa no cambia.
- **Mateo:** el admin no confirma su teléfono, aunque D15-E4 dice "cada cuenta". Se dejó así porque ya pasa el segundo factor y es el único que puede apagar el ajuste si falla el proveedor.
- **Mateo:** como Logística, JP ve las ofertas de transportistas que compiten con su empresa. Se le pide una cuenta aparte, pero el sistema no sabe que las dos son suyas.
- **JP:** si Logística debe poder cancelar una carga o un viaje intermediado y ver la línea de tiempo del viaje. Hoy eso es solo del admin.
- **JP:** las alturas y las taras del catálogo de camiones (`packages/shared/src/roads/truck.ts`) son valores típicos, no los de su flota. Desde X6 puede escribir las reales de cada unidad en Flota.
- **JP o Mateo (resuelta en Q1):** el panel de marca del acceso decía "Publica tu carga. Compara ofertas. Sigue el viaje.", y el cliente ya no publica ni compara ofertas. Ahora dice "Envía tu carga. Acepta el precio. Sigue el viaje.".

### Mejoras para una ola siguiente

- **Medidas reales de cada unidad.** Hecha en X6: en Flota, al registrar o editar una unidad, se pueden escribir alto, ancho, largo, peso vacío y peso bruto máximo. Son opcionales; lo que quede vacío usa lo típico del tipo. Los ejes ya se capturaban.
- **Hora de salida en la petición a HERE.** Sin ella, las restricciones por horario podrían no considerarse.
- **Teléfono de un operador sin correo.** Hecha en X7: al confirmar otro número con el código, entra con el nuevo y el anterior deja de servir. Si otra cuenta ya entra con ese número, el cambio se rechaza y sigue con el suyo ([seguridad.md](seguridad.md#teléfono-con-el-que-entra-un-operador-x7)).
- **Pantalla para `loads.direct_publishing`.** Hecha en X3: se cambia en `/admin/ajustes`, sección "Publicación directa".
- **Next.js 16.4.1 a 16.4.5.** Hecha en X1 (#166): corrige los avisos de seguridad moderados.
