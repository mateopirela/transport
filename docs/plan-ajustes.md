# Plan de ajustes de perfiles, flota y ruta (ola T)

Sale de la reunión con JP del 2026-12-03 y de la lista que Mateo dejó después. Las decisiones están en [decisiones.md](decisiones.md), "Enmiendas del 2026-12-03": D24-E2, D19-E1, D19-E2, D52, D53, D31-E1 y D54.

**Lo que pidió Mateo para esta ola:**

1. Quitar el selector de unidad de negocio de todas partes, menos Flota y Mi Empresa.
2. En Flota, agregar operadores (y coordinadores, según la reunión).
3. Conexión con Google Maps: mapa real en el detalle de la carga.
4. Ruta sugerida → **obligatoria**.
5. Quitar la suscripción para **todos** los perfiles.
6. Cada empresa registra sus unidades de negocio en el formulario de registro inicial.
7. Coordinador: sin selector de unidad de negocio y sin Cobranza.

**Qué se encontró** (auditoría de `main` en `1c1dfea`):

| Tema | Hoy |
|---|---|
| Selector de unidad de negocio | Web: `BusinessUnitPicker` en la barra de `transportista/layout.tsx`, visible en todas las pantallas, y filtra lo que se lista (Cobranza incluida, que no tiene columna propia). Además: columna "Unidad de negocio" en Negociaciones, filtro en Viajes, la supervisión por unidad del inicio del Gerente, el campo de la oferta en el detalle de la carga (`negotiation-panel.tsx`) y el nombre de la unidad junto a cada camión y operador en la asignación (`trip-assign-form.tsx`, solo para el Gerente). La lista de Cargas no la muestra. La app no tiene selector global ni muestra la unidad en la carga, la oferta o los viajes: solo en Flota (unidades, operadores) y Mi Empresa |
| Suscripción | Web: `/transportista/suscripcion`, entrada en el menú, `BillingBanner` en el layout, `/admin/suscripciones` y la sección "Suscripción" de `/admin/ajustes` (bandera de piloto, modo y planes). App: `(carrier)/subscription.tsx`, entrada en "Más" (solo el Gerente) y `billing-banner.tsx` en el inicio. Backend: `20261102000000_billing.sql`, tres Edge Functions de Stripe (`billing-checkout`, `billing-portal`, `stripe-webhook`) y `assert_billing_allows`, que solo llaman `make_offer` y `set_vehicle_availability` (la última definición de esta está en `20261112210100_trip_document_gate.sql`) y que hoy no rechaza nada porque la bandera de piloto está activa |
| Unidad "Principal" | Un trigger de `companies` (`20261026020000_business_units.sql`) crea "Principal" para cada transportista; `register_company` y `access_base` cuentan con ella. Los camiones, negociaciones y viajes llevan `business_unit_id` |
| Flota | Web: `/transportista/flota` con Unidades, Operadores y Rutas (`fleet-nav.tsx`); los coordinadores solo aparecen en Mi Empresa. App: pestaña "Unidades" (`mobileNavCopy.units`); Operadores se abre desde "Más" (`(carrier)/operators.tsx`) y los coordinadores solo están en Mi Empresa (`my-company.tsx`) |
| Cobranza | La ven el Gerente y el Coordinador (menú e inicio de la web, "Más" e inicio de la app). En Postgres el Coordinador de la unidad del viaje entra por la política `freight_invoices_select_carrier`, por `freight_invoice_uploader_allowed` (subir el CFDI), por `carrier_freight_ledger()` (la tabla `freight_ledgers` no tiene política para transportistas: se lee por esa función), por la solicitud de pago rápido (`20261110100100_quick_pay.sql`) y por los avisos de cobro, que salen con `notify_carrier_staff` |
| Mapa y ruta | Web: Google Maps JS ya cargado (`lib/google-maps.ts`); el detalle de la carga ya muestra `route-map.tsx` con origen y destino unidos por una línea recta (geodésica), no por la carretera, y el viaje usa `trip-map.tsx`; sin llave se degradan a un diagrama. "Ruta sugerida" (H4, D31; `suggested-route.tsx`) es una lista aparte de tramos y casetas del catálogo de carreteras, sin trazo en el mapa y solo informativa. El catálogo guarda de cada tramo solo sus dos extremos (`road_segments.from_lat/lng` y `to_lat/lng`), sin geometría, y los corredores no tienen versión. El viaje no guarda ninguna ruta. App: sin `react-native-maps`; `route-preview.tsx` y `trip-map.tsx` son esquemas, no mapas, y "Abrir en mapas" (`directionsUrl`) abre la app de mapas del teléfono solo con origen y destino. Las variables de las llaves ya están en `.env.example` |
| "Negociaciones" | Web: menú y título (`carrierWebCopy.nav.negotiations`, `carrierWebCopy.negotiations`). App: no es una pantalla, es la sección "Mis negociaciones" de la pestaña Cargas (`carrierLoadsCopy` en `copy/carrier-loads.ts`) |

**Qué no cambia:** el modelo de unidades de negocio (D19: el Coordinador opera solo sus unidades; RLS igual), invitaciones (D43), candado de viajes (D45), acceso (D42-E1, D48), flujo del flete (D08-E2), superficies por perfil (D06-E1) y el sistema visual Fulmis (D26-E2).

**Fuera de esta ola** (se habló en la reunión; Mateo no lo incluyó en su lista, quedan para la siguiente):

- Verificación por SMS en lugar de correo (necesita proveedor de SMS: D15-E2).
- INE por QR y validación del RFC contra el SAT; solo empresas mexicanas.
- Dirección de la empresa en el registro (el domicilio fiscal ya se pide en "datos fiscales").
- Foto de la carga tomada por el operador al recibirla.
- Perfil de administrador intermediario para JP (ya existe `/admin/intermediadas`; falta revisar contra lo que pidió).
- Mapa especializado en transporte con desvíos en vivo (§3).
- Términos y condiciones (borrador de JP), lista de secciones del Coordinador y del Operador (JP), nombre y dominio.

---

## 0. Cómo se ejecuta

### 0.1 Reglas comunes

Las de [plan-registro.md §0.1](plan-registro.md) con su definición de terminado (§0.4, además de plan-v1.md §0.3) y las de [plan-acceso.md §0.1](plan-acceso.md). Además:

- **Lo que se quita de la pantalla también se cierra en Postgres** cuando era un permiso (Cobranza del Coordinador). Lo que solo era navegación (selector, suscripción) se quita de la UI y el backend queda inactivo, sin borrar tablas ni datos.
- **Sin recursos en la nube.** Las llaves de Google Maps (web, Android, iOS) se leen del entorno; sin llave, cada mapa muestra su alternativa. Mateo las da de alta.
- Cada bloque actualiza los flujos de Playwright y Maestro que toca **en el mismo PR**.

### 0.2 Olas y dependencias

| Ola | Bloques | Depende de |
|---|---|---|
| T-A | T1 🔒 (backend, lógica y copy compartidos) | — |
| T-B | T2 (web) y T3 (app) en paralelo | T1 |
| T-C | T4 (cierre) | T2 y T3 |

Para no chocar en T-B: T1 deja en `packages/shared` la lógica y el copy que usan los dos; T2 solo edita `apps/web` y `e2e/`; T3 solo `apps/mobile`.

---

## 1. Lo que se reutiliza

- `carrierContext` y `lib/carrier/business-units.ts`: ya resuelven las unidades que opera quien entra. Sin selector, cada pantalla lista **todas** las que opera.
- `register_company`, `/completar-registro` y `company.tsx`: el formulario de datos fiscales es el "registro inicial" de la empresa (D42-E1).
- Mi Empresa (G4): alta, renombrado y coordinadores de las unidades de negocio.
- Catálogo de carreteras y `RoadSuggestion` (H4): corredor, tramos, casetas por clase y avisos.
- `lib/google-maps.ts`, `route-map.tsx` y `trip-map.tsx` en la web; `directionsUrl` (`packages/shared/src/carrier-loads.ts`) para abrir la navegación.
- `make_offer` y `assign_trip`: ya sacan la unidad de negocio del camión.

---

## 2. Bloques

#### T1 🔒 · Base: sin suscripción, unidades propias, Cobranza del Gerente y ruta asignada

- **Objetivo:** dejar el backend y lo compartido listos para que la web y la app cambien sin tocarse.
- **Alcance:**
  - **Suscripción (D24-E2):** `assert_billing_allows` se redefine para no rechazar nunca, sin importar la bandera de piloto ni el modo, y `company_billing_state` responde lo mismo para todos, sin aviso y sin cobro disponible (el valor exacto lo fija T1; hoy equivale a `pilot_free` con aviso `none`); las tablas, los planes y las Edge Functions de Stripe quedan inactivos y **no se borran**. `billingCopy` conserva solo lo que use el admin en bitácora, si algo. Las llamadas a `assert_billing_allows` dentro de `make_offer` y `set_vehicle_availability` pueden quedarse: no hace falta redefinir esas dos funciones por esto.
  - **Unidades propias (D19-E1):** `register_company` acepta una lista opcional de nombres de unidades de negocio (validada: sin vacíos ni repetidos, máximo razonable) y las crea en la misma transacción. Si la empresa no registra ninguna, el trigger crea una unidad **interna** (`business_units.is_default = true`), que la UI nunca muestra por nombre. Al crear la primera unidad propia, lo que estaba en la interna pasa a ella y la interna se elimina. Las "Principal" que nadie renombró y son la única de su empresa se marcan `is_default`. Esquema Zod y helper compartido para "¿hay unidades visibles?".
  - **Unidad de la oferta y del viaje (D19-E2):** `make_offer` ya resuelve la unidad así cuando no llega `p_business_unit_id` (del camión; sin camión, de la única unidad que opera quien oferta), y `assign_trip` nunca la pidió (el viaje pasa a la unidad del camión). Falta: que la empresa que solo tiene la unidad interna caiga en ella, y que el error de quien opera varias y no eligió camión (`business_unit_id is required`, hoy con el copy `carrierLoadsCopy.errors.businessUnitRequired`) pida camión sin hablar de unidades de negocio. El parámetro `p_business_unit_id` se conserva por compatibilidad con la app ya publicada; la UI deja de mandarlo.
  - **Cobranza solo del Gerente (D53):** `freight_invoices_select_carrier`, `freight_invoice_uploader_allowed` (`20261110080000_freight_invoices.sql`; la lectura del bucket `invoices` sigue esa política), `carrier_freight_ledger()` y la solicitud de pago rápido dejan de incluir al Coordinador; los avisos de cobro (factura, pago, retención de `process_freight_due`, pago rápido) van solo al Gerente, sin cambiar `notify_carrier_staff` para los demás avisos. pgTAP de que el Coordinador no lee nada de Cobranza.
  - **Coordinadores en Flota (D52):** lectura de los coordinadores de la empresa con sus unidades para el Gerente (si la consulta de Mi Empresa ya sirve, se reutiliza y no se agrega nada).
  - **Ruta asignada (D31-E1):** al asignar el viaje (`assign_trip`) se guarda en el viaje la ruta del catálogo: el corredor y una copia de sus tramos en ese momento (el catálogo lo edita el admin y no tiene versiones); RPC nueva `acknowledge_trip_route` del operador, y el inicio del viaje (`record_trip_event` con `departed`) la exige cuando hay ruta. Los puntos del trazo son los extremos de los tramos, que es lo que el catálogo tiene. Sin corredor para el par, no se exige nada (cambió con X8, D31-E4: más abajo). `roadsCopy` pasa a "Ruta asignada" y "obligatoria".
  - **Copy:** "Negociaciones" → "Historial" (D54) en `carrier-web.ts` (menú, título y "Volver a…") y en `carrier-loads.ts` ("Mis negociaciones" de la app); "Flota" en `mobileNavCopy`; textos del mapa sin llave. `directionsUrl` acepta puntos intermedios.
- **Fuera de alcance:** pantallas; detectar desvíos; borrar tablas de facturación; SMS.
- **Tests:** pgTAP de cada punto (las suites 26 y 44 cambian con D19-E1 y D24-E2), suite 18 y `supabase/seed-tests/security_matrix.test.sql` actualizadas; Vitest de esquemas y helpers; `pnpm db:types`.

#### T2 · Web

- **Alcance:**
  - Quitar `BusinessUnitPicker` del layout y lo que queda de "Unidad de negocio" fuera de Flota y Mi Empresa: la supervisión por unidad del inicio, la columna de Historial, el filtro de Viajes, el campo de la oferta en el detalle de la carga, el nombre de la unidad en la asignación y el filtrado de Cobranza. Se quedan en Flota (con un filtro propio: hoy depende del selector de la barra) y en Mi Empresa. La selección guardada deja de contar: `carrierContext` ya no lee la cookie `transport_business_unit` (`resolveBusinessUnitSelection`), para que quien había elegido una unidad vuelva a ver todas las que opera; el filtro de Flota va en la URL.
  - Quitar Suscripción: página, entrada del menú, `BillingBanner`, `/admin/suscripciones` y la sección "Suscripción" de `/admin/ajustes`; las rutas viejas redirigen al inicio.
  - Coordinador: sin Cobranza en el menú ni en el inicio; `/transportista/cobranza` lo manda al inicio.
  - Flota: sección "Coordinadores" en `fleet-nav.tsx` (lista con sus unidades; el Gerente invita desde ahí); Unidades, Operadores y Rutas se quedan; el Coordinador puede invitar operadores (ya puede: se verifica).
  - Datos fiscales del Gerente y del hombre-camión: campo opcional para agregar unidades de negocio, con la nota "Puedes hacerlo después en Mi Empresa".
  - Menú y títulos "Historial"; las rutas `/negociaciones` no cambian.
  - Detalle de la carga: el mapa de Google que ya existe (`route-map.tsx`) pasa de la línea recta al **trazo de la ruta asignada** por carretera (Directions o Routes de Google con los extremos de los tramos como puntos intermedios; si la llave no tiene esa API activa, la polilínea por esos puntos), junto a la lista de tramos, casetas (cuota o libre) y kilómetros; etiqueta "Ruta obligatoria". Lo mismo en el detalle del viaje (`trip-map.tsx`).
- **Tests:** Playwright por rol (Gerente, Coordinador); capturas claro/oscuro en `assets/T2-screenshots`.

#### T3 · App

- **Alcance:**
  - Quitar Suscripción (pantalla, "Más", banner del inicio) y, para el Coordinador, Cobranza ("Más" e inicio).
  - "Unidad de negocio" ya no aparece en la carga, la oferta ni los viajes de la app: se comprueba y se queda solo en Flota y Mi Empresa; el mensaje de la oferta sin camión usa el copy nuevo de T1.
  - Pestaña "Flota" con Unidades, Operadores y Coordinadores (hoy "Unidades", con Operadores en "Más" y los coordinadores solo en Mi Empresa).
  - Datos fiscales: unidades de negocio opcionales, igual que la web.
  - "Historial" en la sección de la pestaña Cargas.
  - **Mapa real** (`react-native-maps`, proveedor Google en Android) en el detalle de la carga y en el viaje del operador, con el trazo de la ruta asignada; sin llave, la vista actual.
  - Operador: la ruta se presenta como **obligatoria**, la confirma antes de iniciar ("Seguiré la ruta asignada") y "Abrir en Google Maps" abre la navegación con los puntos intermedios del corredor (`directionsUrl` de T1).
- **Tests:** Maestro (09, 11, 17, 18, 21 y los que toque); capturas en `assets/T3-screenshots`.

#### T4 · Cierre

- E2E completos web y app, `docs/release.md` (ya lista las llaves de Maps por plataforma; faltan las APIs que hay que activar en cada una: Maps JavaScript, Directions o Routes, Maps SDK de Android y de iOS), `producto-v1.md` (todavía describe "Principal" y la suscripción) y `seguridad.md` al día, y "Seguimiento" consolidado.

---

#### T5 🔒 · Alerta al desviarse de la ruta (D31-E2)

Se agregó el 2026-12-04, cuando Mateo contestó la pregunta abierta de §4: "una alerta al desviarse".

- **Objetivo:** que el Gerente, los coordinadores de la unidad y el operador se enteren cuando el camión sale de la ruta asignada, y cuando vuelve a ella.
- **Alcance:**
  - **Trazo guardado:** al asignar el viaje, `trip_routes` guarda el trazo por carretera (polilínea) que devuelve Google Routes desde el servidor con `GOOGLE_ROUTES_API_KEY` (Edge Function; la llave nunca llega al cliente). Sin llave o si Routes falla, el trazo es la línea por los extremos de los tramos y queda marcado como aproximado. Los viajes ya asignados se rellenan igual, de forma perezosa. La web y la app dibujan este trazo guardado cuando existe (resuelve "Trazo por carretera en la app" de §5).
  - **Detección en Postgres:** al registrar posiciones (`record_trip_locations`), con el viaje entre la salida y la entrega, se calcula la distancia del punto al trazo. Fuera de ruta = más de **5 km** con trazo por carretera (**15 km** con trazo aproximado) en **2 posiciones seguidas**. Los umbrales viven en la configuración de la plataforma y los cambia el admin, con bitácora. Cada salida abre un episodio (`trip_route_deviations`: inicio, fin, distancia máxima y última posición), sin duplicar avisos mientras dura; al volver a menos del umbral en 2 posiciones seguidas, el episodio se cierra.
  - **Avisos:** tipos `trip_route_deviation` y `trip_route_resumed` (enum en su propia migración). Van al Gerente y a los coordinadores de la unidad del viaje (`notify_carrier_staff`, con correo o push como las demás) y, por push, al operador ("Estás fuera de la ruta asignada"). El cliente **no** recibe nada. El admin ve los episodios en el detalle del viaje.
  - **Pantallas:** en el detalle del viaje (web del transportista y del admin, app del Gerente o Coordinador y del operador) un aviso "Fuera de ruta" con la distancia y desde cuándo, mientras dura el episodio, y la lista de desvíos del viaje.
  - **RLS:** solo leen los episodios quienes ya pueden ver el viaje del lado del transportista y el admin; solo escribe el backend.
- **Fuera de alcance:** desvíos con tráfico en vivo o el mapa especializado (§3); bloquear el viaje o penalizar; avisar al cliente.
- **Tests:** pgTAP de la detección (dentro, fuera una vez, fuera dos veces, regreso, viaje sin ruta, viaje entregado), de los avisos y de la RLS; Vitest de la geometría compartida; Deno de la Edge Function con Routes simulado; Playwright y Maestro del aviso.

#### X8 🔒 · Ruta para todos los viajes (D31-E4)

Se agregó el 2026-12-15, a petición de Mateo. Hasta entonces solo tenían ruta los viajes con un corredor del catálogo, y en producción solo hay corredores Monterrey ↔ Guadalajara.

- **Datos:** `assign_trip` guarda una fila en `trip_routes` para cada viaje. `catalog_corridor_id` nombra el corredor y es nulo cuando no hay. En ese caso la fila empieza sin tramos ni kilómetros, y `store_trip_route_path_service` los llena con la carretera que dibujó el proveedor.
- **Obligatoria:** lo decide `trip_route_mandatory` (con corredor, siempre; sin corredor, cuando hay trazo por carretera). La usan la confirmación, la salida y la detección de desvíos.
- **Quién pide el trazo:** la pantalla del viaje de quien asigna, en cuanto asigna, y después la del operador, el Gerente o el Coordinador al abrir el viaje. Solo se pide antes de la salida.
- **App publicada:** una fila sin trazo se lee en las builds anteriores como "sin ruta"; con trazo trae un tramo de punta a punta y la confirman como cualquier otra.
- **Fuera de alcance:** vista previa de la ruta antes de asignar (llegó con X13) y rellenar los viajes ya asignados.

#### X9 · Corregir la app en Android

Se agregó el 2026-12-16, a petición de Mateo ("manda otro agente que haga un plan y corrija los problemas en android"), después de revisar el APK 0.2.0 en un emulador con Android 15.

| # | Problema | Causa confirmada | Arreglo |
|---|---|---|---|
| 1 | El viaje no dibuja la ruta: "El mapa no está disponible en este momento" | `mapProviderFor` no devuelve mapa en Android sin la llave de Google Maps, y ninguna build la lleva | Se dibuja el trazo que ya manda el servidor (`trip_routes.path_polyline`) con su origen y su destino, sin calles y sin llave. La pantalla dice que no tiene calles. También en el detalle de la carga y en el mapa del viaje en curso |
| 2 | Ese texto promete la ruta "tramo por tramo" y no hay lista | Una ruta sin corredor del catálogo (X8) no tiene tramos | El texto ya no aparece en la app; en la web dice solo que se puede abrir en Google Maps |
| 3 | En Viajes, una nota interna sobre "la clave de Google Maps" | Era la descripción del mapa para el lector de pantalla (TalkBack); no se ve, pero se oye | Describe lo que muestra el mapa. Además, la leyenda ya no tapa el destino |
| 4 | El inicio de sesión no ofrece recuperar la contraseña | No es a propósito: D49 lo pide y S3 de [plan-acceso.md](plan-acceso.md) no se construyó | "¿Olvidaste tu contraseña?" abre `/recuperar` de la web, que funciona con Supabase y con Cognito, y la pantalla le dice a quien entra con teléfono que pida un enlace. Los pasos dentro de la app siguen siendo de S3 |
| 5 | "¿Qué vas a registrar?" sale cortado | La etiqueta y la nota usan márgenes negativos que cuentan con el espacio entre elementos de la pantalla; en el registro están dentro de una vista sin ese espacio. También pasaba en iPhone | `OptionGroup` lleva su propio espacio |
| 6 | El aviso de ubicación seguía después de dar el permiso | No le pasa a una persona. Al darlo en Ajustes y volver, el aviso se quita sin reiniciar la app, igual que al darlo desde la app. Con `adb` la app nunca sale de la pantalla y no recibe el cambio | Ninguno |
| 7 | El GPS del viaje casi no registra posiciones | La precisión _Balanced_ de `expo-location` usa el GPS en iPhone, pero en Android solo Wi-Fi y torres celulares. En el emulador, Google Play Services no encendió el GPS y no llegó ningún punto de la ruta. Además, al reabrir la app, Android seguía con las opciones viejas y pedía posición cada 2 o 3 segundos en lugar de cada minuto | En Android se pide precisión alta, y cada vez que se abre la app se vuelven a entregar las opciones. Sigue siendo un punto por minuto. Gasta más batería que antes, sin medir |
| 8 | Se pierde la foto si Android cierra la app con la cámara abierta | Pasa en teléfonos con poca memoria. La cámara deja la foto en el caché de la app, pero la app ya no sabía para qué era | La app anota para qué era la foto y la recupera al abrir otra vez el viaje, los documentos o el chat |
| 9 | El teclado tapa el campo que se está llenando y el botón de abajo | La app se dibuja de borde a borde (`edgeToEdgeEnabled`) y así Android ya no encoge la ventana al abrir el teclado. El código contaba con que sí | La pantalla y la barra de abajo suben con el teclado también en Android |
| 10 | Si se pierde la respuesta al subir una foto, el reintento la marca como no aceptada | Supabase Storage responde HTTP 400 y pone el 409 de "ya existe" en el cuerpo; la app leía solo el 400. También pasa en iPhone | La app lee el código del cuerpo. Un documento reenviado conserva su nombre de archivo y no se registra dos veces |
| 11 | En Android no llegan notificaciones push | La app no lleva `google-services.json`, y [Expo lo pide](https://docs.expo.dev/push-notifications/fcm-credentials/) para registrar el teléfono en Firebase. El registro falla sin avisar y la app sigue | La configuración ya lee el archivo de `GOOGLE_SERVICES_JSON`. Falta el proyecto de Firebase, que crea Mateo ([release.md §3.4](release.md)) |

**Mapa con calles en Android: opciones.** Precios leídos el 2026-12-16 en las páginas oficiales.

| | A. Google Maps SDK | B. MapLibre con mapas de Amazon Location |
|---|---|---|
| Qué necesita de Mateo | Una cuenta de facturación de Google Cloud y la llave de [release.md §3.7](release.md), con las huellas SHA-1 | Una llave de Amazon Location solo para mapas, limitada al paquete y a la huella SHA-1 de la app |
| Qué falta construir | Nada: el código ya está. Build nueva con la llave | Cambiar el mapa de Android a `@maplibre/maplibre-react-native` (pide React Native 0.80 o posterior y no corre en Expo Go). Build nueva |
| Costo | [Sin cargo y sin tope](https://developers.google.com/maps/billing-and-pricing/pricing) (SKU _Maps SDK_), mientras no se use un _map ID_ | [0.04 USD por cada 1,000 teselas](https://aws.amazon.com/location/pricing/) en us-east-1; estilo, letras e iconos no se cobran. Si un mapa pide 20 teselas (supuesto, sin medir), 1,000 mapas cuestan 0.80 USD |
| Condición | Los [términos de AWS, 82.5.b](https://aws.amazon.com/service-terms/), prohíben poner una ruta de HERE sobre el mapa de otro proveedor. HERE es uno de los proveedores de Amazon Location | El mapa y la ruta salen del mismo servicio |

**Recomendación: B.** A no cuesta, pero la ruta para camión (D31-E3) sale de Amazon Location o de HERE, y con esa condición no se podría dibujar sobre Google. Para usar A habría que pedir la ruta a Google, que no calcula para camión. B cuesta centavos con el uso del piloto. Mateo eligió B el 2026-12-16 (D31-E6) y se construyó en X11.

**Qué necesita de Mateo:**

1. ~~Elegir A o B.~~ B (X11).
2. Revisar la misma condición en lo que ya existe: la app de iPhone dibuja la ruta sobre Apple Maps y la web sobre Google Maps cuando usa su llave. Si el trazo viene de HERE o de Amazon Location con datos de HERE, aplica también ahí. La cláusula 82.4.a además limita a 30 días guardar resultados de rutas, y `trip_routes` los guarda sin fecha de salida.
3. Crear el proyecto de Firebase para las notificaciones de Android y cargar sus dos archivos en EAS ([release.md §3.4](release.md)). Después hace falta una build nueva.

#### X10 · Segunda revisión de la app en Android

Se agregó el 2026-12-16, al repetir todas las pruebas sobre `main` con X9 ya integrado.

| # | Problema | Causa confirmada | Arreglo |
|---|---|---|---|
| 1 | En las pantallas con encabezado (unidad, operador, viaje, carga, rutas), el teclado todavía tapaba el último campo | La pantalla se encogía según el alto del teclado sin contar el encabezado ni la franja "Sin conexión". En viaje, carga y rutas tampoco contaba la barra de abajo | `Screen` suma lo que tiene encima, y esas tres pantallas avisan que su barra sube con el teclado |
| 2 | Al abrir la app sin señal, el operador no llegaba a su viaje | El viaje está guardado en el teléfono, pero la app pedía antes el perfil al servidor. Con la sesión vencida (una hora) Supabase además responde que no hay sesión | El último perfil queda cifrado en el teléfono y abre la app sin conexión, también con la sesión vencida. Al volver la señal se lee todo otra vez. Cerrar sesión lo borra |
| 3 | Hueco bajo la franja "Sin conexión" | El margen de la barra de estado se aplicaba dos veces | El contenido bajo la franja tiene sus propios márgenes |

El perfil guardado solo decide qué pantallas abrir. Lo que se lee y se escribe lo sigue decidiendo Postgres. Un rechazo del servidor nunca usa el perfil guardado, y una versión nueva de los términos lo invalida.

#### X11 · Mapa con calles en Android

Se agregó el 2026-12-16, a petición de Mateo ("el mapa con calles lo necesitamos ya"). Es la opción B de X9 (D31-E6).

- **Mapa:** `@maplibre/maplibre-react-native` 11.5.2 con el estilo Standard de Amazon Location, claro u oscuro según la app. Está en la ruta asignada, el detalle de la carga, Viajes, el viaje en curso y liberar unidad.
- **Dentro de la página** el mapa no se mueve y la página se desplaza por encima. En una ruta de 700 km solo se alcanzan a ver las ciudades. Al tocarlo se abre en pantalla completa, donde se ven las carreteras y se puede acercar hasta las calles.
- **Solo carreteras reales:** sobre las calles la app nunca une puntos con rectas (D31-E5). Sin trazo por carretera marca los puntos y lo dice. Las posiciones del camión son puntos sueltos. En iPhone, el mapa de Apple sigue la misma regla.
- **Respaldo:** el trazo sin calles tapa el mapa hasta que hay calles dibujadas. Amazon entrega el estilo aunque la llave sea mala, así que la app no confía en que el estilo cargó: busca algo del mapa ya dibujado.
- **Llave:** `transport-<stage>-android`, solo `geo-maps:GetTile` y solo para la app ([release.md §7.6](release.md)).
- **Variable propia:** `EXPO_PUBLIC_AWS_LOCATION_API_KEY_ANDROID`. No depende de `EXPO_PUBLIC_MAPS_PROVIDER`, que en producción sigue en `google`.
- **iPhone sigue con Apple Maps:** su build no enlaza MapLibre y su JavaScript no lo carga.
- **Teselas, medidas en el emulador (Monterrey → Guadalajara):** 3 por mapa en la página, 6 en un viaje en curso (tiene dos mapas), 5 al abrir la pantalla completa y unas 39 más al acercarse hasta una calle. Amazon no manda tiempo de caché, así que se piden otra vez cada vez que se abre el mapa. A 0.04 USD por cada 1,000, abrir 1,000 viajes en curso cuesta 0.24 USD, 0.44 USD si en todos se abre la pantalla completa y 2 USD si además en todos se llega hasta una calle.
- **Tamaño:** el APK para arm64 crece 12.4 MB (de 61.2 a 73.5), y el JavaScript, 0.1 MB.

#### X13 🔒 · Ruta de la carga por carretera (D31-E5)

Se agregó el 2026-12-16. Con el mapa de calles de Amazon en producción, Mateo abrió una carga Monterrey → Guadalajara y vio una línea recta que cruzaba la ciudad.

- **Servidor:** `trip-route-path` acepta también `{ loadId }`. `request_load_route_path` corre con los permisos de quien llama (lee la carga o recibe `42501`), `load_route_points_service` da los puntos y el camión, y la función contesta el trazo con kilómetros y casetas. No se guarda nada en la carga.
- **Costo:** una petición a Amazon la primera vez. Después sale de `route_path_cache` durante 30 días, también para otra carga con los mismos puntos y el mismo tipo de unidad y peso.
- **Web:** `LoadRouteMap` en el detalle de la carga del transportista y del cliente. Ningún mapa con calles une puntos con rectas: las posiciones del viaje son puntos sueltos. El dibujo sin calles conserva su línea punteada.
- **App:** su detalle de la carga usa lo mismo desde X11. Si el viaje ya tiene su trazo, muestra ese.

---

## 3. Mapa especializado en transporte (pendiente de investigar)

Esta ola usa Google Maps para mostrar y navegar la ruta. Lo que pidió JP (desvíos por accidentes tipo Waze, con restricciones de camión) no lo da Google Maps para camiones. Punto de partida para la investigación de Mateo, **sin verificar todavía**:

| Opción | Qué daría | Duda |
|---|---|---|
| HERE Routing | Perfil de camión (peso, altura, materiales), costo de casetas, tráfico | Cobertura y precios de casetas en México; costo |
| TomTom Routing | Perfil de camión y tráfico | Igual |
| Google Routes | Tráfico y casetas para auto | Sin perfil de camión |
| TruckMap / Trucker Path | Apps para el operador | No parecen ofrecer SDK para integrarlas; enfocadas en EE. UU. |
| Waze | Desvíos en vivo | Solo enlace para abrir la app; sin perfil de camión |

Hasta decidir, las casetas y los avisos salen del catálogo propio (H4).

---

## 4. Preguntas abiertas

- **JP:** secciones exactas del Coordinador y del Operador; borrador de términos; qué significa "obligatoria" en la operación (¿basta con que el operador la confirme, o se quiere alerta al desviarse?).
- **Mateo:** llaves de Google Maps para Android e iOS; ¿se desmontan después las Edge Functions de Stripe en producción? Los pasos de las dos cosas están en [release.md §3.7 y §3.8](release.md).

---

## 5. Seguimiento consolidado (T4)

Lo que T1–T4 dejaron anotado en sus PR (#130, #131, #132 y el de T4), ya sin repetidos. Lo que T4 cerró no aparece: el nombre de la unidad interna en la vista previa de la invitación, el copy y los helpers de la suscripción y del selector que quedaron sin uso, `producto-v1.md`, `seguridad.md` y `release.md`.

### Pasos de Mateo (paneles externos)

| Paso | Dónde | Detalle |
|---|---|---|
| Llaves de Google Maps: web, Android, iOS y servidor, con sus APIs y restricciones | Google Cloud, Vercel, EAS y Supabase | [release.md §3.7](release.md) |
| Volver a desplegar la web y sacar una build nueva de la app después de cargar las llaves | Actions → _Deploy production_ y _Mobile release_ | Las llaves se incrustan al compilar |
| Publicar la build de T3 junto con la ola | TestFlight y Play (interna) | Las builds anteriores no saben confirmar la ruta: en un viaje **nuevo** con corredor (hoy, Monterrey ↔ Guadalajara) su operador no puede registrar la salida hasta actualizar |
| Edge Functions de Stripe: comprobar que producción no tiene sus secretos; decidir si se desmontan | Supabase y, si existe, Stripe | [release.md §3.8](release.md) |
| Apagar los stacks viejos `transport-s2` y `transport-s3` de la Mac del piloto, si siguen encendidos | Docker de la Mac | Con ellos Docker (8 GB) se queda sin memoria al correr los E2E |

### Decisiones pendientes

- ~~**JP:** qué significa "obligatoria"~~: respondido el 2026-12-04, alerta al desviarse (D31-E2, bloque T5).
- **JP:** secciones exactas del Coordinador y del Operador; borrador de términos.
- **Mateo:** el mapa especializado en transporte (§3) y si se desmontan las funciones de Stripe.

### Mejoras para una ola siguiente

- **Trazo por carretera en la app.** Hoy une los extremos de los tramos con rectas y lo dice. Hace falta guardar la geometría del corredor en el catálogo, o pedirla del lado del servidor con Routes: las llaves del SDK móvil no sirven para Directions.
- **Trazo de la web con Routes.** Usa `DirectionsService` de Maps JavaScript, que depende de Directions API, un servicio que Google lista como _Legacy_. Con la geometría guardada del punto anterior, la web tampoco la necesitaría.
- **"Abrir en Google Maps" con el viaje en tránsito:** hoy sale desde la recolección; convendría salir desde la posición actual y quitar los puntos ya pasados.
- **Tema oscuro del mapa de Google en la app** (Apple Maps ya sigue el tema).
- **Rechazo de `register_company` a la lista de unidades** (`authCopy.businessUnits.rejected`): en la app cae en el error genérico. El formulario valida lo mismo antes, así que solo pasaría con una build vieja.
- **Avisos de cobro en cola:** los que estaban en cola de envío para un Coordinador en el minuto del despliegue de T1 todavía se enviaron; después ya no se generan. No requiere acción.
- **Borrar el backend de la suscripción** (tablas, planes, RPC de servicio y las tres funciones): fuera de esta ola a propósito (§0.1); se haría con un PR propio después de la decisión de Mateo.
- **Next.js 16.4.1:** el CLI avisa de una vulnerabilidad conocida al compilar y recomienda actualizar. Conviene un PR aparte.
- **Capturas de T2** (`assets/T2-screenshots`): quedaron pendientes en su PR por falta de memoria para un stack local; las pantallas están cubiertas por Playwright.
