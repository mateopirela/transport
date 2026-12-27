# App móvil (Transportista y Operador)

Expo + Expo Router (B17). Se usa siempre una **build de desarrollo** (`expo-dev-client`), no Expo Go: la ubicación en segundo plano de B22 no corre en Expo Go.

## Configuración

Expo lee las variables de `apps/mobile/.env` (no se sube al repo; ver `.env.example` en la raíz):

```sh
EXPO_PUBLIC_SUPABASE_URL=http://127.0.0.1:54321   # simulador iOS; Android: http://10.0.2.2:54321; teléfono: IP de la LAN
EXPO_PUBLIC_SUPABASE_ANON_KEY=<anon key que imprime `supabase start`>
EXPO_PUBLIC_EAS_PROJECT_ID=                        # opcional: sin él no hay push token
```

Sin URL o sin anon key la app muestra "Falta configuración" en lugar de fallar. Las builds de release solo aceptan `https`.

## Desarrollo

```sh
supabase start                 # desde la raíz del repo
pnpm --filter @transport/mobile ios       # compila la build de desarrollo y la instala en el simulador (Xcode)
pnpm --filter @transport/mobile android   # igual en Android (Android SDK)
pnpm --filter @transport/mobile start     # solo el bundler, para una build ya instalada
```

Con EAS (cuando exista la cuenta): `eas build --profile development` (dispositivo), `development-simulator`, `preview` (distribución interna) y `production`. Ver `eas.json`.

## Autenticación

- La sesión de Supabase se guarda en el Keychain / Keystore con `expo-secure-store`, partida en fragmentos de menos de 2 KB (`src/lib/chunked-storage.ts`). Android no respalda los datos de la app (`allowBackup: false`).
- Flujo PKCE: el enlace de confirmación de correo abre `transport://auth/callback?code=…`, que solo sirve en el teléfono donde se creó la cuenta. Ese URL debe estar en `auth.additional_redirect_urls` del proyecto de Supabase.
- Transportista: crea su cuenta y después registra su empresa (`create_company`), que queda "en revisión".
- Operador (D15): abre `transport://invite?code=…` (o escribe el código), crea su cuenta con el correo invitado y, al tener sesión, la app acepta la invitación (`accept_operator_invitation`, B04).
- **Recuperar la contraseña (X9):** "¿Olvidaste tu contraseña?" abre `/recuperar` de la web (`EXPO_PUBLIC_SITE_URL`; sin ella no hay enlace). Los pasos dentro de la app (D49) siguen pendientes.
- **Sin conexión (X10):** la app abre con el último perfil leído (`src/lib/profile-cache.ts`) y la sesión guardada aunque haya vencido (`src/lib/stored-session.ts`); el viaje sale de su copia en el teléfono y todo se lee otra vez al volver la señal.
- Clientes y administradores ven un aviso para usar la web (D06).

## Alta del transportista y flota (B18)

- **Inicio** muestra el avance del alta: documentos de la empresa, unidades, operadores y rutas habituales.
- **Documentos** (empresa, unidad u operador): foto con la cámara, foto de la galería o PDF. Las fotos se reducen a 2000 px por lado y se guardan como JPEG (`src/lib/document-upload.ts`); el archivo se sube al bucket privado `documents` y se registra con `submit_document`. Al enviar la Constancia de Situación Fiscal, un aviso dice que se consulta al SAT, solo si el administrador prendió esa comprobación (M3).
- **Flota** (pestaña; T3, D52): Unidades, Operadores y, para el Gerente, Coordinadores, con un filtro por unidad de negocio cuando hay varias. "Unidad de negocio" solo aparece aquí y en "Mi empresa" (D19-E2); la unidad interna de una empresa que no registró ninguna nunca se nombra (D19-E1). Sin suscripción (D24-E2) y "Cobranza" solo para el Gerente (D53).
- **Unidades**: alta, edición, baja, documentos y disponibilidad (`set_vehicle_availability`). Una unidad con un documento obligatorio vencido aparece como "No disponible" y el servidor rechaza marcarla disponible (`vehicle_expired_requirements`).
- **Operadores** (en "Flota"): alta, edición, baja, documentos e invitación (`create_operator_invitation`): el código solo se muestra al generarlo y se comparte como enlace `transport://invite?code=…`.
- **Rutas habituales** y la ciudad de disponibilidad se eligen de una lista de ciudades del corredor (`CITY_PRESETS` en `@transport/shared`) mientras no exista la clave de Google Places.

## GPS en segundo plano del operador (B22)

- **Consentimiento** (`app/(operator)/location-consent.tsx`): explica qué se comparte, cuándo y con quién, con el aviso de privacidad (LFPDPPP). Al aceptar se registra en `location_consents` (`record_location_consent`, con la versión del texto y la plataforma) y solo entonces se pide el permiso del sistema "Siempre". Se retira en "Más" (`revoke_location_consent`), lo que detiene el seguimiento y borra los puntos sin enviar. El servidor rechaza puntos sin consentimiento activo.
- **Cuándo** (`trackingDecision` en `@transport/shared`): solo en estados de viaje activos (`en_route_to_pickup` … `unloading`), con consentimiento y permiso. Registrar la entrega lo detiene. Cerrar sesión lo detiene y borra la cola.
- **Cómo** (`src/lib/background-location.ts`): `expo-location` + `expo-task-manager`, precisión `Balanced` en iOS y `High` en Android (donde `Balanced` no usa el GPS, X9), un punto cada ~60 s o ~500 m (`EXPO_PUBLIC_TRACKING_INTERVAL_S` / `EXPO_PUBLIC_TRACKING_DISTANCE_M`). Android: servicio en primer plano con notificación fija. iOS: `UIBackgroundModes: location`, indicador azul y texto de "Siempre" (`permissionCopy.locationAlways`).
- **Sin señal** (`src/lib/location-store.ts`, `location-queue.ts`): cola en SQLite; se envía en lotes de hasta 500 puntos a `record_trip_locations` cuando hay 30 puntos o el más viejo tiene 5 min, y al volver a la app.
- Se prueba en un dispositivo real (no en Expo Go): ver la checklist del PR de B22.

## Incidencias sin conexión (F7)

- El reporte de incidencia del operador entra a la misma cola cifrada que los cambios de estado (`src/lib/trip-queue.ts`, `trip-sync.ts`): se guarda con su hora y se envía a `report_incident` en orden, con su id como llave idempotente (un reintento nunca la duplica). Hasta que el viaje cargado la muestra, aparece en la lista como "Pendiente de enviar".
- Sus fotos se pueden tomar antes de que se envíe: la foto guarda la llave del reporte (`incidentKey`) y `add_trip_evidence` resuelve la incidencia con `p_incident_client_event_id`. La foto espera en su cola hasta que el reporte llegó (`photoMustWait`); si el servidor rechaza el reporte, también rechaza sus fotos.
- Una incidencia no depende de los pasos del viaje: si el servidor rechaza un paso, las incidencias que siguen se envían igual, y una incidencia rechazada no descarta nada más.

## Cargas recomendadas y negociación (B19)

- **Inicio** (empresa aprobada): primero **Viajes de regreso**, las mejores cargas para cada unidad con viaje en curso (salen cerca de su destino después del fin estimado de descarga), y después **Cargas recomendadas**, la mejor unidad para cada carga, con el desglose del score (`matchExplanation`). Lo arma `buildCarrierFeed` en `@transport/shared`.
- **Recomendaciones:** por cada unidad se llama a la Edge Function `recommendations` (B08). Si la función no responde (por ejemplo, sin `supabase functions serve`), la app llama a `match_candidates` con el JWT del usuario y ordena con el mismo código puro (`recommend`), con distancias estimadas.
- **Cargas:** búsqueda de cargas abiertas por origen, destino y tipo de unidad (ciudades del corredor, `CITY_PRESETS`), y la lista de **Mis negociaciones**.
- **Detalle de carga:** mapa real con el trazo de la ruta asignada (T3, D31-E1; `react-native-maps`, [route-map.tsx](src/components/route-map.tsx)) y, debajo, las paradas con los km en vacío de la unidad compatible más cercana (`match_candidates`) y los km con carga estimados. "Abrir en Google Maps" abre la navegación pasando por los puntos intermedios del corredor (no necesita clave). Sin viaje, el trazo, los km y las casetas son los estimados para la carga (`requestLoadRoad`, X13); con viaje, los del viaje. Sin trazo, el mapa con calles solo marca los puntos (D31-E5).
- **Mapa y claves:** `EXPO_PUBLIC_GOOGLE_MAPS_API_KEY_IOS` y `EXPO_PUBLIC_GOOGLE_MAPS_API_KEY_ANDROID` se leen en [app.config.ts](app.config.ts) y quedan compiladas en la app nativa (cambiarlas pide una build nueva). iOS: con clave, Google Maps; sin clave, Apple Maps. Android: con `EXPO_PUBLIC_AWS_LOCATION_API_KEY_ANDROID`, calles de Amazon Location (abajo); sin ella, Google Maps si está su clave; sin ninguna, el trazo de la ruta sin calles ([trip-map.tsx](src/components/trip-map.tsx), X9). Con el cliente de desarrollo, Metro dice qué claves hay: si la build nativa se hizo sin la de iOS, no la pongas solo en Metro.
- **Mapa con calles en Android (X11):** [street-map.android.tsx](src/components/street-map.android.tsx) dibuja con MapLibre y Amazon Location debajo del mapa esquemático, que se quita cuando ya hay calles y vuelve si no hay llave, no hay señal o Amazon rechaza la llave. Está en todos los mapas de la app en Android: ruta asignada, detalle de la carga, Viajes, viaje en curso y liberar unidad. No se mueve con el dedo, así que la página se desplaza por encima. iPhone no enlaza MapLibre ([react-native.config.js](react-native.config.js)) y sigue igual.
- **Ruta obligatoria (D31-E1):** el viaje guarda su ruta al asignarse (`trip_routes`). El operador la ve en su viaje con "Ruta obligatoria", sus tramos ("Cuota" o "Libre") y "Abrir en Google Maps", y la confirma antes de salir ("Revisar y confirmar la ruta" → "Seguiré la ruta asignada"; `acknowledge_trip_route`, con conexión). El Gerente y el Coordinador ven en el viaje si ya la confirmó. Sin corredor en el catálogo (D31-E4) la ruta es la carretera que dibuja el proveedor, sin lista de tramos; mientras no hay trazo, la pantalla dice que todavía no está disponible y la salida no pide nada.
- **Negociación:** "Aceptar el precio propuesto" (oferta por el precio del cliente), "Negociar" (oferta o contraoferta con monto, condiciones y unidad), "Aceptar" o "Rechazar" la contraoferta del cliente y "Retirar" la oferta propia. Todo pasa por las RPC de B05, que validan actor y estado; la pantalla se actualiza por Realtime cuando el cliente responde.
- **Chat** de la negociación (B07): mensajes de texto en tiempo real (`send_message`, idempotente al reintentar) y lectura (`mark_conversation_read`). Los adjuntos que mande el cliente se indican, pero todavía no se abren desde la app.
- Para probar con la seed: `jorge.villarreal@demo.test` ve arriba la carga GDL → MTY para `CS53-01`, que está descargando en Guadalajara.

## Viajes y asignación del transportista (B20)

- **Viajes** (pestaña): los viajes ganados en secciones **Por asignar**, **En curso** (con el mapa), **Próximos** e **Historial** (entregados, cerrados y cancelados). Se actualiza al entrar y cada 60 s mientras está abierta (`trips` no está en Realtime).
- **Asignar camión y operador** (detalle del viaje): se elige la unidad y el operador; arranca con la unidad de la oferta ganadora y su operador habitual. Se puede reasignar hasta que el operador salga. La pantalla avisa antes de lo que el servidor rechazaría (operador sin cuenta, unidad con documentos vencidos o que no cumple con lo que pidió la carga, Y4) y advierte si el tipo de unidad no es el pedido o si la unidad o el operador ya tienen otro viaje (`checkAssignment` en `@transport/shared`). Todo pasa por `assign_trip` (B06).
- **Push al operador:** `assign_trip` registra el evento `assigned` y el trigger de B07 encola la notificación `trip_assigned` para el operador; el despachador (B09) la envía a sus dispositivos. La app ahora guarda el token de cada teléfono en `push_tokens` (`register_push_token`) y lo quita al cerrar sesión (`unregister_push_token`). En Android hace falta además el `google-services.json` de Firebase (`GOOGLE_SERVICES_JSON`, [release.md §3.4](../../docs/release.md)). Tocar el push abre el viaje (operador: "Viaje asignado"; transportista: el detalle). Sin `EXPO_PUBLIC_EAS_PROJECT_ID` no hay token y la app sigue funcionando sin push.
- **Monitoreo:** mapa con el origen, el destino, el trazo y la última ubicación de cada unidad en camino: con calles en Android (X11), esquemático en iPhone; "Ver ubicación en mapas" abre el punto en la app de mapas. Tras 15 min sin puntos muestra "Sin señal desde HH:MM".
- **Documentos del viaje:** Carta Porte u otro documento, en PDF o foto, al bucket privado `trip-documents` (`{trip}/{uuid}.{ext}`) y registrados con `add_trip_document` (B15). Solo se guardan (D09). El cliente los ve en la web.
- Además: línea de tiempo, incidencias, conteo de fotos de evidencia y chat del viaje.

## Verificación

```sh
pnpm --filter @transport/mobile lint
pnpm --filter @transport/mobile typecheck
pnpm --filter @transport/mobile test
pnpm --filter @transport/mobile doctor
pnpm --filter @transport/mobile export   # bundles de iOS y Android (lo corre CI)
```
