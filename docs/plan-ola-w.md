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
| RFC | `parseRfc` valida forma y fecha. No valida el dígito verificador ni consulta al SAT | El SAT no tiene API gratuita de existencia del RFC. Sí publica gratis las listas 69-B y "no localizados" (CSV). La existencia con nombre y régimen exige un servicio de pago (Facturama u otro) o la consulta manual en el portal del SAT |
| Dirección | Los datos fiscales piden el domicilio fiscal por partes (calle, número, colonia, CP, municipio, estado) dentro de "Completa tu cuenta" | — |
| Foto de la carga | La recolección ya exige 2 fotos (`trip_evidence_requirements`, `pickup` = 2) | — |
| Intermediación | I6 (D39): el cliente puede mandar una carga "a la plataforma"; el **admin general** cotiza, el cliente aprueba y el admin la publica y negocia (`request_brokered_load`, `admin_quote_brokered_load`, `/admin/intermediadas`). El cliente también puede publicar directo | — |
| Ruta | T5: Google Routes (auto) desde el servidor, con caché; sin perfil de camión | HERE Routing v8 tiene perfil de camión con cobertura completa en México (altura, peso, ejes, materiales), tráfico y `return=tolls`; ~5,000 rutas al mes gratis. Google no tiene camión en México. Waze solo enlaces, sin camión. TruckMap no tiene API |

**Qué no cambia:** la revisión manual de documentos (D10-E1), el candado de viajes (D45), la entrada antes de la aprobación sin relajar permisos (D48), las unidades de negocio (D19), el flujo del flete y la comisión (D08-E2, D33-E1), el margen solo para la plataforma (I6) y la alerta de desvío (D31-E2).

**Fuera de esta ola:** convenio con el INE (lectura de los QR cifrados, huella), consulta de existencia del RFC con un servicio de pago, navegación paso a paso nativa de camión (SDK de HERE, Sygic o CoPilot), términos y condiciones (borrador de JP), secciones exactas del Coordinador y del Operador (JP), nombre y dominio.

---

## 0. Cómo se ejecuta

### 0.1 Reglas comunes

Las de [plan-registro.md §0.1](plan-registro.md), [plan-acceso.md §0.1](plan-acceso.md) y [plan-ajustes.md §0.1](plan-ajustes.md). Además:

- **Sin cuentas ni llaves en la nube.** Twilio (o el proveedor de SMS), HERE y cualquier servicio del SAT los da de alta Mateo. Todo se construye para funcionar sin ellos: sin proveedor de SMS sigue la confirmación por correo; sin llave de HERE sigue Google Routes (y sin esa, el trazo aproximado).
- **El RFC nuevo se valida completo; lo que ya existe no se rompe.** El dígito verificador se exige al registrar o cambiar un RFC, nunca con un `check` sobre la tabla: las empresas ya aprobadas no se tocan. La seed local y la de prueba en producción usan RFC con dígito válido.
- **Intermediación: no se relaja nada.** El rol nuevo ve lo que hoy ve el admin en intermediadas y nada más (ni verificación de documentos, ni usuarios, ni ajustes, ni bitácora). El margen sigue sin llegar al cliente ni al transportista.

### 0.2 Olas y dependencias

| Ola | Bloques | Depende de |
|---|---|---|
| W-A | W1 🔒 (identidad: SMS, RFC, INE, dirección) | — |
| W-B | W2 🔒 (Logística y cargas por JP) | W1 |
| W-C | W3 (web), W4 (app) y W5 (ruta de camión) en paralelo | W2 |
| W-D | W6 (cierre) | W3, W4 y W5 |

W1 y W2 van en serie porque los dos agregan migraciones, tipos y copy compartido. En W-C: W3 solo edita `apps/web` y `e2e/`; W4 solo `apps/mobile`; W5 solo `supabase/functions/trip-route-path`, `packages/shared/src/roads/` y sus migraciones.

---

## 1. Bloques

#### W1 🔒 · Identidad: teléfono por SMS, RFC, INE y dirección (D15-E4, D58, D16-E4, D57)

- **Teléfono por SMS (D15-E4):**
  - Ajuste `auth.phone_verification` en `platform_settings` (apagado por defecto; lo prende el admin cuando Mateo configure el proveedor), con bitácora.
  - `profiles.phone_verified_at`, que copia `auth.users.phone_confirmed_at` con un trigger sobre `auth.users` cuando el teléfono confirmado coincide con el del perfil (normalizado con `normalize_mx_phone`).
  - Función `account_phone_status()`: si el ajuste está prendido, si la cuenta ya confirmó su teléfono y el teléfono en E.164 al que se manda el código.
  - Con el ajuste prendido, la entrada (web y app) pide confirmar el teléfono antes del panel, igual que hoy pide el correo; las cuentas existentes lo confirman en su siguiente ingreso. Con el ajuste apagado, nada cambia.
  - Edge Function opcional `send-sms` como "Send SMS Hook" (firma del hook verificada), para usar otro proveedor o WhatsApp después; sin secretos responde 503 y no manda nada. Twilio o Twilio Verify se configuran en el panel de Supabase sin código.
  - `config.toml` local con `[auth.sms] enable_confirmations = true` y `test_otp` para probar sin SMS reales.
- **RFC (D58):**
  - `rfcCheckDigit` y `parseRfc` con el dígito verificador (algoritmo del SAT; Vitest con RFC reales públicos de ejemplo) y su espejo en SQL (`public.rfc_check_digit_ok`), usado por `register_company` y por el cambio de datos fiscales.
  - Tabla `sat_listed_taxpayers` (RFC, lista 69-B o no localizados, situación, fecha de publicación) solo del service role, y Edge Function `import-sat-lists` que baja los CSV oficiales y los carga; corre cada día con pg_cron. Sin red o si cambia el formato, deja la tabla como estaba y lo registra.
  - El detalle de la empresa en el admin marca "RFC en lista 69-B del SAT" (o "no localizado") con la fecha de la lista. No bloquea: el admin decide.
  - Copy: "Solo empresas mexicanas con RFC".
- **INE (D16-E4):**
  - `documents.ine_qr_url` (nullable), solo en identificaciones oficiales; RPC `attach_ine_qr(p_document_id, p_url)` de quien subió el documento o el Gerente de su empresa, que acepta solo `https://ine.mx/...` o `https://<subdominio>.ine.mx/...` (sin usuario, puerto ni otro host) y lo guarda.
  - El admin ve "Abrir en el INE" en la revisión del documento.
  - No es obligatorio para aprobar (la revisión sigue siendo manual, D10-E1).
- **Dirección (D57):** `companies.address` (texto, 10–300 caracteres), obligatoria al registrar empresas nuevas en los datos de la empresa, con "Igual que el domicilio fiscal" para llenarla de un toque; las existentes la ven vacía y la completan desde "Mi empresa" o "Empresa". `register_company` y el cambio de datos la aceptan.
- **Tests:** pgTAP de todo (RLS, RPC, trigger del teléfono, importación con un CSV de prueba, RFC inválido rechazado y RFC existente intacto), suite 18 y `security_matrix`; Vitest de RFC, URL del INE y esquemas; Deno de las funciones nuevas.

#### W2 🔒 · Logística: toda carga de un cliente pasa por JP (D39-E1)

- **Rol `logistics`** (valor nuevo de `user_role` en su propia migración). No se registra solo: el admin lo asigna a una cuenta existente con `admin_set_logistics(p_user_id, p_on)`, con bitácora. Mateo se lo asigna a JP.
- **Permisos:** `is_logistics()`. Las RPC y políticas de intermediadas que hoy exigen admin (`admin_quote_brokered_load`, `admin_brokered_loads`, las respuestas a ofertas de una carga intermediada, la lectura de su chat, el margen) aceptan admin **o** logística. Nada más: logística no lee documentos, usuarios, ajustes, bitácora ni cargas que no sean intermediadas. pgTAP de cada negación.
- **Toda carga del cliente es intermediada:** `publish_load` del cliente se rechaza con un código estable; "Publicar" en la web del cliente pasa a "Enviar a Fulmis" (`request_brokered_load`). Las cargas ya publicadas siguen su curso. Un ajuste `loads.direct_publishing` (apagado) permite volver a abrir la publicación directa sin migración.
- **Avisos:** carga nueva por cotizar → a logística (y a los admins); cotización aprobada por el cliente → a logística.
- **Seed:** una cuenta `logistics` en la local; en producción, Mateo asigna el rol a la cuenta de JP.
- **Tests:** pgTAP de rol, permisos y flujo completo (cliente envía → logística cotiza → cliente aprueba → logística publica y contrata), suite 18 y `security_matrix`; Vitest del copy y helpers.

#### W3 · Web

- Confirmación del teléfono (pantalla de código, reenviar con espera) cuando el ajuste está prendido; ajuste en `/admin/ajustes`.
- Datos de la empresa: dirección con "Igual que el domicilio fiscal"; error del RFC en su campo con el dígito verificador; "Solo empresas mexicanas".
- Revisión de documentos del admin: "Abrir en el INE" y "QR del INE: no escaneado"; detalle de la empresa con el aviso de la lista 69-B.
- Subir INE en la web: leer el QR desde una foto del reverso (lector en el navegador) para quien no use la app.
- Área de Logística (`/logistica`): bandeja de cargas por cotizar, cotizar, publicar, ofertas y contraofertas, viajes de esas cargas; navegación propia. El admin general sigue viendo `/admin/intermediadas`.
- Cliente: "Enviar a Fulmis" en lugar de "Publicar", con el estado de la cotización.
- Admin → Usuarios: "Dar rol de Logística".
- Playwright por rol y capturas en `assets/W3-screenshots`.

#### W4 · App

- Confirmación del teléfono por SMS (pantalla de código, reenviar) cuando el ajuste está prendido.
- INE: "Escanear QR del reverso" con la cámara (`expo-camera`) al subir la INE del titular o del operador; valida el dominio antes de guardarlo.
- Foto de la carga (D59): la primera foto de la recolección se llama "Foto de la carga", se toma con la cámara en ese momento (sin galería) y lleva hora y ubicación; la segunda sigue igual.
- Datos de la empresa: dirección y RFC como en la web.
- Maestro de cada flujo y capturas en `assets/W4-screenshots`.

#### W5 · Ruta de camión con HERE (D31-E3)

- `trip-route-path` pide primero a HERE Routing v8 en modo camión (dimensiones y ejes según el tipo de unidad del viaje, desde un catálogo en `packages/shared`), con `return=polyline,tolls`; si no hay `HERE_API_KEY` o falla, Google Routes; si no, el trazo aproximado. La caché de T5 separa por proveedor y perfil.
- Las casetas de HERE (costo por ejes) se guardan con la ruta del viaje y se muestran junto a las del catálogo, con su fuente y fecha; si difieren mucho, se avisa al admin para revisar el catálogo.
- "Abrir en Waze", además de Google Maps, con el aviso "Waze y Google Maps no consideran restricciones para camión".
- Deno con HERE simulado, pgTAP de lo nuevo, Vitest del catálogo de camiones.

#### W6 · Cierre

- E2E completos, `docs/release.md` (Twilio o proveedor de SMS en Supabase, plantilla del SMS sin enlaces, `auth.phone_verification`, `HERE_API_KEY`, asignar Logística a JP), `producto-v1.md`, `seguridad.md`, Novedades (una línea corta por punto) y seguimiento consolidado.

---

## 2. Pasos de Mateo

| Paso | Dónde |
|---|---|
| Cuenta de Twilio (Verify o mensajes) y sus credenciales en Supabase → Auth → Phone; luego prender `auth.phone_verification` en Ajustes | Twilio y Supabase |
| `HERE_API_KEY` en los secretos de Supabase | HERE (cuenta gratuita) y Supabase |
| Dar el rol de Logística a la cuenta de JP | Admin → Usuarios |
| Decidir si se contrata validación de RFC con nombre y régimen (Facturama u otro) | — |
