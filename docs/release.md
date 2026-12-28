# Entornos, despliegue y rollback (B27)

Runbook para llevar la plataforma a `staging` y `production`, y para regresar a la versión anterior si algo sale mal. Los workflows ya están en el repo; mientras faltan las cuentas en la nube, **se saltan con un aviso** y CI sigue en verde.

## 1. Entornos

| Entorno      | Supabase                             | Web (Vercel)                             | App móvil (EAS)                                    | Sentry        |
| ------------ | ------------------------------------ | ---------------------------------------- | -------------------------------------------------- | ------------- |
| `local`      | Docker (`supabase start`) con la seed | `pnpm dev`                               | perfil `development`                               | `development` |
| `staging`    | proyecto `transport-staging`, sin seed | despliegue _preview_ (alias opcional)    | perfil `preview` (distribución interna, APK)       | `staging`     |
| `production` | proyecto `transport-prod`, sin seed  | despliegue _production_                  | perfil `production` → TestFlight y Play (interna)  | `production`  |

- `supabase/seed.sql` son datos demo: **nunca** se cargan en la nube (los workflows no usan `--include-seed`).
- Las apps solo reciben la URL y la _anon key_ de su proyecto. La _service role_ solo existe dentro de Supabase (Edge Functions); CI usa un token de acceso personal y la contraseña de la BD, nunca la _service role_.

## 2. Qué automatiza CI

| Workflow                                                  | Cuándo                                    | Qué hace                                                                                                   |
| --------------------------------------------------------- | ----------------------------------------- | ---------------------------------------------------------------------------------------------------------- |
| [deploy-staging.yml](../.github/workflows/deploy-staging.yml) | cada merge a `main` (o manual)            | migraciones → Edge Functions → web en staging                                                              |
| [deploy-production.yml](../.github/workflows/deploy-production.yml) | cada merge a `main` | migraciones → Edge Functions → web en producción (D27; mientras no exista staging) |
| [release.yml](../.github/workflows/release.yml)           | manual, desde `main` o un tag `v*`        | lo mismo en producción, después de la aprobación del environment `production`                              |
| [mobile-release.yml](../.github/workflows/mobile-release.yml) | manual, desde `main` o un tag `v*`        | `eas build` del perfil elegido y, con `submit`, envío a TestFlight y a la pista interna de Play. Con `backend` apunta la app a AWS o a Supabase ([§7.16](#716-app-con-backend-en-aws-y-versión-mínima-aws17)) |
| [deploy-aws.yml](../.github/workflows/deploy-aws.yml) | cada merge a `main` (staging); manual (production) | CDK de `infra/` en las cuentas de AWS con OIDC (D60). Ver §7 |

Los tres usan [deploy.yml](../.github/workflows/deploy.yml) o EAS. Cada grupo de secretos se revisa antes de usarse: si falta completo, se salta con un aviso; si falta a medias, el job falla (para no desplegar la mitad).

Orden dentro de un despliegue: **migraciones → funciones → web**. Si una migración falla, no se despliega nada más.

## 3. Configuración inicial (una sola vez)

### 3.1 Supabase (dos proyectos)

1. Crear `transport-staging` y `transport-prod` en la región más cercana (p. ej. `us-east-1` o la que se acuerde). Guardar la contraseña de la BD de cada uno en el gestor de contraseñas.
2. **Auth** (Dashboard → Authentication):
   - _Site URL_: la URL pública de la web del entorno.
   - _Redirect URLs_: `https://<web>/**` y `transport://auth/callback` (app móvil).
   - Plantillas de correo: copiar las de `supabase/templates/` (confirmación, recuperación y cambio de correo, en español). Desde S1 traen el código de 6 dígitos: ver [3.6](#36-plantillas-de-correo-con-código-s1-d15-e3).
   - SMTP propio con el proveedor de email (Resend) y el dominio verificado.
3. **Secretos de Edge Functions** (Dashboard → Edge Functions → Secrets): `NOTIFICATIONS_DISPATCH_SECRET`, `GOOGLE_ROUTES_API_KEY`, `ROAD_DISTANCE_FACTOR`, `MATCHING_WEIGHTS` (opcional), `EMAIL_PROVIDER_API_KEY`, `EMAIL_FROM`, `SITE_URL`, `EXPO_ACCESS_TOKEN` (opcional), `VAPID_PUBLIC_KEY` y `VAPID_PRIVATE_KEY` ([3.13](#313-avisos-en-el-navegador-para-logística-m4-m-d2)), `SENTRY_DSN`, `SENTRY_ENVIRONMENT`, `LOG_LEVEL`. Significado de cada una en [.env.example](../.env.example).
4. Después del primer despliegue, guardar en **Vault** la URL de la función y el secreto para el cron de notificaciones (SQL Editor):
   ```sql
   select vault.create_secret('https://<ref>.supabase.co/functions/v1/dispatch-notifications', 'notifications_dispatch_url');
   select vault.create_secret('<NOTIFICATIONS_DISPATCH_SECRET>', 'notifications_dispatch_secret');
   ```
5. **Suscripción: apagada (D24-E2).** No se configura nada de Stripe: sin `STRIPE_SECRET_KEY` ni `STRIPE_WEBHOOK_SECRET` las tres funciones de cobro responden `503 billing_disabled` y no tocan nada. Qué hacer con ellas en producción: [3.8](#38-suscripción-apagada-edge-functions-de-stripe-t4-d24-e2).
6. **Facturas del flete (I5, D37; opcional mientras no haya PAC).** Sin `CFDI_PROVIDER` ni `CFDI_API_KEY`, `issue-client-cfdi` usa el proveedor `manual`: la plataforma no emite y el admin sube en `/admin/flete` el XML y el PDF del CFDI que emitió por fuera; `validate-carrier-cfdi` recibe el CFDI de cada transportista. Las dos funciones validan el XML y lo guardan en el bucket privado `invoices` (lo crea la migración). Los datos fiscales de Fulmis se capturan en `/admin/ajustes` (`fulmis.rfc`, `fulmis.legal_name`, `fulmis.tax_regime`, `fulmis.zip`); sin el RFC, los CFDI quedan "Sin validar" del lado de Fulmis. Cuando Mateo elija el PAC, su adaptador se agrega en `supabase/functions/issue-client-cfdi/provider.ts` y se cargan los dos secretos.
7. **Primer Admin:** registrarlo como usuario normal y promoverlo en el SQL Editor: `update public.profiles set role = 'admin' where id = '<uuid>';`.
8. Respaldos: en producción activar PITR (plan Pro) antes de abrir el piloto.

### 3.2 GitHub (Settings → Environments)

Crear los environments `staging` y `production` con estos **secretos** (los mismos nombres en ambos, con los valores de cada entorno):

| Secreto                 | De dónde sale                                                        |
| ----------------------- | -------------------------------------------------------------------- |
| `SUPABASE_ACCESS_TOKEN` | Supabase → Account → Access Tokens (uno por entorno, nombrado)       |
| `SUPABASE_PROJECT_REF`  | el _ref_ del proyecto (Settings → General)                           |
| `SUPABASE_DB_PASSWORD`  | la contraseña de la BD del proyecto                                  |
| `VERCEL_TOKEN`          | Vercel → Account Settings → Tokens (con alcance al equipo)           |
| `VERCEL_ORG_ID`         | `.vercel/project.json` tras `vercel link` (no se sube) o Settings    |
| `VERCEL_PROJECT_ID`     | igual que el anterior                                                |
| `EXPO_TOKEN`            | expo.dev → Access tokens (robot user)                                |

En `production`: _Deployment branches and tags_ limitado a `main` y `v*`, **sin** _Required reviewers_ mientras rija D27 (un revisor obligatorio dejaría cada despliegue automático esperando aprobación). Cuando exista staging y se revise D27, volver a exigir a Mateo como revisor. Variables (no secretas): `EAS_PROJECT_ID` a nivel repositorio (ver §3.4), `ASC_APP_ID` en `production` (id numérico de la app en App Store Connect) y, si se usa, `WEB_STAGING_ALIAS` en `staging` (p. ej. `staging.<dominio>`).

### 3.3 Vercel (web)

1. Crear el proyecto desde el repo con **Root Directory** `apps/web` (framework Next.js, pnpm).
2. Los despliegues los hace CI con el CLI. Para que producción no salga antes que las migraciones, desactivar los despliegues automáticos de Git (Settings → Git → _Ignored Build Step_: `exit 0`, o desconectar el repositorio).
3. Variables de entorno: en **Preview** las de staging y en **Production** las de producción: `NEXT_PUBLIC_SUPABASE_URL`, `NEXT_PUBLIC_SUPABASE_ANON_KEY`, `NEXT_PUBLIC_SITE_URL`, `NEXT_PUBLIC_GOOGLE_MAPS_API_KEY`, `NEXT_PUBLIC_GOOGLE_MAPS_MAP_ID` (las dos de Google Maps: [3.7](#37-google-maps-llaves-apis-y-restricciones-t4-d31-e1)), `NEXT_PUBLIC_SENTRY_DSN`, `NEXT_PUBLIC_SENTRY_ENVIRONMENT`, `NEXT_PUBLIC_SENTRY_RELEASE` (opcional), `VAPID_PUBLIC_KEY` ([3.13](#313-avisos-en-el-navegador-para-logística-m4-m-d2)) y, para subir source maps, `SENTRY_AUTH_TOKEN` (sensible), `SENTRY_ORG`, `SENTRY_PROJECT`.
4. Dominio propio para producción. El aviso de privacidad queda en `https://<dominio>/aviso-de-privacidad` y los términos en `/terminos` (los enlazan las tiendas y la app).

### 3.4 Expo / EAS y tiendas

1. `cd apps/mobile && npx eas-cli init` (crea el proyecto) → guardar el id como `EXPO_PUBLIC_EAS_PROJECT_ID` (local) y como **variable del repositorio** `EAS_PROJECT_ID` en GitHub (Settings → Variables → Actions; es público). **Mobile release** la necesita en el runner: EAS identifica el proyecto con `app.config.ts` antes de poder leer sus variables remotas.
2. Variables de EAS (expo.dev → Environment variables) en `preview` (staging) y `production`: `EXPO_PUBLIC_SUPABASE_URL` (https), `EXPO_PUBLIC_SUPABASE_ANON_KEY`, `EXPO_PUBLIC_EAS_PROJECT_ID`, `EXPO_PUBLIC_SITE_URL`, `EXPO_PUBLIC_GOOGLE_MAPS_API_KEY_IOS`, `EXPO_PUBLIC_GOOGLE_MAPS_API_KEY_ANDROID` ([3.7](#37-google-maps-llaves-apis-y-restricciones-t4-d31-e1)), `EXPO_PUBLIC_SENTRY_DSN`, `APP_BUNDLE_ID` y, como secretos, `SENTRY_AUTH_TOKEN`, `SENTRY_ORG`, `SENTRY_PROJECT`.
3. Apple Developer: crear el App ID con el bundle id, la app en App Store Connect (su id va a `ASC_APP_ID`) y una API key de App Store Connect; cargar certificados y la key con `npx eas-cli credentials` (una vez, en modo interactivo).
4. Google Play Console: crear la app, subir **a mano** el primer AAB (Google lo exige) y una cuenta de servicio con acceso a la API; cargar su JSON con `npx eas-cli credentials`. El envío usa la pista `internal` con estado `draft`; cuando la app ya tenga una versión publicada en esa pista, cambiar `releaseStatus` a `completed` en `apps/mobile/eas.json`.
5. Push en Android (X9): sin este paso, ningún teléfono Android recibe notificaciones. En [Firebase](https://console.firebase.google.com/), crear un proyecto y una app de Android con el paquete `mx.transport.app` (o el de `APP_BUNDLE_ID`). Salen dos archivos:
   - `google-services.json` (Configuración del proyecto → Tus apps): en EAS, como variable de tipo **archivo** `GOOGLE_SERVICES_JSON`, en `preview` y `production`. `app.config.ts` la lee al construir.
   - La llave de la cuenta de servicio (Configuración del proyecto → Cuentas de servicio → Generar nueva clave privada): es secreta. Cargarla con `npx eas-cli credentials` → Android → _Google Service Account_ → _Push Notifications (FCM V1)_. No va en el repo ni en una variable.
   
   Después, una build nueva. Comprobación, en un teléfono real: entrar a la app, aceptar las notificaciones y asignar un viaje a ese operador.
6. Fichas y justificación de ubicación: [tiendas.md](tiendas.md).

### 3.5 iOS 27: ciclo de vida con escenas (F11)

Con Xcode 27 / el SDK de iOS 27, UIKit cierra al abrir cualquier app que no adopte el ciclo de vida con escenas (`UIScene life cycle is required for apps built with this SDK`). El `AppDelegate.swift` que genera el prebuild de Expo 57 todavía crea la ventana con `UIScreen` y el `Info.plist` no declara escenas, así que `apps/mobile/ios` (que no se versiona) se corrige en cada prebuild con el config plugin local [`apps/mobile/plugins/with-ios-scene-lifecycle.ts`](../apps/mobile/plugins/with-ios-scene-lifecycle.ts), que envuelve la configuración en `app.config.ts`:

- `AppDelegate` pasa a ser `ExpoAppDelegate, ExpoReactNativeFactoryProvider` y ya no crea la ventana ni llama `startReactNative`: lo hace `ExpoAppSceneDelegate` de Expo, que también reenvía al `AppDelegate` los deep links (`transport://auth/callback`), los universal links y los eventos de ciclo de vida. La fábrica de React Native se sigue creando en `didFinishLaunching`, así que `expo-dev-client` funciona igual.
- `Info.plist` declara `UIApplicationSceneManifest` con una sola escena (`UIApplicationSupportsMultipleScenes = false`) cuyo delegado es `EXExpoAppSceneDelegate`.

El plugin es idempotente y **falla con un error claro** si el `AppDelegate` generado deja de tener la forma esperada o si el `Info.plist` ya trae otro manifiesto de escenas. Eso indica que Expo cambió su plantilla (por ejemplo, porque ya adopta escenas de fábrica): revisar la plantilla nueva y quitar o ajustar el plugin; sus pruebas están en `with-ios-scene-lifecycle.test.ts`. Comprobación manual: `npx expo prebuild --clean -p ios`, `npx expo run:ios` en un simulador con iOS 27 y verificar que la app llega a la pantalla de inicio de sesión.

### 3.6 Plantillas de correo con código (S1, D15-E3)

El despliegue **no** publica las plantillas ni la configuración de Auth: en un proyecto alojado viven en el panel de Supabase. Mientras no se cambien, producción sigue enviando el correo anterior (solo el enlace) y todo funciona igual, porque la web y la app aceptan **código y enlace**; el código y el reenvío con código empiezan a servir cuando Mateo haga estos pasos, en `transport-staging` y luego en `transport-prod`:

1. **Authentication → Emails → Templates → Confirm signup.** Asunto: `Confirma tu correo`. Cuerpo: pegar completo [`supabase/templates/confirmation.html`](../supabase/templates/confirmation.html). Lo que debe quedar:
   - el código: `{{ .Token }}`;
   - un solo enlace, el de la web, para cualquier dispositivo (ya no hay uno distinto para la app):
     ```text
     {{ .SiteURL }}/auth/confirm?token_hash={{ .TokenHash }}&type=email&redirect_to={{ .RedirectTo }}
     ```
2. **Authentication → Emails → Templates → Reset password.** Asunto: `Recupera tu contraseña`. Cuerpo: pegar completo [`supabase/templates/recovery.html`](../supabase/templates/recovery.html). Lleva `{{ .Token }}` y el enlace:
   ```text
   {{ .SiteURL }}/auth/confirm?token_hash={{ .TokenHash }}&type=recovery&next=/restablecer
   ```
3. **Authentication → Sign In / Providers → Email:** _Email OTP Length_ = `6` (las pantallas piden exactamente 6 dígitos) y _Email OTP Expiration_ = `3600` segundos (el correo dice "vencen en una hora"). _Confirm email_ sigue activo.
4. **Authentication → Rate Limits:** el reenvío espera 60 s entre correos en la pantalla (`RESEND_COOLDOWN_SECONDS`), igual que el mínimo de Supabase por usuario. El tope por hora es el del SMTP (Resend): con el SMTP propio, subir _Rate limit for sending emails_ a lo que permita el plan (el valor por defecto sin SMTP propio, 2 por hora, no alcanza para reenviar).
5. **Authentication → URL Configuration:** _Redirect URLs_ conserva `transport://auth/callback`. El correo ya no abre ese enlace, pero la app lo sigue mandando como `emailRedirectTo` y con él `/auth/confirm` sabe que la cuenta se creó en la app y termina en `/correo-confirmado` ("Abrir la app").

6. **Cambio de correo de un empleado del cliente (Y2).** Tres cosas, la primera antes que las demás:
   - **Authentication → Sign In / Providers → Email:** _Secure email change_ **activado** (es el valor por defecto). Con él, Supabase pide confirmar en el correo actual y en el nuevo. Apagado, bastaría el nuevo: quien encuentre una sesión abierta se quedaría con la cuenta.
   - **Authentication → Emails → Templates → Change email address.** Asunto: `Confirma el cambio de correo`. Cuerpo: pegar completo [`supabase/templates/email-change.html`](../supabase/templates/email-change.html). Lleva `{{ .Token }}`, `{{ .NewEmail }}` y el enlace:
     ```text
     {{ .SiteURL }}/confirmar-correo?token_hash={{ .TokenHash }}
     ```
   - **Authentication → URL Configuration:** _Redirect URLs_ debe cubrir `https://<web>/confirmar-correo` (el `https://<web>/**` de §3.1 lo cubre).

   Mientras no se pegue la plantilla, el cambio también funciona: Supabase manda su mensaje en inglés, solo con un enlace. Ese enlace confirma en cuanto se abre, sin botón, y termina en `/confirmar-correo`, que dice en español si falta el otro correo, si ya cambió o si el enlace venció. Pegarla importa por dos razones: el mensaje queda en español y un filtro de correo que visita los enlaces ya no puede confirmar solo.

   Comprobación en staging: con un empleado de un cliente, pedir el cambio en Mi cuenta, confirmar desde el correo nuevo, ver que todavía entra con el anterior, confirmar desde el actual y entrar con el nuevo.

Comprobación: crear una cuenta de prueba en staging, ver el correo con el código y el botón, confirmar con el código desde otro dispositivo y, con otra cuenta, con el enlace.

### 3.7 Google Maps: llaves, APIs y restricciones (T4, D31-E1)

El código **no crea** llaves ni proyectos: las lee del entorno y, si falta una, esa pantalla muestra su alternativa (última columna). Todo esto lo hace Mateo en Google Cloud Console, en **un** proyecto con facturación activa (Maps Platform la exige aunque el uso quede dentro del crédito gratuito). Son **cuatro llaves, una por plataforma**: así cada una lleva la restricción de su plataforma y se puede rotar sin tocar las demás.

| Llave (variable) | Dónde se guarda | APIs que hay que activar | Restricción de aplicación | Sin la llave |
| --- | --- | --- | --- | --- |
| Web: `NEXT_PUBLIC_GOOGLE_MAPS_API_KEY` | Vercel, _Production_ (y _Preview_ con la de staging) | **Maps JavaScript API**, **Places API (New)** y **Directions API** | _Sitios web_ (referentes HTTP): `https://<dominio>/*` y la URL de producción de Vercel | Diagrama en lugar del mapa; ciudades predefinidas en lugar del autocompletado |
| Android: `EXPO_PUBLIC_GOOGLE_MAPS_API_KEY_ANDROID` | EAS, entornos `production` y `preview` | **Maps SDK for Android** | _Apps para Android_: paquete `mx.transport.app` (o el de `APP_BUNDLE_ID`) con sus huellas SHA-1 | No hace falta: Android usa el mapa de Amazon Location (§7.6, X11). Sin ninguna de las dos, la vista esquemática de la ruta |
| iOS: `EXPO_PUBLIC_GOOGLE_MAPS_API_KEY_IOS` | EAS, entornos `production` y `preview` | **Maps SDK for iOS** | _Apps para iOS_: bundle id `mx.transport.app` (o el de `APP_BUNDLE_ID`) | Apple Maps, con el mismo trazo |
| Servidor: `GOOGLE_ROUTES_API_KEY` | Supabase → Edge Functions → Secrets | **Routes API** | Ninguna de aplicación (las Edge Functions no tienen IP fija); solo la de API | Distancia en línea recta por `ROAD_DISTANCE_FACTOR` |

Pasos:

1. **APIs y servicios → Biblioteca:** activar las seis APIs de la tabla. Nada más: no se usan Geocoding, Distance Matrix ni Maps Static.
2. **Credenciales → Crear credenciales → Clave de API**, cuatro veces. En cada una, además de la restricción de aplicación de la tabla, poner **Restricciones de API → Restringir clave** con solo las APIs de su fila. Una llave sin restricción de API sirve para cualquier servicio de pago del proyecto.
3. **Web.**
   - `Directions API` es la que traza la ruta asignada **por carretera** (detalle de la carga y del viaje). Google la lista como servicio _Legacy_; si el proyecto no deja activarla, no pasa nada grave: el mapa une los puntos del catálogo con líneas rectas y lo dice ("Trazo aproximado"). Migrar ese trazo a Routes queda en el seguimiento de la ola T ([plan-ajustes.md §5](plan-ajustes.md)).
   - `Places API (New)` es el autocompletado de direcciones al publicar una carga.
   - **Map ID** (`NEXT_PUBLIC_GOOGLE_MAPS_MAP_ID`): Google Maps Platform → Administración de mapas → crear un ID de tipo _JavaScript_, _vectorial_. Vacío usa `DEMO_MAP_ID` de Google, que sirve para probar y no para producción.
   - Los referentes van con `https://` y `/*`. No agregar `localhost` a la llave de producción: para desarrollo, otra llave restringida a `http://localhost:*/*` y `http://127.0.0.1:*/*`.
   - Las variables `NEXT_PUBLIC_*` se incrustan al compilar: después de guardarlas en Vercel hay que **volver a desplegar** (Actions → _Deploy production_, o el siguiente merge).
4. **Android.** La restricción pide el paquete y la huella **SHA-1** del certificado con el que se firma lo que el teléfono instala. Agregar las dos:
   - la del certificado de **firma de apps de Play** (Play Console → la app → Configuración → Integridad de la app → _Certificado de la clave de firma de apps_): es la que llevan las instalaciones desde Play, porque Google vuelve a firmar el AAB;
   - la del keystore de **EAS** (`npx eas-cli credentials` → Android → _Keystore_ → SHA-1): es la que llevan los APK del perfil `preview`, que se instalan sin pasar por Play.
   
   Sin la huella correcta el mapa de Android se ve en blanco (gris, con el logo de Google) y `adb logcat` dice `Authorization failure`.
5. **iOS.** Solo el bundle id. Sin esta llave la app no pierde el mapa (usa Apple Maps), así que puede esperar.
6. **Servidor.** `GOOGLE_ROUTES_API_KEY` es un secreto: va en Supabase (Edge Functions → Secrets), nunca en Vercel ni en EAS. La usa `recommendations` para la distancia por carretera, siempre a través de `route_distance_cache`.
7. **EAS.** Las dos llaves de la app se compilan dentro del binario (`apps/mobile/app.config.ts`): cambiarlas pide una **build nueva** (Actions → _Mobile release_), no basta con publicar otra vez la web. Por eso van como variables de EAS visibles en la build, no como secretos de servidor: lo que las protege es su restricción de paquete o bundle id. "Abrir en Google Maps" no usa ninguna llave.
8. **Cuotas y alertas.** En Facturación → Presupuestos y alertas, un presupuesto mensual con aviso por correo; en cada API (Cuotas), un tope diario razonable para el piloto. Con las restricciones del paso 2, una llave copiada de la web o del binario no sirve desde otro sitio ni para otra API.

Comprobación, con las llaves ya en su lugar y lo desplegado o compilado de nuevo:

- Web: el detalle de una carga Monterrey → Guadalajara muestra el mapa con el trazo sobre la carretera y la etiqueta "Ruta obligatoria"; al publicar una carga, el campo de dirección sugiere lugares. En la consola del navegador no debe aparecer `RefererNotAllowedMapError` (referente mal escrito) ni `ApiNotActivatedMapError` (falta activar una API).
- Android e iOS: el detalle de una carga y el viaje del operador muestran el mapa con el trazo de la ruta asignada.

### 3.8 Suscripción apagada: Edge Functions de Stripe (T4, D24-E2)

Desde T1 nadie paga suscripción: `assert_billing_allows` no rechaza nunca, `company_billing_state` responde lo mismo para todas las empresas y ninguna pantalla de la web ni de la app llama a `billing-checkout`, `billing-portal` ni `stripe-webhook`. Las tablas, los planes y las tres funciones **siguen en el repo y se despliegan** con cada merge (`supabase functions deploy` publica todas las de `supabase/functions/`).

**Qué hacer hoy en producción (recomendado): dejarlas desplegadas y sin secretos.**

1. Supabase → Edge Functions → Secrets del proyecto de producción: comprobar que **no existen** `STRIPE_SECRET_KEY` ni `STRIPE_WEBHOOK_SECRET`; si alguien los cargó, borrarlos. Sin ellos las tres responden `503 billing_disabled` antes de leer nada (lo prueban sus tests de Deno) y ninguna puede crear un cobro.
2. Si llegó a crearse un endpoint de webhook en Stripe para `…/functions/v1/stripe-webhook`, eliminarlo en Stripe (Developers → Webhooks) para que no reintente contra un 503. Si nunca se creó una cuenta de Stripe, no hay nada que hacer.
3. No hace falta tocar la base: no se borra ninguna tabla ni fila (plan-ajustes.md §0.1).

**Desmontarlas** (opcional, decisión de Mateo: plan-ajustes.md §4). Borrarlas a mano del panel no dura: el siguiente despliegue las vuelve a publicar. Para quitarlas de verdad hace falta un PR que borre `supabase/functions/billing-checkout`, `billing-portal` y `stripe-webhook` (y su bloque en `supabase/config.toml`) y, **después** de ese merge, una sola vez:

```sh
supabase functions delete billing-checkout --project-ref <ref>
supabase functions delete billing-portal --project-ref <ref>
supabase functions delete stripe-webhook --project-ref <ref>
```

Mientras no se decida, el costo de dejarlas es nulo: no reciben tráfico y no tienen secretos.

### 3.9 SMS para confirmar el teléfono (W1, D15-E4)

Mientras no se haga nada, todo sigue igual: el correo se confirma con código y nadie pide el teléfono. Para prenderlo, **en este orden**:

1. Crear la cuenta en Twilio y un Messaging Service (o un servicio de Verify). En Twilio → _Geo Permissions_, dejar solo México.
2. Supabase → Authentication → Sign In / Providers → **Phone**: prender el proveedor, poner las credenciales y dejar prendida la **confirmación del teléfono**. Apagada, Supabase da por confirmado cualquier número sin mandar un SMS.
3. En esa misma pantalla, el texto del SMS, en español y sin enlaces: `{{ .Code }} es tu código de Transport. No lo compartas con nadie.` Con Twilio Verify el texto sale de la plantilla del servicio de Verify, en Twilio.
4. También ahí, la longitud del código en `6` (la pantalla pide exactamente 6 dígitos) y su vencimiento en `600` segundos. El valor inicial de Supabase es de 60 segundos, muy poco si el SMS tarda.
5. Authentication → Rate Limits: el tope de SMS es de 30 por hora para todo el proyecto. Subirlo antes de prender el ajuste si ese día van a entrar más cuentas.
6. Publicar un build de la app con la ola W (Actions → _Mobile release_). Una versión anterior no tiene la pantalla del código: entra sin confirmar el teléfono, y un Coordinador que se une por enlace desde ella recibe un error.
7. Prender **Confirmar el teléfono por SMS** en `/admin/ajustes` (`auth.phone_verification`) y entrar enseguida con una cuenta propia que no sea de administrador (al admin no se le pide). Si el código no llega, apagar el ajuste.
8. Apagar **Confirm email** en Authentication → Sign In / Providers → Email. Antes conviene leer los riesgos en [seguridad.md](seguridad.md#teléfono-confirmado-por-sms-d15-e4).

Para regresar: prender "Confirm email" y apagar el ajuste.

**Otro proveedor o WhatsApp (opcional).** La Edge Function `send-sms` se conecta en Authentication → Hooks → _Send SMS hook_, con la dirección `https://<ref>.supabase.co/functions/v1/send-sms`. Supabase genera el secreto, que va en los secretos de la función como `SEND_SMS_HOOK_SECRETS`, junto con las variables `TWILIO_*` de [.env.example](../.env.example). Sin ellas responde 503 y no manda nada. No hace falta para Twilio por SMS.

### 3.9.1 Logística (W2, D39-E1)

El cliente ya no publica directo: toda carga llega a la plataforma y espera su precio. Mientras nadie tenga el rol de Logística, las atiende el administrador en `/admin/intermediadas`. Logística las atiende en `/logistica`.

1. JP crea una **cuenta aparte** de la de su empresa transportista (otro correo): se registra como cliente y no captura datos fiscales. Una cuenta con empresa no puede ser Logística.
2. Un administrador le da el rol en `/admin/usuarios`, con "Dar rol de Logística". El mismo lugar sirve para quitarlo.
3. JP entra a la web e inscribe su segundo factor.
4. La publicación directa ya no se puede volver a abrir (N-D4): el ajuste `loads.direct_publishing` está retirado.

### 3.10 Listas públicas del SAT (W1, D58)

No hay nada que configurar: cada día a las 03:20 (México) pg_cron llama a `import-sat-lists`, una vez por lista, con los secretos de Vault del despachador de notificaciones (§3.1, paso 4). Para ver cómo salió:

```sql
select list, status, error, row_count, list_date, finished_at from public.sat_list_imports order by started_at desc limit 10;
```

Una carga con `failed` deja la lista como estaba. `download_failed`: el SAT no respondió (si se repite, puede que no atienda desde la región del proyecto). `format_changed`: cambió el archivo y hay que ajustar `supabase/functions/import-sat-lists/lists.ts`. Si solo cambió la dirección, basta con `SAT_69B_CSV_URL` o `SAT_NOT_LOCATED_CSV_URL` en los secretos. Para cargarlas sin esperar al día siguiente: `select public.invoke_sat_list_imports();`.

### 3.10.1 Constancia comprobada con el SAT (M3, M-D3)

Se publica apagada. Usa los mismos secretos de Vault que §3.10; no hay variables nuevas. Se maneja en Admin → Ajustes → "Constancias".

1. Revisa con JP el aviso que verán las empresas (`companyNotice` en `packages/shared/src/copy/csf-check.ts`; también sale en Ajustes al elegir otro modo).
2. Elige "Solo comprobar". Cada 2 minutos pg_cron manda a `check-csf` las constancias pendientes, también las que ya estaban en la cola. El resultado sale junto a cada documento y nada se aprueba.
3. Mira qué contesta el SAT desde la región del proyecto:

```sql
select state, reasons, attempts, count(*) from public.document_source_checks group by 1, 2, 3 order by 4 desc;
```

`passed`, `partial` o `mismatch` quieren decir que el SAT contestó. Si todas salen `unreachable` con `sat_unreachable`, no atiende desde esa región: déjalo en "Solo comprobar" o apágalo. `sat_unexpected` es que cambió su página y hay que ajustar `parseSatValidator`.

Si casi todas salen `partial` con `printed_doubtful` o `issue_date_unread`, el PDF del SAT trae algo que el lector no espera (se probó con archivos inventados, no con constancias reales): hay que ajustar `visible.ts` o `readPrintedCsf`. Mientras tanto no se aprueba nada solo.

4. Si las respuestas cuadran con lo que ve quien revisa, elige "Comprobar y aprobar". Las constancias pendientes que ya habían pasado se vuelven a comprobar y se aprueban solas.

Las aprobadas solas salen en la cola de verificación, en "Aprobadas solas". "Regresar a revisión", en el documento, deshace una. Para apagar todo, elige "Apagado": se deja de consultar al SAT y lo ya aprobado se queda como está. Una comprobación que iba a medias termina, pero ya no aprueba.

### 3.11 Ruta de camión con HERE (W5, D31-E3)

Sin la llave, la ruta asignada sale de Google Routes (o del trazo aproximado) y la pantalla dice que no considera restricciones para camión.

1. Crear una cuenta en [platform.here.com](https://platform.here.com), un proyecto con **HERE Routing v8** y una _API key_. El plan gratuito cubre unas 5,000 rutas al mes (dato del 2026-12-09: revisarlo al contratar).
2. Revisar en el contrato si permite guardar el trazo con el viaje y 30 días en caché, que es lo que hace `trip-route-path`.
3. Supabase → Edge Functions → Secrets: `HERE_API_KEY`. No va en Vercel ni en EAS, y no hace falta volver a desplegar.
4. Comprobar: abrir un viaje asignado Monterrey ↔ Guadalajara que no haya salido. Debe decir "Ruta para camión" y mostrar las casetas de HERE junto a las del catálogo. Si sigue el trazo de Google, los registros de `trip-route-path` (Supabase → Edge Functions → Logs) dicen por qué falló HERE. Un trazo de Google se vuelve a pedir como máximo una vez por hora.
5. Si las casetas de HERE y las del catálogo difieren mucho, `/admin/carreteras` las lista en "Casetas por revisar".

### 3.12 Ola W: los pasos de Mateo, en orden

Todo está desplegado y funciona sin estos pasos. Cada uno prende lo que dice la última columna. Los pasos 4 a 6 no dependen del SMS: si Twilio tarda, se pueden hacer antes.

| # | Paso | Dónde | Mientras no se haga |
| --- | --- | --- | --- |
| 1 | Twilio (u otro proveedor de SMS) en Supabase Auth, con el texto del SMS sin enlaces, 6 dígitos y 600 segundos | [§3.9](#39-sms-para-confirmar-el-teléfono-w1-d15-e4), pasos 1 a 5 | Se confirma el correo |
| 2 | Build nuevo de la app: trae la pantalla del código, el lector del QR de la INE (módulo nativo `expo-camera`) y la foto de la carga con ubicación | Actions → _Mobile release_ | Los teléfonos siguen con la versión anterior |
| 3 | Prender `auth.phone_verification`, probar y apagar "Confirm email" | [§3.9](#39-sms-para-confirmar-el-teléfono-w1-d15-e4), pasos 7 y 8 | Se confirma el correo |
| 4 | `HERE_API_KEY` en los secretos de Supabase | [§3.11](#311-ruta-de-camión-con-here-w5-d31-e3) | La ruta es la de auto, con su aviso |
| 5 | Dar el rol de Logística a una cuenta de JP sin empresa; JP inscribe su segundo factor al entrar | [§3.9.1](#391-logística-w2-d39-e1) | El administrador cotiza cada carga en `/admin/intermediadas` |
| 6 | Comprobar que la carga diaria de las listas del SAT llega desde producción | [§3.10](#310-listas-públicas-del-sat-w1-d58) | Si falla, el admin no ve avisos del SAT |
| 7 | ~~Decidir si se paga una validación del RFC~~. Resuelto el 2026-12-14 (D58-E1): no se paga. El RFC se acepta en cualquier formato y el admin ve "RFC por revisar" cuando no tiene el formato del SAT | — | — |

### 3.13 Avisos en el navegador para Logística (M4, M-D2)

Con las llaves puestas, Logística ve "Activar avisos en este dispositivo" en `/logistica/notificaciones`. Mientras falten, el botón no aparece y la función `dispatch-notifications` omite el canal; el push de la app y el correo no cambian. No se crea ninguna cuenta.

Las llaves son un par. La privada va solo en los secretos de Supabase. La pública va en Supabase y en Vercel, y tiene que ser la misma en los dos lados.

1. Generar el par. El comando lo guarda en `~/transport-vapid.env`, legible solo para tu usuario, y muestra la pública. Si el archivo ya existe, falla y no lo toca.

   ```sh
   node -e 'const c=require("crypto"),k=c.generateKeyPairSync("ec",{namedCurve:"P-256"}).privateKey.export({format:"jwk"}),p=Buffer.concat([Buffer.from([4]),Buffer.from(k.x,"base64url"),Buffer.from(k.y,"base64url")]).toString("base64url");require("fs").writeFileSync(process.env.HOME+"/transport-vapid.env",`VAPID_PUBLIC_KEY=${p}\nVAPID_PRIVATE_KEY=${k.d}\n`,{mode:0o600,flag:"wx"});console.log(p)'
   ```

2. Poner las dos en Supabase (`<ref>` es el del proyecto). La función las lee sin volver a desplegarla.

   ```sh
   supabase secrets set --env-file ~/transport-vapid.env --project-ref <ref>
   ```

   Comprobar que `SITE_URL` esté en los secretos con la URL `https` de la web: va en la firma y Apple rechaza los avisos que no la traen.

3. Poner **solo la pública** en Vercel: proyecto `transport` → Settings → Environment Variables → `VAPID_PUBLIC_KEY`, entorno Production, con el valor que mostró el paso 1.
4. Volver a desplegar la web para que lea la variable: en Vercel, Deployments → el último de Production → Redeploy.
5. Probar: entrar como Logística, activar los avisos en Notificaciones y provocar uno (por ejemplo, que un cliente publique una carga). Llega en un minuto o dos.
6. Guardar `~/transport-vapid.env` en el gestor de contraseñas y borrar el archivo.

**iPhone y iPad:** hay que abrir la web en Safari, Compartir → "Agregar a inicio", y activar los avisos desde ese ícono.

**Apagar el canal:** quitar `VAPID_PUBLIC_KEY` de Vercel (y volver a desplegar) y las dos de Supabase. **Cambiar las llaves:** repetir los pasos. Los avisos no llegan a un dispositivo hasta que esa persona vuelve a entrar a la web, que se suscribe otra vez con la llave nueva.

## 4. Liberar una versión

Mientras rija D27 (sin staging), producción se actualiza sola:

1. Merge a `main` (con el gate D14) → **Deploy production** corre solo: migraciones → Edge Functions → web. **Deploy staging** también corre, y se salta mientras no existan sus secretos. Revisar el resumen del job (migraciones aplicadas, URL de la web).
2. Verificar en producción: iniciar sesión en la web, abrir `/aviso-de-privacidad` y recorrer el flujo que cambió.
3. App móvil (cuando haya cambios para las tiendas): subir `version` en `apps/mobile/app.config.ts` ([§7.16](#716-app-con-backend-en-aws-y-versión-mínima-aws17)), crear el tag (`git tag v2026.10.20 && git push origin v2026.10.20`, formato `vAAAA.MM.DD[-n]`) y correr Actions → **Mobile release** sobre él, perfil `production`, `submit` activado. Al terminar el procesamiento de Apple/Google, habilitar la build para los grupos de prueba. Revisar Sentry (`production`).

**Release production** (manual) queda como camino de recuperación: volver a desplegar un tag anterior con `migrate` desactivado (ver §5), o repetir un despliegue que falló a medias.

Cuando exista staging y se revise D27, el flujo vuelve a ser: merge → staging → probar ahí el flujo principal (registro → verificación → publicar → ofertar → asignar → estados y GPS → entrega) con una build `preview` → tag → **Release production** con aprobación.

### Reglas para migraciones en producción

- Las migraciones son **solo hacia adelante**: nunca se edita ni se borra una migración ya aplicada.
- Deben ser **compatibles con la versión anterior** de las apps: la web se despliega después de la BD y en los teléfonos conviven versiones viejas. Para renombrar o borrar columnas: primero agregar (_expand_), desplegar las apps, y borrar en una versión posterior (_contract_).
- Revisar en el PR cualquier `drop`, `alter ... type` o `not null` sobre tablas con datos, y cuánto bloquean las tablas grandes (`trip_locations`).

## 5. Rollback

| Qué falla                  | Cómo se regresa                                                                                                                                                                                                                                         |
| -------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Web                        | Inmediato: Vercel → Deployments → el despliegue anterior → _Instant Rollback_ (o `vercel rollback`). Después, corregir en `main`.                                                                                                                       |
| Edge Functions             | **Release production** sobre el tag anterior con `migrate` **desactivado**: vuelve a desplegar funciones y web de esa versión sin tocar la BD.                                                                                                          |
| Migración (BD)             | No hay "deshacer" automático. Se escribe una migración nueva que compense (_roll forward_), se prueba en staging y se libera. Si hubo pérdida o corrupción de datos: restaurar con PITR al minuto anterior al despliegue (Dashboard → Database → Backups). |
| App móvil                  | No hay actualizaciones OTA en la V1. iOS: en TestFlight, expirar la build mala (los testers pueden instalar la anterior). Android: Play no regresa a un `versionCode` menor, así que promover la versión anterior no sirve a quien ya instaló la mala; correr **Mobile release** sobre el tag anterior (perfil `production`, `submit` activado): `autoIncrement` con versiones remotas le da un `versionCode` mayor y reemplaza a la mala. Después, corregir y sacar otra build. |
| Secreto filtrado           | Rotarlo en su origen (Supabase, Vercel, Expo, Resend, Google), actualizar el secreto del environment y volver a desplegar. Revisar los logs de acceso.                                                                                                  |

Si un despliegue falla a la mitad (p. ej. migraciones aplicadas pero falló la web), basta con volver a correr el workflow: `db push` solo aplica lo pendiente y los demás pasos son idempotentes.

## 6. Piloto con la empresa de JP

- iOS: agregar a los operadores y al transportista como testers externos o internos en TestFlight (necesitan la app TestFlight).
- Android: agregar sus correos a la lista de testers de la pista interna y compartirles el enlace de participación.
- Antes del primer viaje real: aviso de privacidad y términos **revisados por un abogado** (hoy son borradores: `packages/shared/src/copy/legal.ts`, `draft: true`), empresa de JP aprobada por el Admin y sus documentos al día.
- **Soporte por WhatsApp (I2, D41):** el número de soporte (el WhatsApp Business de JP) **no es una variable de entorno ni va en el repo**: es el ajuste `support.whatsapp` de `platform_settings`. Después de desplegar, el Admin lo captura en la web, **Admin → Ajustes** (`/admin/ajustes`), junto con el horario opcional (`support.hours`). Mientras esté vacío, "Ayuda" no aparece en la app ni en la web; cada cambio queda en la bitácora.

## 7. AWS (D60, AWS1 a AWS14)

La migración a AWS ([plan-aws.md](plan-aws.md)) se prepara en paralelo. Producción sigue en Supabase y Vercel hasta el corte que aprueba Mateo; nada de esta sección cambia lo que ven los usuarios.

### 7.1 Cuentas y workflow

| Entorno de GitHub | Cuenta de AWS | Región | Cuándo se despliega |
| --- | --- | --- | --- |
| `staging` | `transport-staging` (319698060311) | us-east-1 | cada push a `main` |
| `production` | `transport-prod` (972602748525) | us-east-1 | solo a mano: Actions → **Deploy AWS** → _Run workflow_ → `production` (desde `main` o un tag `v*`, por la regla del environment) |

[deploy-aws.yml](../.github/workflows/deploy-aws.yml) hace, en orden:

1. Revisa que el environment tenga `AWS_DEPLOY_ROLE_ARN` y `AWS_ACCOUNT_ID` (variables, no secretos) y que el rol sea de esa cuenta. `AWS_REGION` es opcional; sin ella usa `us-east-1`.
2. Corre las pruebas de `infra/` (aserciones y cdk-nag).
3. Asume el rol `transport-github-deploy` con OIDC (`aws-actions/configure-aws-credentials`). No hay llaves de AWS en GitHub. El rol solo confía en este repo dentro de ese environment ([account-baseline.yaml](../infra/bootstrap/account-baseline.yaml)).
4. Comprueba con `sts get-caller-identity` que la cuenta es la del environment.
5. Si la cuenta no tiene el stack `CDKToolkit`, corre `cdk bootstrap` (con protección contra borrado). Si el stack existe pero quedó en un estado fallido, el job se detiene y muestra los eventos con error.
6. `cdk deploy --all --require-approval never --strict -c stage=<environment>`.
7. Aplica las migraciones a Aurora (AWS5): `infra/postgres/run-migration-task.sh` lanza la tarea de ECS del stack `TransportDatabase` dentro de la VPC, espera a que termine e imprime su log. Si la tarea falla, el job falla.

En los PR, CI corre el job `infra (cdk synth)`: las pruebas y `cdk synth --strict` de staging y producción, sin credenciales de AWS. El job `db-aws` aplica la capa de compatibilidad y las migraciones a un PostgreSQL sin Supabase y corre toda la suite pgTAP ([infra/postgres/README.md](../infra/postgres/README.md)).

**Desde el 2026-12-16 AWS está en reposo (AWS30).** Los despliegues mantienen solo los mapas y los SMS; la base, PostgREST y la web se despliegan únicamente a mano con `stacks = all` ([runbook §11](runbook-corte-aws.md)).

### 7.2 El paquete `infra/`

CDK v2 en TypeScript (`@transport/infra`). Comandos:

```sh
pnpm --filter @transport/infra test    # aserciones y cdk-nag
pnpm --filter @transport/infra synth   # cdk synth --strict de staging y producción
```

- `src/config.ts`: lo que cambia entre staging y producción. Staging pone los endpoints de interfaz en una sola AZ para gastar menos; producción, en las dos.
- `src/stacks/network-stack.ts` (`TransportNetwork`): VPC `10.40.0.0/16` en 2 AZ, subredes públicas (solo para balanceadores; nada recibe IP pública al arrancar) y privadas aisladas, **sin NAT Gateway**. Endpoint de gateway para S3 y endpoints de interfaz para Secrets Manager, ECR (API y Docker), CloudWatch Logs y STS, que solo aceptan principales de la misma cuenta. Flow logs de todo el tráfico (30 días en staging, 365 en producción). El security group por defecto queda sin reglas.
- `src/stacks/registry.ts`: cada bloque (AWS2 a AWS10) escribe su stack en su propio archivo `src/stacks/<nombre>-stack.ts`, exporta una `StackFactory` y agrega **una línea** debajo del comentario de su bloque. Cada bloque tiene su propio renglón, así que los PR en paralelo no chocan.
- cdk-nag (`AwsSolutions`) revisa todos los stacks en cada synth. Un error rompe `cdk synth` y `cdk deploy`; con `--strict` también una advertencia. Si una regla no aplica, se reconoce en el código con `Validations.of(construct).acknowledge({ id, reason })` y el motivo; nunca sin motivo.

### 7.3 Si falla

| Qué falla | Qué hacer |
| --- | --- |
| "Set AWS_DEPLOY_ROLE_ARN…" | Falta la variable en Settings → Environments → `staging`/`production`. |
| `Not authorized to perform sts:AssumeRoleWithWebIdentity` | El `sub` del token de GitHub no coincide con la condición del rol. Este repo usa _subjects_ inmutables: el `sub` es `repo:mateopirela@131885138/transport@1420122836:environment:<env>` (se consulta con `gh api repos/mateopirela/transport/actions/oidc/customization/sub`). El parámetro `GitHubRepository` del StackSet de la línea base (plan-aws.md §9) debe ser `mateopirela@131885138/transport@1420122836`. También falla si el job no corre en el environment correcto. |
| `CDKToolkit is in state ROLLBACK_COMPLETE` (u otro fallido) | El primer bootstrap falló. Leer los eventos que imprime el job, corregir la causa y borrar el stack `CDKToolkit` desde la consola de esa cuenta (lo hace Mateo; es el único paso manual). El siguiente despliegue lo vuelve a crear. |
| `cdk deploy` falla en un stack | CloudFormation regresa ese stack a su versión anterior sola. Ver el primer evento `*_FAILED` en el log del job o en la consola, corregir en un PR y hacer merge. |
| "The migration task failed" | Leer el log que imprime el paso (nombre de la migración y error de psql). La base queda en la última migración aplicada. Corregir en un PR; el siguiente despliegue aplica solo lo pendiente. Si la tarea ni arrancó (`exit code None`), el motivo viene en `stoppedReason` (por ejemplo, la imagen no se pudo bajar de ECR). |
| `compat/… changed after it was applied` | Se editó un archivo de `infra/postgres/compat/` que ya corrió. Revertir el cambio y ponerlo en un archivo nuevo. |
| Error de cdk-nag en un PR | Corregir el recurso; reconocer la regla solo si no aplica, con el motivo en el código. |

**Rollback:** se revierte el commit en `main` y el siguiente despliegue deja la infraestructura como estaba. Esto vale para cambios en stacks que siguen en la app. Si el commit revertido **agregaba** un stack, quitar su línea de `registry.ts` no lo borra: `cdk deploy --all` solo despliega los stacks que están en la app, y el viejo sigue corriendo y cobrando. Para encontrarlo, comparar la lista de stacks de CloudFormation de la cuenta (los de la app tienen la etiqueta `managed-by=cdk` y empiezan con `Transport`) con `pnpm --filter @transport/infra cdk list`; Mateo lo borra desde la consola de CloudFormation después de revisar que no guarde datos. En producción, además, el revert no se aplica solo: hay que correr **Deploy AWS** a mano con `production`. Los stacks con datos (base, archivos) tendrán protección contra borrado y políticas `RETAIN`, así que revertir no borra datos.

**Costo de staging** (alerta de presupuesto en US$100 al mes): sin NAT Gateway. Cada endpoint de interfaz cobra por hora y por AZ (alrededor de US$0.01 por hora en us-east-1, por verificar en la página de precios); con 5 endpoints en una AZ son unos US$37 al mes. El endpoint de S3 no tiene costo por hora. Aurora (AWS5) cuesta de US$0 a unos US$44 al mes según si la escritora logra pausarse; el detalle y la comparación con RDS están en [infra/postgres/README.md](../infra/postgres/README.md).

### 7.4 SMS con AWS End User Messaging (AWS3)

El stack `TransportSms` ([sms-stack.ts](../infra/src/stacks/sms-stack.ts)) se despliega con los demás. Crea:

- La *protect configuration* que solo deja salir SMS a México (un recurso personalizado con una Lambda bloquea los demás países con la lista del propio servicio) y el configuration set `transport-verification` que la usa.
- El usuario de IAM de solo envío (ruta `/transport/`, nombre `TransportSms-SupabaseSender…`) en un grupo con la política `SendTextMessage` sobre ese configuration set. **Sin llave**: la crea Mateo.
- Alarmas de gasto (50 % y 90 % del límite), de volumen por hora y de mensajes bloqueados, en un tema de SNS cifrado.
- Parámetros de SSM en `/transport/sms/*` para Cognito (AWS7).

Mientras `SEND_SMS_PROVIDER` no sea `aws` en los secretos de Supabase, nada cambia para los usuarios. Pasos de Mateo, **en staging primero** (cuenta 319698060311) y después en producción (correr **Deploy AWS** con `production` a mano):

1. **Suscribirse a las alarmas:** SNS → el tema `TransportSms-AlarmTopic…` → _Create subscription_ → correo. Confirmar el correo.
2. **Salir del sandbox y fijar el límite de gasto:** End User Messaging SMS → _Account settings_. Una cuenta nueva está en sandbox (solo manda a números verificados) y su límite es de US$1 al mes. Pedir la salida del sandbox y un límite de **US$10** en staging y **US$50** en producción (Service Quotas o un caso de soporte, en us-east-1). Las alarmas usan esas cifras ([sms-stack.ts](../infra/src/stacks/sms-stack.ts), `SMS_SETTINGS`); si se pide otro límite, cambiarlas ahí en un PR.
3. **Remitente (opcional):** México acepta sender ID sin formulario de registro. Si se quiere que el SMS diga "FULMIS", poner `senderId: 'FULMIS'` en `SMS_SETTINGS` en un PR; el stack lo pide y lo usa en el configuration set. Sin él, AWS elige con qué número mandar (**por verificar** que entregue en México sin remitente propio; si no, hace falta el sender ID o un código corto).
4. **Crear la llave:** IAM → Users → el usuario de `/transport/` → _Security credentials_ → _Create access key_ → "Application running outside AWS". No descargar el `.csv` a una carpeta sincronizada.
5. **Guardarla en Supabase** (Edge Functions → Secrets del proyecto): `AWS_SMS_ACCESS_KEY_ID`, `AWS_SMS_SECRET_ACCESS_KEY` y `SEND_SMS_PROVIDER=aws`. Las demás `AWS_SMS_*` de [.env.example](../.env.example) son opcionales. El hook ya debe estar conectado (§3.9, "Otro proveedor") con `SEND_SMS_HOOK_SECRETS`.
6. **Probar:** confirmar un teléfono propio desde la app. Si no llega, los logs de `send-sms` dicen el tipo de error (`AccessDeniedException`, `ValidationException`…). Para confirmar que la llave no sirve sin el configuration set, correr con ella `aws pinpoint-sms-voice-v2 send-text-message --destination-phone-number +52… --message-body prueba --dry-run`: debe responder `AccessDeniedException`.
7. **Rotar la llave** cada 90 días o si se filtra: crear la nueva, cambiar los secretos de Supabase, borrar la vieja. Para volver a Twilio basta con quitar `SEND_SMS_PROVIDER` (o ponerlo en `twilio`).

Cognito (AWS7) manda sus SMS directo por End User Messaging con el configuration set `transport-verification` (§7.6). El stack `TransportAuth` además fija esta *protect configuration* como la de la cuenta (`SetAccountDefaultProtectConfiguration`, con un recurso personalizado), así que cualquier SMS de la cuenta solo llega a México, pase o no por el configuration set. Hizo falta porque Cognito rechazó el rol limitado al configuration set.

### 7.6 Acceso con Cognito (AWS7)

El stack `TransportAuth` ([auth-stack.ts](../infra/src/stacks/auth-stack.ts)) se despliega con los demás. **Nadie lo usa** mientras la web y la app no tengan `AUTH_BACKEND=cognito` (y la app `EXPO_PUBLIC_AUTH_BACKEND=cognito`); producción sigue en Supabase Auth hasta el corte (AWS11). Crea:

- El grupo de usuarios: se entra con correo o teléfono (E.164) y contraseña; la política es la de la plataforma (8 caracteres con letras y números; Cognito solo exige el número y las apps validan la letra). TOTP opcional, que la plataforma exige al admin y a Logística (D46). SMS MFA también queda activado en el grupo porque Cognito lo exige con SMS configurado y MFA opcional; las apps nunca lo activan para una cuenta, y una cuenta que lo tenga activo recibe `aal1` aunque también tenga TOTP. Sin dispositivos recordados (cada inicio de sesión de una cuenta con TOTP pide el código). Bloqueo propio de Cognito tras intentos fallidos; en producción, además, protección contra amenazas (plan Plus). Staging usa el plan Essentials.
- SMS de verificación directo por End User Messaging (sin SNS), con el configuration set de AWS3. El rol que asume Cognito solo tiene `sms-voice:SendTextMessage`, sobre `*`: Cognito no aceptó el rol limitado al configuration set. Para que igual solo lleguen a México, la *protect configuration* de AWS3 queda como la de toda la cuenta. Por verificar: qué recursos revisa Cognito al validar el rol (el configuration set, la protect configuration o la identidad de origen) para volver a acotarlo.
- *Pre token generation* (versión 2 del evento): pone en el token de acceso `role = authenticated`, `app_user_id` (el uuid de la plataforma) y `aal` (`aal2` solo en un inicio de sesión de una cuenta con TOTP activo, nunca en un refresh; `is_admin()` lo exige). Es lo que leen PostgREST (AWS8) y `auth.uid()` de AWS5.
- *Migrate user*: la primera vez que alguien entra a Cognito con su contraseña de siempre, el trigger la comprueba contra Supabase Auth (`/auth/v1/token`) y crea la cuenta con su mismo uuid (`custom:app_user_id`, inmutable y que ninguna app puede escribir). No migra cuentas en masa. Desde AWS12 también mueve una cuenta cuando su dueño pide recuperar la contraseña: la busca con la API de administración de Supabase (`/auth/v1/admin/users`, llave service role) y la crea con su uuid y su correo confirmado; Cognito le manda el código a ese correo. Rechaza las cuentas con segundo factor (ver abajo) y, en la recuperación, las que Supabase no tiene o cuyo correo nunca confirmó. La cuenta queda con la contraseña que Supabase aceptó, aunque sea anterior a la política actual.
- *Pre sign-up* (AWS12): rechaza un registro con un correo que todavía existe en Supabase (la cuenta se mueve al entrar, no se duplica). Sin valores en el secreto deja pasar (no hay Supabase que revisar); con valores pero sin llave service role, o si Supabase no responde, rechaza. Desde AWS22 hace la misma revisión con los operadores que crea `redeem-invitation` y rechaza registros públicos con el correo sintético de un teléfono (`@tel.transport.invalid`).
- Atributo `custom:signup` (AWS12): lo que eligió el formulario de registro (rol, nombre, teléfono, términos, la empresa pendiente), como los metadatos de usuario de Supabase. Lo escribe la app al registrarse; Postgres solo toma las llaves de un registro público y las valida igual que en Supabase.
- Registro con Cognito (AWS12), solo con `AUTH_BACKEND=cognito` y `DATA_BACKEND=aws` (en la app, las variables `EXPO_PUBLIC_*`): Cognito manda un código de 6 dígitos al correo y se escribe en `/verificar-correo` (en la app, en la misma pantalla del registro). Al entrar, la web y la app llaman a `public.cognito_sync_account` ([09_cognito_accounts.sql](../infra/postgres/compat/09_cognito_accounts.sql)) con el token de acceso: crea la fila de `auth.users` (y con ella el perfil) con el correo y el teléfono que Cognito verificó, y registra la empresa pendiente. El teléfono se confirma después por SMS en `/confirmar-telefono` cuando el ajuste `auth.phone_verification` está prendido (D15-E4); mientras la cuenta de SMS siga en sandbox se deja apagado y basta el correo (W1). La recuperación es con código en `/recuperar` y `/recuperar/codigo`; el cambio de contraseña con sesión pide la actual. Con los datos en Supabase el registro sigue en Supabase, como en AWS7.
- Dos app clients públicos (`transport-web` y `transport-mobile`), sin secreto, solo con el flujo de contraseña (el que necesita la migración) y refresh; tokens de 1 hora y refresh de 30 días, revocables.
- Parámetros de SSM en `/transport/auth/*` (id del grupo, app clients, issuer y JWKS) y las mismas salidas en el stack.

Pasos de Mateo, **en staging primero**:

1. **Llenar el secreto de la migración:** Secrets Manager → `SupabaseMigrationSecret…` → _Retrieve secret value_ → _Edit_ → texto plano `{"url":"https://<proyecto>.supabase.co","anonKey":"<llave anon>","serviceRoleKey":"<llave service role>"}`. La llave anon la usa el inicio de sesión; la service role (AWS12) solo la usan *Pre sign-up* y la recuperación para buscar cuentas con `GET /auth/v1/admin/users`, desde Lambdas que solo invoca Cognito. Sin `serviceRoleKey` el registro en Cognito queda cerrado y la recuperación de cuentas no movidas no funciona. Hasta llenar el secreto el inicio de sesión rechaza a todos. Solo acepta URLs `https://`. Al apagar Supabase (runbook §7) el secreto se vacía y la llave service role se rota.
2. **Probar con una cuenta de prueba:** con las variables `AUTH_BACKEND=cognito`, `COGNITO_REGION=us-east-1` y `COGNITO_WEB_CLIENT_ID=<…/web-client-id>` en una web local, entrar con una cuenta que exista en Supabase. Cognito → _Users_ debe mostrarla con `custom:app_user_id` igual a su id de Supabase. Sin PostgREST (AWS8) la web todavía no muestra los datos de esa sesión.
3. **Correos:** Cognito manda los códigos por correo con su remitente propio (límite de 50 al día). Mateo decidió el 2026-12-14 no tener dominio propio por ahora; después pidió dejar listo el envío con Amazon SES (AWS19) para cuando lo haya. Mientras `SES_DOMAIN` esté vacía, Cognito sigue con su remitente y sin SES ([§7.14](#714-correos-de-cognito-con-ses-y-dominio-propio-aws19)).
4. **Admin y Logística:** sus cuentas tienen TOTP en Supabase y el trigger no las migra (quien conozca la contraseña podría activar su propio TOTP en Cognito). Se mueven a mano en el ensayo del corte (AWS11): `aws cognito-idp admin-create-user` con su correo verificado, `custom:app_user_id` = su id de Supabase y `--message-action SUPPRESS`, y luego `admin-set-user-password --permanent` con una contraseña al azar (sin eso Cognito no manda el código de recuperación, [runbook §2 paso 6](runbook-corte-aws.md)); después entran con "¿Olvidaste tu contraseña?" (con Cognito desde AWS12) y activan TOTP en `/segundo-factor`.

Riesgos y límites:

- Quien no entre antes de apagar Supabase tendrá que restablecer su contraseña (§7 de [plan-aws.md](plan-aws.md)); mientras Supabase exista, la recuperación mueve la cuenta (AWS12).
- *Pre sign-up* deja saber si un correo tiene cuenta en Supabase, igual que el error de correo repetido de Supabase y de Cognito.

### 7.5 Web en AWS Amplify (AWS4 y AWS16)

La web en Amplify, **sin tráfico hasta el corte**: los usuarios siguen en Vercel. No hay dominio propio (decisión de Mateo, 2026-12-14), así que se usa la dirección de Amplify.

| | Staging | Producción (AWS16) |
| --- | --- | --- |
| Cuándo se despliega | Cada push a `main` | Solo a mano: Deploy AWS → _Run workflow_ → `production` |
| App y entorno de Amplify | `transport-web`, `preview` | `transport`, `production` |
| Dirección | `https://preview-x3h3--transport-web.amplify.app` | `https://transport.amplify.app` |
| Datos, acceso, archivos y mapas | Lo que digan las variables de Supabase del environment; el ensayo (AWS11) la apunta a AWS | Todo en AWS, sin variables de Supabase |
| Quién la puede abrir | Quien tenga la contraseña de acceso | Cualquiera con la dirección |

**Por qué no es CDK:** el único recurso de Amplify que tiene CloudFormation (y por lo tanto CDK) es el de Amplify Hosting clásico (`AWS::Amplify::App`), y su documentación lo limita a Next.js 15. La web usa Next.js 16.4 con `proxy.ts`. La versión actual de AWS Amplify (CLI `aws amplifygen3`) sí soporta Next.js 16.2 o posterior y `proxy.ts` (corre en su propio cómputo, antes del caché), pero su app y sus entornos no tienen recurso de CloudFormation. Por eso el job `web` de [deploy-aws.yml](../.github/workflows/deploy-aws.yml) despliega con esa CLI, con el rol OIDC de cada environment. El stack `TransportWeb` de `infra/` (solo staging) guarda nada más la contraseña de acceso.

Qué hace el job `web`, después de que el job `deploy` termina bien:

1. Comprueba que la cuenta y el rol del environment sean los de ese entorno (los números de cuenta están escritos en el workflow). En staging, además, que la llave de Supabase no sea secreta (`sb_secret_…` o un JWT con `role: service_role`): lo que empieza con `NEXT_PUBLIC_` queda en el JavaScript que descarga cualquiera.
2. Instala la AWS CLI v2 más reciente (la del runner puede no traer `amplifygen3`) y asume el rol. En producción lee los datos públicos de los stacks: app client de Cognito, URL del API de datos, host de tiempo real y la llave web de Amazon Location. Si falta uno, se detiene.
3. Compila con [scripts/amplify-web-build.sh](../scripts/amplify-web-build.sh) **sin las credenciales de AWS ni el token OIDC** del job: instala con `node_modules` plano (`nodeLinker=hoisted`, solo en ese comando; el adaptador no puede empaquetar los enlaces del almacén aislado de pnpm para el cómputo de `proxy.ts`), corre el adaptador de Next.js de Amplify (`@aws-amplifygen3/adapter-nextjs`, fijo en el lockfile) y revisa que `.amplify/deployment-manifest.json` traiga el cómputo del servidor y el de `proxy.ts`, en Node.js 24.
4. En producción crea la app si no existe y pone las variables del servidor (`AUTH_BACKEND=cognito`, `DATA_BACKEND=aws`, `COGNITO_REGION`, `COGNITO_WEB_CLIENT_ID` y `DATA_URL`). En staging pone una contraseña de acceso nueva.
5. `aws amplifygen3 deploy --prebuilt` desde `apps/web`. Sube lo compilado y espera a que termine. Si la dirección no es la de [infra/src/web-origins.ts](../infra/src/web-origins.ts), falla: la llave de mapas (`WEB_REFERERS`) y el CORS de S3 (`webOrigins`) salen de ese archivo.
6. Prueba de humo: `/login` responde 200 y una ruta sin página (`/amplify-smoke-proxy-check`) redirige a `/login?next=…`. Esa redirección solo la hace `proxy.ts`; sin él la ruta da 404 (con `/cliente` no se notaría, porque su layout redirige igual). En staging, sin la contraseña todo responde 401; en producción `/login` no muestra "no está configurado". La dirección queda en el resumen del job.

**Contraseña de acceso de staging (AWS16).** El navegador pide usuario (`transport`) y contraseña antes de mostrar cualquier página. La revisa `proxy.ts` ([web-access.ts](../apps/web/src/lib/web-access.ts)) con la variable secreta `WEB_ACCESS_PASSWORD`; sin la variable (producción, Vercel, local) no pide nada. Cambia en cada despliegue. Para leerla: Secrets Manager de `transport-staging` → `WebAccessSecret…` → _Retrieve secret value_. Se hizo así porque el control de acceso propio de Amplify no acepta contraseñas ni deja pasar a las pruebas automáticas, y una lista de IP pide un web ACL propio, que es de un plan de pago. Límites: no tapa el JavaScript de `/_next/static` (el código de este repo, que es público) ni los despliegues anteriores a AWS16, que siguen en su propia dirección (runbook-corte-aws.md §9, "De AWS16").

**Primer despliegue a producción.** La app se llama `transport` (Mateo, 2026-12-15): es lo que verán los usuarios en la dirección y una app no se puede renombrar. Para otro nombre se cambian juntos `app=` en deploy-aws.yml y `production` en `web-origins.ts`. Si el primer intento falla con `ROLE_NOT_ASSUMABLE`, volver a correrlo: Amplify a veces tarda en poder usar el rol recién creado. Si falla porque la dirección trae un sufijo (alguien ya tenía el nombre), poner en `web-origins.ts` la que dice el error, hacer merge y volver a correr.

En los PR, CI corre `web (amplify build)`: el mismo script, sin credenciales ni despliegue.

**Variables de staging** (Settings → Environments → `staging` → _Variables_, no secretos; son las mismas que ya recibe cualquier navegador). Producción no las usa aunque existan. `NEXT_PUBLIC_SENTRY_DSN` es opcional en los dos environments: sin ella la web no reporta a Sentry.

| Variable | Valor |
| --- | --- |
| `NEXT_PUBLIC_SUPABASE_URL` | URL del proyecto de Supabase (hoy el de producción: no hay uno de pruebas) |
| `NEXT_PUBLIC_SUPABASE_ANON_KEY` | Llave anon (publishable) de ese proyecto. **Nunca** la service role ni una `sb_secret_…`: el job la rechaza |

Sin ellas la web se despliega igual y muestra su aviso de "sin configurar" (nadie puede iniciar sesión), lo que basta para probar que Next.js 16.4 y `proxy.ts` corren en Amplify. Con ellas, la copia en Amplify habla con el Supabase de producción con la misma llave pública y las mismas reglas (RLS) que la web de Vercel. Los correos de Auth siguen apuntando a la URL de Vercel: la de Amplify no está en la lista de redirecciones de Supabase y no se agrega mientras sea de prueba.

**Si falla:**

| Qué falla | Qué hacer |
| --- | --- |
| `web (amplify build)` en un PR | Leer el error del adaptador. Si es un paquete que el cómputo de `proxy.ts` no puede empaquetar, revisar que la instalación sea plana (el script falla si encuentra el almacén aislado). |
| La web responde 401 con la contraseña de Secrets Manager | El navegador guardó la de un despliegue anterior: abrir una ventana privada. Si sigue, volver a correr Deploy AWS para staging. |
| `aws: error: argument command: Invalid choice` con `amplifygen3` | La CLI instalada es vieja; el paso "Install the latest AWS CLI v2" debió actualizarla. |
| El despliegue falla | `aws amplifygen3 logs get --app transport-web -e preview --log-type build -d <id>` con credenciales de la cuenta de staging (las tiene Mateo; en producción, `--app transport -e production`), o el enlace `Monitor:` del log del job. |
| La prueba de humo falla | `aws amplifygen3 logs get --app transport-web -e preview` (log de ejecución) y `--log-type access`. |

**Costo:** el plan Basic de Amplify no cobra cuota fija; se paga por uso (solicitudes, cómputo y transferencia), casi cero sin tráfico (por verificar en la página de precios). La app crea su propio rol de IAM por entorno para compilar del lado de Amplify, que este repo no usa.

**Para apagarlo:** Mateo borra la app `transport-web` en la consola de Amplify de la cuenta de staging (o `aws amplifygen3 app delete --app transport-web --yes`) y quita el job `web`.

### 7.6 Amazon Location (AWS2)

El stack `TransportLocation` ([location-stack.ts](../infra/src/stacks/location-stack.ts)) crea tres llaves de API de Amazon Location por cuenta. No crea mapas, índices ni calculadoras: Amazon Location v2 no los necesita. Producción sigue con Google y HERE mientras `MAPS_PROVIDER` no diga `aws`.

| Llave | Acciones | Restricción | Dónde va |
| --- | --- | --- | --- |
| `transport-<stage>-web` | `geo-maps:GetTile`, `geo-places:Autocomplete`, `geo-places:GetPlace` | Referer: en staging `localhost:3020` y `127.0.0.1:3020`; en producción `transport-five-delta.vercel.app`; en las dos, la web de Amplify de la cuenta (AWS16) | `NEXT_PUBLIC_AWS_LOCATION_API_KEY` de la web (Vercel o Amplify), con `NEXT_PUBLIC_MAPS_PROVIDER=aws` |
| `transport-<stage>-server` | `geo-routes:CalculateRoutes` | Ninguna de origen: nunca sale del servidor | Secreto `AWS_LOCATION_API_KEY` de las Edge Functions, con `MAPS_PROVIDER=aws` |
| `transport-<stage>-android` (X11) | `geo-maps:GetTile` | App de Android: paquete `mx.transport.app` y la huella SHA-1 del certificado de EAS ([android-app.ts](../infra/src/android-app.ts)) | `EXPO_PUBLIC_AWS_LOCATION_API_KEY_ANDROID` en EAS |

Pasos de Mateo para probarlo en staging (después del despliegue de este bloque):

1. Si la cuenta lo pide, activar Amazon Location Service en la consola de `transport-staging` (us-east-1).
2. Leer el valor de cada llave en la consola (Amazon Location → API keys) o con `aws location describe-key --key-name transport-staging-web --query Key --output text`, con una sesión de esa cuenta. No pegarlo en el repo ni en un issue.
3. Web local o de staging: `NEXT_PUBLIC_MAPS_PROVIDER=aws` y `NEXT_PUBLIC_AWS_LOCATION_API_KEY=<llave web>`. Se compilan en el build: hay que volver a construir.
4. Edge Functions del proyecto de Supabase de staging: secretos `MAPS_PROVIDER=aws` y `AWS_LOCATION_API_KEY=<llave de servidor>`. No hace falta volver a desplegar.
5. Comprobar: el detalle de una carga sin viaje dibuja su ruta por carretera con kilómetros y casetas (D31-E5); el formulario de carga sugiere direcciones mientras se escribe; los mapas dibujan con el estilo de Amazon (con la capa de camión); un viaje asignado Monterrey ↔ Guadalajara dice "Ruta para camión" y, si Amazon da casetas para ese corredor (**por verificar**), "Casetas según Amazon Location". Si no, los registros de `trip-route-path` dicen por qué (el estado HTTP o el código del aviso) y el viaje usa HERE o Google.

**Mapa con calles en Android (X11).** La app dibuja con MapLibre cuando la build trae `EXPO_PUBLIC_AWS_LOCATION_API_KEY_ANDROID`, con cualquier backend y sin mirar `EXPO_PUBLIC_MAPS_PROVIDER`. `eas-env.ts` no escribe esta variable ni la borra. Sin ella, la app dibuja la ruta sin calles. Pasos, una vez por cuenta:

1. Desplegar `TransportLocation`. Staging sale solo con el merge a `main`. Producción: Actions → Deploy AWS → Run workflow → `production`, `stacks = needed`.
2. Comprobar la restricción. Los códigos esperados son 200 con los encabezados y 403 sin ellos. La llave se queda en la variable de la terminal:

   ```sh
   KEY=$(aws location describe-key --key-name transport-production-android --region us-east-1 --profile <perfil> --query Key --output text)
   TILE=https://maps.geo.us-east-1.amazonaws.com/v2/tiles/vector.basemap/5/6/13
   curl -s -o /dev/null -w '%{http_code}\n' "$TILE?key=$KEY" -H 'X-Android-Package: mx.transport.app' -H 'X-Android-Cert: F9:EC:89:1C:CF:48:BE:7D:1A:84:6F:9D:A7:A1:9D:4E:9A:83:86:C9'
   curl -s -o /dev/null -w '%{http_code}\n' "$TILE?key=$KEY"
   ```

3. Desde `apps/mobile`, en la misma terminal: `npx eas-cli@24.14.0 env:create production --name EXPO_PUBLIC_AWS_LOCATION_API_KEY_ANDROID --value "$KEY" --visibility sensitive --non-interactive`. Para `preview`, lo mismo con la llave `transport-staging-android`.
4. Sacar una build nueva de Android. La llave se compila en la app.

Los encabezados los manda la propia app, así que quien los copie junto con la llave puede pedir teselas con cargo a la cuenta, y nada más. Si cambia el certificado de firma, hay que cambiar la huella en `infra/src/android-app.ts` y en `apps/mobile/src/lib/maps.ts`, desplegar y sacar otra build.

Las direcciones de Amplify salen de `infra/src/web-origins.ts` (AWS16); otra se agrega a `WEB_REFERERS` en `location-stack.ts` (máximo 5 por llave). Si una llave se filtra: cambiar su `keyName` en el stack (crea otra), poner el valor nuevo donde va y hacer merge; el despliegue borra la vieja. Cuando las funciones pasen a Lambda (AWS9), la llave de servidor se guarda en Secrets Manager.

### 7.7 Archivos en S3 (AWS6)

El stack `TransportStorage` crea un bucket privado de S3 para los archivos, la Lambda que firma las URL y un secreto con los datos del API de datos. La Lambda no decide permisos: le pregunta a Postgres (RPC `storage_object_access`) con el token del usuario. Mientras el secreto tenga el valor inicial, responde 503 y nada cambia. La web y la app siguen en Supabase Storage salvo que se ponga `STORAGE_BACKEND=aws` (variables en [.env.example](../.env.example)). Las funciones que tocan archivos están en §7.15.

Pasos para probarlo en staging y la advertencia de no llenarlo con el Supabase de producción: [infra/functions/storage-signer/README.md](../infra/functions/storage-signer/README.md).

### 7.8 Datos con PostgREST (AWS8)

El stack `TransportApi` ([api-stack.ts](../infra/src/stacks/api-stack.ts)) corre PostgREST v16.8 (la imagen oficial con las CA de RDS, [infra/postgrest/Dockerfile](../infra/postgrest/Dockerfile)) en ECS Fargate, en las subredes aisladas, conectado a Aurora (AWS5) con el rol `authenticator`. Delante tiene un balanceador interno y CloudFront, que da el HTTPS (no hay dominio propio para ponerle certificado al balanceador) y llega al balanceador por un *VPC origin*: el balanceador no tiene IP pública y solo acepta el security group que CloudFront crea para ese origen. Una función de CloudFront traduce `/rest/v1/*` (lo que pide `supabase-js`) a las rutas de PostgREST y responde 404 a todo lo demás.

Nadie lo usa mientras la web y la app no tengan `DATA_BACKEND=aws` con `AUTH_BACKEND=cognito` (variables en [.env.example](../.env.example)). Producción sigue en Supabase.

Cómo valida el token: PostgREST verifica firma y vencimiento con el JWKS del grupo de usuarios de Cognito. Ese JWKS lo copia a un secreto un recurso personalizado (Lambda fuera de la VPC, solo acepta un issuer de Cognito de la región) en cada creación o cambio del stack. El rol de base sale del claim `role` (`PGRST_JWT_ROLE_CLAIM_KEY=$.role`); sin token, `anon`. Antes de cada petición corre `auth.check_request()` ([compat/07_postgrest.sql](../infra/postgres/compat/07_postgrest.sql)), que rechaza con 401 lo que no sea un token de acceso de la plataforma (`token_use = access`, `role = authenticated`, `app_user_id` uuid): el token de ID, uno que pida `service_role` o uno sin usuario.

Orden del despliegue en [deploy-aws.yml](../.github/workflows/deploy-aws.yml):

1. `cdk deploy TransportDatabase` (y la red).
2. La tarea de migraciones, que además le pone a `authenticator` la contraseña de su secreto (`AuthenticatorSecret…`). Va antes que PostgREST porque PostgREST se cierra si la base rechaza la contraseña, en vez de reintentar. En staging agrega las dos cuentas de la prueba de humo ([smoke/fixtures.sql](../infra/postgres/smoke/fixtures.sql)).
3. `cdk deploy --all`.
4. Reinicio del servicio: PostgREST no deja abierta la conexión `LISTEN` (para que la base de staging pueda pausarse), así que recarga el esquema solo al arrancar.
5. Solo en staging, [infra/postgrest/smoke.sh](../infra/postgrest/smoke.sh): crea (si faltan) dos usuarios de Cognito con los uuid de esas cuentas, les pone una contraseña nueva al azar, entra con cada uno y revisa que cada quien lea solo su perfil, que sin token no se lea ninguno, y que se rechacen el token de ID, una firma alterada, una ruta fuera de `/rest/v1` y HTTP sin TLS.

La URL queda en el parámetro `/transport/api/url` y en la salida `ApiUrl`. Es la `DATA_URL` de las apps, sin `/rest/v1`.

Para probarlo en una web local: `AUTH_BACKEND=cognito`, `COGNITO_REGION`, `COGNITO_WEB_CLIENT_ID`, `DATA_BACKEND=aws` y `DATA_URL=<ApiUrl>`, y entrar con una cuenta que ya exista en la base de AWS. La base de staging está vacía salvo las cuentas de la prueba de humo; la copia de datos es de AWS11.

Si falla:

| Qué falla | Qué hacer |
| --- | --- |
| El servicio no se estabiliza y CloudFormation hace rollback | Log de ECS `TransportApi-PostgrestLogs…`. `password authentication failed` quiere decir que la tarea de migraciones no corrió o no puso la contraseña. |
| `JwksSyncResource` falla | Log de la Lambda `JwksSync`: el issuer de `/transport/auth/issuer` no es de Cognito o el JWKS no respondió. |
| `LoadBalancerFromCloudFront` falla porque no hay security group | El grupo `CloudFront-VPCOrigins-Service-SG` aparece cuando termina de crearse el VPC origin. Volver a correr el despliegue. |
| La prueba de humo da 401 a los usuarios | Revisar que el JWKS del secreto sea el del grupo actual (si se reemplazó el grupo, el recurso personalizado lo vuelve a copiar en el siguiente despliegue). |

Costo en staging, aproximado y por verificar con la calculadora: balanceador unos US$16 al mes más LCU, una tarea de 0.25 vCPU y 0.5 GB unos US$9, CloudFront por uso. Para no tener la escritora de Aurora encendida todo el mes, PostgREST cierra las conexiones inactivas a los 30 segundos y no mantiene `LISTEN`; el balanceador revisa `/live`, que no toca la base.

### 7.9 Funciones en Lambda (AWS9)

El stack `TransportFunctions` ([functions-stack.ts](../infra/src/stacks/functions-stack.ts)) crea una Lambda por cada Edge Function que se movió (8 de 12), con el mismo `handler.ts` de `supabase/functions`. Seis tienen function URL (las que llaman la web y la app) y dos no: `dispatch-notifications` e `import-sat-lists`, que invoca pg_cron desde Aurora con `aws_lambda` por un endpoint de interfaz de Lambda. Las de Stripe y `send-sms` se quedan en Supabase; el motivo y todo lo demás está en [infra/functions/edge/README.md](../infra/functions/edge/README.md).

Nada cambia para los usuarios: la web y la app siguen llamando a las Edge Functions de Supabase, y en Supabase las tareas de pg_cron siguen con Vault y pg_net (la migración `20261216000000_lambda_cron_invocations` solo toma el camino de Lambda donde existe `aws_lambda`). Cada Lambda responde `not_configured` hasta que Mateo llene sus secretos; en ese README están los pasos y la advertencia de no usar el Supabase de producción.

Si falla:

| Qué falla | Qué hacer |
| --- | --- |
| `cron.job_run_details` de `dispatch-notifications` o `import-sat-lists` con un error de `aws_lambda` | Revisar que el cluster tenga el rol `LambdaInvokeRole…` con la función `Lambda` (pestaña *Connectivity & security* de RDS), que exista el endpoint `TransportFunctions/LambdaEndpoint` y que la función `transport-cron-…` exista |
| Una Lambda responde `not_configured` | Falta llenar su secreto o el del API de datos (ver el README) |
| `trip-route-path`, `shared-document-url` o las de CFDI responden 502 y el log dice `the keys of the user pool are not available` o `Cognito could not check the session` | Cognito no contestó o limitó `GetUser`. Es pasajero; si sigue, revisar el estado de Cognito y la cuota *UserRead* del grupo de usuarios |
| Esas mismas responden 502 y el log dice `COGNITO_USER_POOL_ID or COGNITO_CLIENT_IDS is missing` | La Lambda no tiene la configuración de AWS21. Correr Deploy AWS |
| Una Lambda registra `secret could not be read` | El secreto no es un JSON de `NOMBRE: "valor"` o el rol no lo puede leer |

Costo en staging, aproximado y por verificar con la calculadora: el endpoint de Lambda en una AZ unos US$7 al mes; las Lambdas, por uso (sin datos ni tráfico, casi cero).

### 7.10 Tiempo real con AppSync Events (AWS10)

El stack `TransportRealtime` ([realtime-stack.ts](../infra/src/stacks/realtime-stack.ts)) crea un API de AppSync Events que reemplaza a Supabase Realtime cuando los datos están en AWS. Producción sigue con Supabase Realtime: la web y la app solo lo usan con `DATA_BACKEND=aws` y `REALTIME_HOST` (variables en [.env.example](../.env.example)).

Cómo funciona:

1. Después de cada cambio en `messages`, `message_reads`, `notifications`, `offers`, `pipeline_requests` o `pipeline_steps`, un trigger (`app_realtime.signal`, migración `20261217000000_realtime_signals`) manda los canales de la fila a la Lambda `transport-<entorno>-db-realtime-publisher` con `aws_lambda`, de forma asíncrona. Si la invocación falla, el cambio se guarda igual. El trigger no es diferido (uno diferido rompe `TRUNCATE` y `ALTER TABLE` en la misma transacción); como la invocación pasa por Lambda y AppSync, el commit casi siempre llega antes, y los clientes esperan un momento antes de volver a leer.
2. La Lambda publica en cada canal un aviso `{"table": "..."}`, firmado con su rol (es lo único que puede publicar). El aviso no lleva datos de la fila.
3. La web y la app, suscritas al canal, vuelven a leer lo que muestran por PostgREST, donde RLS decide qué ven.

Canales: `/chat/<conversación>`, `/user/<usuario>` y `/refresh/<tipo>/<id>` (ofertas de una carga del lado del cliente, ofertas de un transportista en una carga, ofertas de una negociación, una solicitud de cambio, las solicitudes de un usuario y los pasos de una solicitud).

Quién se suscribe: la conexión y cada suscripción pasan por la Lambda autorizadora, que llama a `realtime_channel_allowed` por PostgREST con el token de acceso del usuario. PostgREST valida el token y la función responde con las políticas RLS de las filas del canal. Un transportista no sigue las ofertas de toda la carga, solo las suyas, así que no se entera de cuándo ofertan los demás. Las respuestas positivas se guardan 60 segundos como máximo y nunca después del vencimiento del token; los clientes se reconectan antes de una hora, así que cada conexión se vuelve a autorizar.

Despliegue: la tarea de migraciones pone el ARN de la Lambda en `app_realtime.publisher` (`REALTIME_PUBLISHER_ARN`). El cluster usa el rol asociado de AWS9 (`LambdaInvokeRole`), que además de `transport-cron-*` solo puede invocar funciones `transport-<entorno>-db-*`, y Aurora llega a Lambda por el endpoint de interfaz de Lambda de AWS9 (`TransportFunctions/LambdaEndpoint`), cuya política también deja invocar `transport-<entorno>-db-*`.

Para probarlo en una web local: lo de §7.8 más `NEXT_PUBLIC_REALTIME_HOST=<RealtimeHost>` (salida del stack o parámetro `/transport/realtime/http-domain`). En la app: `EXPO_PUBLIC_REALTIME_HOST`.

Si falla:

| Qué falla | Qué hacer |
| --- | --- |
| Las pantallas no se actualizan solas | Log de la Lambda `TransportRealtime-Authorizer…`: `denied_by_postgres` es una suscripción que RLS no permite; `data_api_401`, un token que PostgREST rechazó; `data_api_unreachable`, PostgREST caído o la base pausada despertando. |
| La Lambda publicadora no recibe nada | Log de PostgreSQL del cluster: `realtime signal not sent (<código>)`. Revisar el rol asociado al cluster, el endpoint de Lambda y la fila de `app_realtime.publisher`. |
| La publicadora falla al publicar | Su log cuenta los canales que fallaron (`http_403`: el rol no puede publicar en ese namespace). |

### 7.11 Copia de datos y ensayo del corte (AWS11)

El stack `TransportDataCopy` ([data-copy-stack.ts](../infra/src/stacks/data-copy-stack.ts)) crea un bucket privado para los dumps (se borran a los 3 días) y la tarea de ECS que los carga en Aurora. Nada corre hasta que alguien lanza el workflow manual **AWS rehearsal and data copy** ([aws-rehearsal.yml](../.github/workflows/aws-rehearsal.yml)):

| `source` | `environment` | Qué hace |
| --- | --- | --- |
| `demo` | `staging` | Ensayo: Supabase local con la seed en el runner, copia a Aurora y S3 de staging, web en el entorno `preview` de Amplify (el de AWS4; al terminar quita las variables del ensayo) con todos los backends en AWS y las pruebas de `e2e/aws` |
| `supabase` | `staging` | Copia de producción a staging, en solo lectura, para medir tiempos con datos reales |
| `supabase` | `production` | La copia del corte. Pide `confirm = copiar-a-produccion` |

Con `step = resume-cron` no copia nada: vuelve a encender las tareas de pg_cron, que una copia a producción deja pausadas hasta que se revisa (runbook §4). En producción también pide la confirmación.

La copia reemplaza todos los datos de la plataforma en el destino (en una transacción: si falla, no cambia nada). Scripts y credenciales: [infra/datacopy/README.md](../infra/datacopy/README.md). Pasos del corte, regreso y baja: [runbook-corte-aws.md](runbook-corte-aws.md).

Si falla:

| Qué falla | Qué hacer |
| --- | --- |
| "The source is at migration X and this checkout at Y" | Correr el workflow desde el commit cuyas migraciones tiene el origen |
| "The dump is at migration X and staging at Y" | Correr Deploy AWS de ese entorno con el mismo commit y repetir |
| La tarea falla con `violates foreign key constraint` | El origen cambió entre el dump y la exportación de cuentas (solo pasa si se copia sin solo lectura). Repetir; en el corte el origen está en solo lectura |
| "file(s) of storage.objects are missing in S3" | Un archivo con fila en `storage.objects` no estaba en Supabase Storage o no subió. El log dice cuántos; repetir el paso (sync solo manda lo que falta) |
| "addresses of transport-web do not ask for a password" | Hay despliegues de la web de staging abiertos. Con `source = demo` es solo un aviso; con `supabase` la copia se detiene antes de leer el origen. Cerrarlos (runbook §9, "De AWS16") |
| El E2E falla al entrar | Log de Cognito y de PostgREST; revisar que el paso "Cognito users for the demo accounts" haya creado las ocho cuentas |

### 7.12 Ruta de funciones y AWS WAF (AWS15)

La distribución de CloudFront de PostgREST (AWS8, `DATA_URL`) sirve también las funciones: `<DATA_URL>/functions/v1/<nombre>` va a la function URL de cada Lambda de AWS9 y `<DATA_URL>/functions/v1/storage-signer` al firmador de AWS6. Es la ruta que arma `supabase.functions.invoke`, así que con `DATA_BACKEND=aws` la web y la app llaman a las Lambdas sin otra variable (en la web, los componentes del navegador las llaman por el servidor de la web, en `/api/funciones`, que tiene el token; AWS20). Producción no cambia: sin `DATA_BACKEND=aws` todo sigue en Supabase.

- **AWS WAF** delante de toda la distribución ([edge-protection.ts](../infra/src/stacks/edge-protection.ts)): límite por IP y encabezado `Authorization` (1,500 peticiones en 5 minutos), por IP sola (15,000, para lo que llega sin token o con uno inventado en cada petición), por IP y sesión en `/functions/v1/*` (300), y las reglas administradas de reputación de IP, entradas conocidas como maliciosas y el conjunto común. Al pasar un límite responde 429 con `{"error":"too_many_requests"}`. Las reglas de tamaño del cuerpo (8 KB) y de la cadena de consulta (2 KB) solo cuentan, porque PostgREST y las facturas las pasan; el conjunto común no revisa las rutas de CFDI (multipart con PDF).
- **Nadie se salta WAF.** Cada función responde 403 si la petición no trae el secreto de origen que agrega CloudFront (detalles en [infra/functions/edge/README.md](../infra/functions/edge/README.md)). `NEXT_PUBLIC_STORAGE_SIGNER_URL` ahora es `<DATA_URL>/functions/v1/storage-signer`.
- **Concurrencia reservada.** Valores por función en [concurrency.ts](../infra/src/stacks/concurrency.ts) (118 en total: 20 para `recommendations`, `trip-route-path`, el firmador y el autorizador de tiempo real; menos para las demás). No se aplican todavía: las dos cuentas tienen el límite inicial de Lambda de 10 ejecuciones simultáneas y Lambda solo deja reservar hasta el límite menos 100.

Pasos de Mateo:

1. En cada cuenta (`transport-staging` y luego `transport-prod`): Service Quotas → AWS Lambda → *Concurrent executions* → pedir 1,000 (no tiene costo). Cuando lo aprueben, cambiar `ACCOUNT_CONCURRENCY` en `concurrency.ts` a 1,000 en un PR; el siguiente despliegue aplica las reservas. Con 10 ejecuciones para toda la cuenta, una ráfaga en una función puede dejar sin capacidad a las demás (triggers de Cognito, autorizador de tiempo real).
2. Antes del corte, revisar en la consola de WAF (`transport-<entorno>-data-api`, métricas y *sampled requests*) que el ensayo no tenga bloqueos legítimos, sobre todo de `PerIp` (el servidor de Amplify, el autorizador y las Lambdas llaman al API por muchos usuarios desde pocas direcciones) y de `CrossSiteScripting_BODY` (mensajes del chat). Si una regla bloquea tráfico real, se ajusta en `edge-protection.ts`.

Costo (página de precios de AWS WAF consultada el 2026-12-14): US$5 al mes por web ACL, US$1 por regla o grupo administrado (6 en total) y US$0.60 por millón de peticiones; unos US$11 al mes más US$0.60 por millón en cada cuenta. La misma página dice que desde el 1 de febrero de 2027 se quitan los cargos por web ACL, regla y grupo, y queda el de peticiones. La concurrencia reservada no cuesta.

Si falla:

| Qué falla | Qué hacer |
| --- | --- |
| Una función responde 403 `forbidden` | La petición no pasó por CloudFront (se llamó la function URL) o el secreto de origen cambió sin redesplegar `TransportApi`. Llamar `<DATA_URL>/functions/v1/<nombre>`; si se cambió el secreto, correr Deploy AWS |
| 429 `too_many_requests` | Una regla de límite de WAF. Ver cuál en las métricas del web ACL y, si es tráfico legítimo, subir su límite en `EDGE_PROTECTION_SETTINGS` |
| 403 de CloudFront con HTML | Una regla administrada bloqueó la petición. *Sampled requests* del web ACL dice cuál |
| Deploy de `TransportFunctions` falla con `ReservedConcurrentExecutions` | `ACCOUNT_CONCURRENCY` dice más de lo que tiene la cuenta. Revisar con `aws lambda get-account-settings` |

### 7.13 Credencial de servicio para PostgREST (AWS13)

Las 8 Lambdas de AWS9 (entre ellas `dispatch-notifications`) y el `confirm` de `storage-signer` (AWS6) llaman a PostgREST con el rol `service_role`. En Supabase mandan la llave de servicio del proyecto. PostgREST en AWS no tiene esa llave: cada función firma un JWT corto con una llave asimétrica de KMS.

Cómo es:

- Stack `TransportServiceToken` ([service-token-stack.ts](../infra/src/stacks/service-token-stack.ts)): una llave de KMS RSA 2048 de firma (`alias/transport-service-token-v1`). La llave privada no sale de KMS. La política de la llave niega `kms:Sign` a todo principal que no tenga la etiqueta `transport-service-token = sign` y cualquier algoritmo que no sea RS256. Solo tienen esa etiqueta y `kms:Sign` los roles de las 8 Lambdas y el de `storage-signer` (lo revisa `service-token-stack.test.ts` sobre toda la app).
- El token ([token.ts](../infra/functions/service-token/token.ts)): `iss = transport-service`, `aud = transport-postgrest`, `role = service_role`, `token_use = service`, `sub` = nombre de la función, 10 minutos de vida, `kid = transport-service-<id de la llave>`. Cada contenedor de Lambda lo reutiliza mientras le queden más de 6 minutos (la función más larga dura 5), así que hace una llamada a KMS cada pocos minutos. Solo vive en memoria: no se registra, no se guarda y no se devuelve.
- PostgREST confía en la llave pública junto a las de Cognito: el recurso personalizado `JwksSync` de AWS8 la pide con `kms:GetPublicKey` y la agrega al JWKS. `PGRST_JWT_AUD = transport-postgrest` rechaza un token con otra audiencia (los tokens de acceso de Cognito no traen `aud`; el de ID trae el cliente y se rechaza). `auth.check_request()` ([compat/08_service_credential.sql](../infra/postgres/compat/08_service_credential.sql), que reemplaza la de `07_postgrest.sql`) exige todo lo demás: un token con `service_role`, ese issuer o `token_use = service` tiene que traer los cuatro claims, `aud` obligatorio, ningún `app_user_id` y no más de 15 minutos entre `iat` y `exp`.

Por qué KMS y no otra cosa: un secreto HS256 en Secrets Manager tendría que estar también en PostgREST y se puede copiar; las credenciales de cliente de Cognito piden dominio del grupo, servidor de recursos, un secreto de cliente, un trigger V3 para el claim `role` y se cobran por token. Con KMS no hay secreto que guardar y cada firma queda en CloudTrail.

Cómo se activa: con `DATA_BACKEND=aws`. Nada cambia mientras no se ponga.

- Lambdas de AWS9: agregar `"DATA_BACKEND": "aws"` al secreto del API de datos (`/transport/functions/data-api-secret-arn`). Con eso las funciones llaman a la URL de AWS8 (la leen del parámetro `/transport/api/url`, que solo escribe CDK; no se pasa en el despliegue porque desde AWS15 `TransportApi` se despliega después de ellas) con el token firmado, sin llave anon, y no usan lo que tenga el secreto en `SUPABASE_URL` ni en `SUPABASE_SERVICE_ROLE_KEY`. Si falta la URL o KMS falla, responden `not_configured`; nunca vuelven a la llave de Supabase.
- `storage-signer`: poner el secreto (`/transport/storage/data-api-secret-arn`) en `{ "dataBackend": "aws" }`. Sin URL o sin KMS responde 503.
- Un secreto no puede cambiar `DATA_URL_PARAMETER` ni `SERVICE_TOKEN_KEY_ARN`: los pone CDK y quien escribe un secreto no puede mandar el token a otro host. Cada rol solo puede leer ese parámetro de SSM.
- Las funciones con URL rechazan con 401, antes del handler, una petición cuyo token sea de servicio (el nuestro o una llave `service_role` de Supabase).

Rotación (cada año, o de inmediato si se sospecha de la llave), con `SERVICE_TOKEN_KEYS` en `service-token-stack.ts` y un PR por paso:

1. Agregar `{ version: 2, signing: false }` y desplegar. PostgREST confía en las dos (el despliegue lo reinicia).
2. Pasar `signing: true` a la versión 2 y desplegar. Las Lambdas firman con la nueva; los tokens de la 1 que tengan en caché duran 10 minutos como máximo.
3. Después de 15 minutos, quitar la versión 1 y desplegar. PostgREST deja de aceptarla. En staging la llave queda programada para borrarse en 7 días; en producción se conserva (RETAIN) y Mateo la deshabilita y programa su borrado en la consola de KMS.

Si una llave se compromete sin tiempo para el paso 1: deshabilitarla en KMS (las Lambdas fallan con `not_configured` y nadie puede firmar con ella) y seguir los tres pasos.

Pruebas:

- CI, job `db-aws`: [infra/postgrest/test.sh](../infra/postgrest/test.sh) levanta la imagen de PostgREST de producción con la configuración de JWT de AWS y llaves desechables. Un token de servicio corre como `service_role`; se rechazan los firmados con otra llave (con y sin `kid`), sin firma, vencidos, de otra audiencia o sin ella, de una hora de vida o que piden ser usuario; un token de acceso sin `aud` sigue leyendo, pero no puede pedir `service_role` ni llamar una RPC de servicio, igual que anon; el token de ID se rechaza.
- pgTAP: `infra/postgres/tests/postgrest.test.sql` (claims de `auth.check_request()`, que `anon` y `authenticated` no son miembros de `service_role` y que ninguna función expone la llave).
- Staging, en cada despliegue ([smoke.sh](../infra/postgrest/smoke.sh)): un token con los claims y el `kid` reales firmado con otra llave da 401, y el propio rol de despliegue (administrador) no puede firmar con la llave.

Lo que sigue sin funcionar contra Aurora aunque el token sí: la verificación del usuario en `trip-route-path`, `shared-document-url` y las de CFDI usa `/auth/v1/user` de Supabase, y `redeem-invitation` crea usuarios con la API de administración de Supabase Auth. Son pendientes de AWS7 y AWS9, fuera de este bloque. Las dos cosas quedaron hechas: la sesión en AWS21 y las invitaciones en AWS22.

Costo, por verificar con la calculadora: US$1 al mes por llave de KMS y las firmas (unas pocas por contenedor cada 10 minutos) dentro de la capa gratuita de solicitudes o casi.

Si falla:

| Qué falla | Qué hacer |
| --- | --- |
| `JwksSyncResource` falla con "service key" | La llave de `/transport/service-token/verify-key-arns` no es RSA de firma con RS256, o el rol de `JwksSync` no la puede leer |
| Una Lambda registra `service token failed` (`AccessDeniedException`) | Su rol no tiene la etiqueta `transport-service-token = sign` o `kms:Sign` sobre la llave de firma actual; revisar que su stack se desplegó después de `TransportServiceToken` |
| PostgREST responde 401 al token de servicio | El JWKS del secreto no tiene la llave de firma (reiniciar PostgREST después del despliegue) o la llave de firma no está en la lista de confianza |

### 7.14 Correos de Cognito con SES y dominio propio (AWS19)

Cognito manda correos al registrarse (código de confirmación), al cambiar el correo, al recuperar la contraseña y al invitar una cuenta creada por el admin. Con su remitente propio (`no-reply@verificationemail.com`) el tope es de 50 correos al día por grupo de usuarios; con el registro y la recuperación en Cognito (AWS12) eso no alcanza. Con Amazon SES y el dominio de la plataforma el tope es el de la cuenta de SES.

**Qué hay en el código:**

- Los textos de los cuatro correos, en español, en [cognito-email.ts](../packages/shared/src/copy/cognito-email.ts). El trigger *Custom message* ([custom-message.ts](../infra/src/lambda/auth/custom-message.ts)) elige el correo según el evento; sin él, Cognito usaría el mismo texto para la confirmación, el cambio de correo y la recuperación. Solo traen el código, sin enlaces. Los SMS no cambian. Cognito solo acepta el correo de un trigger cuando manda por SES (`DEVELOPER`), así que el trigger existe solo entonces. Con el remitente de Cognito salen las plantillas del grupo de usuarios: un correo genérico con el código ("Tu código de Transport") para la confirmación, el cambio de correo y la recuperación, porque Cognito usa una sola plantilla para los tres, y la invitación.
- El stack `TransportEmail` ([email-stack.ts](../infra/src/stacks/email-stack.ts)), que **solo existe si la variable `SES_DOMAIN` tiene un dominio**: la identidad del dominio en SES con DKIM (Easy DKIM, llaves de 2048 bits), un MAIL FROM propio (`mail.<dominio>`), el configuration set `transport-cognito-email` (TLS obligatorio, lista de supresión de rebotes y quejas) que manda los rebotes y las quejas a un tema de SNS cifrado, y dos alarmas de reputación de la cuenta (rebotes desde 5 % y quejas desde 0.1 %, los niveles en los que SES revisa una cuenta) en el mismo tema.
- En `TransportAuth`: cuando el dominio ya está verificado y la cuenta salió del sandbox de SES, Cognito pasa a `DEVELOPER` con el remitente `Transport <no-reply@<dominio>>` y el configuration set. La identidad queda con una política de envío que solo deja mandar a Cognito, para este grupo de usuarios y esta cuenta.

**Cuándo cambia Cognito de remitente.** Deploy AWS revisa en cada despliegue, en el paso "Check SES for the Cognito emails", dos cosas: que la identidad del dominio esté verificada (`aws sesv2 get-email-identity`, `VerifiedForSendingStatus`) y que la cuenta tenga acceso de producción en SES (`aws sesv2 get-account`, `ProductionAccessEnabled`). Solo con las dos cambia Cognito a SES. Si falta una, Cognito sigue con su remitente, el job sale en verde con un aviso y el resumen del job muestra los registros DNS que faltan. Así ningún despliegue deja a Cognito con un remitente que no puede mandar: en el sandbox SES solo entrega a direcciones verificadas, y el registro y la recuperación dejarían de llegarle a todos los demás.

**Pasos de Mateo, en orden** (primero en `staging`, luego en `production`; cada cuenta de AWS tiene su propia identidad y su propio sandbox):

1. **Elegir el dominio** con JP. Puede ser el de la web o un subdominio solo para correo (por ejemplo `correo.<dominio>`). El remitente será `no-reply@<ese dominio>`. Si el dominio ya manda correo con otro servicio (Google Workspace, Resend), SES convive con él: solo se agregan registros.
2. **Poner la variable:** GitHub → Settings → Environments → `staging` → _Variables_ → `SES_DOMAIN` = el dominio, sin `https://` ni `@` (por ejemplo `ejemplo.mx`). No es secreto.
3. **Desplegar:** Actions → Deploy AWS → Run workflow → `staging` (o esperar el siguiente merge a `main`). El job crea `TransportEmail` y Cognito sigue con su remitente.
4. **Publicar en el DNS del dominio** los registros que imprime el resumen del job (también son las salidas del stack `TransportEmail` en CloudFormation):

   | Tipo | Nombre | Valor | Salidas |
   | --- | --- | --- | --- |
   | CNAME (3) | `<token>._domainkey.<dominio>` | `<token>.dkim.amazonses.com` | `DkimRecord1Name`/`Value` a `DkimRecord3Name`/`Value` |
   | MX | `mail.<dominio>` | `10 feedback-smtp.us-east-1.amazonses.com` | `MailFromMxName`/`Value` |
   | TXT (SPF) | `mail.<dominio>` | `v=spf1 include:amazonses.com ~all` | `MailFromSpfName`/`Value` |
   | TXT (DMARC) | `_dmarc.<dominio>` | `v=DMARC1; p=none; adkim=r; aspf=r` | `DmarcName`/`Value` |

   Los tres CNAME de DKIM son distintos en cada cuenta: con el mismo dominio en staging y en producción se publican los seis. El MX y el SPF del MAIL FROM son iguales en las dos. El DMARC solo si el dominio no tiene uno; si ya tiene, se deja el suyo. Algunos paneles de DNS agregan el dominio solos: en ese caso se escribe solo la parte de antes (`<token>._domainkey`, `mail`, `_dmarc`).
5. **Esperar la verificación:** SES revisa el DNS solo; suele tardar minutos y puede tardar hasta 72 horas. Comprobación: SES → _Identities_ → el dominio dice _Verified_ y DKIM _Successful_; o `aws sesv2 get-email-identity --email-identity <dominio> --query '[VerifiedForSendingStatus,DkimAttributes.Status,MailFromAttributes.MailFromDomainStatus]'` con una sesión de esa cuenta: `[true, "SUCCESS", "SUCCESS"]`.
6. **Pedir la salida del sandbox de SES:** SES → _Account dashboard_ → _Request production access_, en us-east-1. Datos sugeridos: tipo de correo _Transactional_; sitio, la URL de la web; caso de uso: "Correos transaccionales de una plataforma de transporte de carga en México (piloto Monterrey–Guadalajara): códigos de confirmación de cuenta, recuperación de contraseña e invitaciones, enviados por Amazon Cognito solo a usuarios que se registran o que invita un administrador. No mandamos publicidad ni listas compradas. Volumen esperado: menos de 1,000 correos al mes. Los rebotes y quejas van a un tema de SNS con alarmas, y la lista de supresión de la cuenta y la del configuration set evitan volver a mandar a direcciones que rebotaron o se quejaron." AWS responde en uno o dos días hábiles; puede pedir más datos.
7. **Desplegar otra vez** (Run workflow o el siguiente merge). Con la identidad verificada y el acceso de producción, el paso "Check SES for the Cognito emails" dice `ready` y Cognito cambia a SES.
8. **Comprobar:**
   - Cognito → el grupo de usuarios → _Authentication methods_ → _Email_: dice _Send email from Amazon SES_, el remitente `no-reply@<dominio>` y el configuration set `transport-cognito-email`.
   - Registrar una cuenta de prueba con un correo real (o pedir la recuperación de contraseña de una cuenta de prueba) y revisar que llegue el correo en español con el código, de `no-reply@<dominio>`, y que en el correo recibido (_Mostrar original_ en Gmail) diga `DKIM: PASS`, `SPF: PASS` y `DMARC: PASS`.
   - Suscribirse al tema de los rebotes y las alarmas: SNS → el tema de la salida `EmailEventsTopicArn` → _Create subscription_ → correo de Mateo → confirmar el correo que llega.
   - Para probar el aviso de rebote sin dañar la reputación: SES → _Identities_ → el dominio → _Send test email_ a `bounce@simulator.amazonses.com` con el configuration set `transport-cognito-email`; llega un aviso al tema.
9. Repetir 2 a 8 en `production` (Deploy AWS → Run workflow → `production`). Producción sigue en Supabase hasta el corte: nadie usa este grupo de usuarios hasta entonces.

**DMARC más estricto:** después de unas semanas sin fallas, se puede pasar a `p=quarantine`. Es un cambio de DNS, no del código.

**Para volver al remitente de Cognito:**

1. Vaciar `SES_DOMAIN` en el environment y desplegar (Run workflow). Cognito vuelve a `COGNITO_DEFAULT`, se quita el trigger *Custom message* y la política de envío de la identidad se borra.
2. Ese despliegue **no borra** `TransportEmail`: `cdk deploy --all` solo despliega los stacks que están en la app y deja los viejos como están (§7.3, rollback). La identidad, el tema, la llave de KMS y las alarmas siguen ahí y cobran poco, pero cobran. Para quitarlos, cuando el paso 1 terminó en verde: CloudFormation → `TransportEmail` → _Delete_. En `production` el stack tiene protección contra borrado: primero _Stack actions_ → _Edit termination protection_ → desactivarla. El orden importa: si se borra antes del paso 1, Cognito se queda apuntando a una identidad que ya no existe y deja de mandar correos.
3. Los registros DNS pueden quedarse; si se vuelve a poner el mismo dominio, los CNAME de DKIM cambian y hay que publicar los nuevos.

**Por verificar:**

- Si Cognito rechaza `DEVELOPER` con una identidad que aún no está verificada (el paso de Deploy AWS lo evita en cualquier caso).
- Que el rol de CloudFormation cree el rol vinculado a servicio de Cognito (`AWSServiceRoleForAmazonCognitoIdp`) en el primer despliegue con SES; hoy tiene `AdministratorAccess` (§9 de [plan-aws.md](plan-aws.md)), que lo permite. Cuando se reduzca ese rol, debe conservar `iam:CreateServiceLinkedRole` para Cognito.
- El tope diario y por segundo que AWS dé al salir del sandbox (SES → _Account dashboard_).

### 7.15 Documentos, facturas y CFDI en S3 (AWS14)

Con `STORAGE_BACKEND=aws` los cinco buckets van a S3. La web y la app ya subían y leían `documents` con el firmador de AWS6; faltaban las funciones que tocan archivos sin pasar por él. Con el valor por defecto todo sigue en Supabase Storage.

- `shared-document-url`: después de la misma autorización (`authorize_shared_document_view_service`), revisa que el archivo esté en S3 y firma un `GET` de 60 segundos. Responde `{ signedUrl }`; con Supabase sigue respondiendo `{ signedPath }`. La web solo redirige a un host de S3 por https, dentro de `documents/` y con firma.
- `validate-carrier-cfdi` e `issue-client-cfdi`: los archivos no pasan por Lambda, que acepta 6 MB por petición. Son dos llamadas con JSON. `{ step: 'sign', tripId, xmlSize, pdfSize }` revisa la sesión (y el segundo factor del admin), gasta el límite de uso y responde un `PUT` firmado por archivo. `{ step: 'submit', tripId, xmlPath, pdfPath }` lee los archivos de S3, los valida con las reglas de siempre, crea sus filas con `storage_register_object_service` y registra la factura. Un `submit` que se quedó a medias se puede repetir; si la factura ya se registró, responde con ella. En S3 la subida multipart responde 400 `direct_upload_required`.
- Limpieza: cada `PUT` firmado lleva la etiqueta `transport-upload=pending`. `confirm` (o `submit`) la quita antes de crear la fila. La regla `unconfirmed-uploads` del bucket vence a 1 día lo que todavía la tiene y borra esa versión un día después. Los archivos copiados desde Supabase no llevan la etiqueta.

Cómo se activa: `NEXT_PUBLIC_STORAGE_BACKEND` y `EXPO_PUBLIC_STORAGE_BACKEND` en `aws` (con la URL del firmador) y `"STORAGE_BACKEND": "aws"` en el secreto del API de datos de las Lambdas (`/transport/functions/data-api-secret-arn`). Las tres van juntas: si la web está en S3 y las funciones no, un documento compartido no se encuentra y el CFDI se rechaza.

En staging el secreto del firmador empieza en `{ "dataBackend": "aws" }` (no lleva llaves), así que el firmador funciona sin pasos de Mateo. En producción sigue con el valor inicial hasta el corte.

Prueba de punta a punta: cada Deploy AWS a staging corre [smoke.sh](../infra/functions/storage-signer/smoke.sh) con un usuario de Cognito que tiene su propia empresa (`smoke-c`). Firma, sube, confirma, lee y compara los bytes; revisa la etiqueta antes y después; y comprueba que se rechacen un `PUT` sin la etiqueta, un segundo `PUT`, la lectura antes de `confirm` y la lectura y la subida de otro usuario. Deja dos PDF de prueba por despliegue; el que no se confirma lo borra la regla.

Falta: `shared-document-url` y las de CFDI verifican al usuario con `/auth/v1/user` de Supabase, así que contra AWS responden 401 hasta que acepten el token de Cognito. Su parte de S3 está probada con dobles.

Si falla:

| Qué falla | Qué hacer |
| --- | --- |
| El `PUT` responde 403 | El cliente no mandó los encabezados que devolvió el firmador (todos van firmados) o la URL venció (5 minutos). En el navegador, revisar también que el origen esté en `webOrigins` de `storage-stack.ts` |
| `confirm` responde 502 | El rol no pudo quitar la etiqueta (`s3:DeleteObjectTagging`) o PostgREST no respondió. El archivo no queda registrado; se puede repetir |
| Una función responde `not_configured` con `STORAGE_BACKEND=aws` | No tiene `FILES_BUCKET`: lo pone CDK a las funciones con `files` en `catalog.ts` |

### 7.16 App con backend en AWS y versión mínima (AWS17)

#### Apuntar la app a AWS

Los servidores de la app se compilan en la build. Los decide el environment de EAS del perfil: `preview` (staging) o `production`. Actions → [Mobile release](../.github/workflows/mobile-release.yml) tiene la opción `backend`:

| `backend` | Qué hace antes de construir |
| --- | --- |
| `keep` (por defecto) | Nada: usa las variables que ya tenga EAS |
| `aws` | Lee de la cuenta de AWS del perfil (`preview`: `transport-staging`; `production`: `transport-prod`) tres parámetros públicos de SSM y guarda en EAS las variables de abajo |
| `supabase` | Regresa los cuatro interruptores a Supabase y Google. Las demás variables de AWS se quedan en EAS y la app no las lee |

Variables que pone `aws` (públicas, visibles en EAS; las arma y valida [eas-env.ts](../apps/mobile/scripts/eas-env.ts)):

| Variable | Valor |
| --- | --- |
| `EXPO_PUBLIC_EAS_PROJECT_ID` | Variable `EAS_PROJECT_ID` del repositorio |
| `EXPO_PUBLIC_AUTH_BACKEND` | `cognito` |
| `EXPO_PUBLIC_COGNITO_REGION` | `us-east-1` |
| `EXPO_PUBLIC_COGNITO_CLIENT_ID` | `/transport/auth/mobile-client-id` |
| `EXPO_PUBLIC_DATA_BACKEND` | `aws` |
| `EXPO_PUBLIC_DATA_URL` | `/transport/api/url` (sirve PostgREST y las funciones de AWS15) |
| `EXPO_PUBLIC_REALTIME_HOST` | `/transport/realtime/http-domain` |
| `EXPO_PUBLIC_STORAGE_BACKEND` | `aws` |
| `EXPO_PUBLIC_STORAGE_SIGNER_URL` | `<DATA_URL>/functions/v1/storage-signer` |
| `EXPO_PUBLIC_MAPS_PROVIDER` | `aws` |
| `EXPO_PUBLIC_SITE_URL` | La web de ese entorno en Amplify (`https://transport.amplify.app` en producción). Con `supabase` en producción regresa a la de Vercel |

Con `EXPO_PUBLIC_MAPS_PROVIDER=aws` la app no lleva las llaves de Google Maps, aunque estén en EAS: en iPhone el mapa es el de Apple. El de Android lo decide su propia llave (§7.6, X11). El trazo por carretera sale del servidor (Amazon Location, AWS2).

Con los datos en AWS la app ya no necesita `EXPO_PUBLIC_SUPABASE_URL` ni `EXPO_PUBLIC_SUPABASE_ANON_KEY`. Si están, tienen que estar las dos.

El job que lee AWS asume el rol de despliegue con una política de sesión que solo permite `ssm:GetParameter` sobre esos tres parámetros, y no tiene `EXPO_TOKEN`. El job que construye tiene `EXPO_TOKEN` y no puede pedir credenciales de AWS.

Lo que Mateo pone a mano, una vez por environment de EAS (`preview` y `production`), desde `apps/mobile`:

```sh
export EXPO_PUBLIC_EAS_PROJECT_ID=<variable EAS_PROJECT_ID del repositorio>
npx eas-cli@24.14.0 login
# Opcional: Sentry. El DSN es público; el token es secreto.
npx eas-cli@24.14.0 env:create preview --name EXPO_PUBLIC_SENTRY_DSN --value <dsn> --visibility plaintext --non-interactive
npx eas-cli@24.14.0 env:create preview --name SENTRY_AUTH_TOKEN --visibility secret   # pide el valor
# Llaves de firma: la primera vez EAS las crea solo en modo interactivo.
npx eas-cli@24.14.0 credentials --platform android   # perfil preview: crear el keystore
npx eas-cli@24.14.0 credentials --platform ios       # pide la cuenta de Apple Developer
```

Build de staging sin tiendas: Actions → Mobile release → `profile = preview`, `platform = android`, `submit` desactivado, `backend = aws`, `wait` activado. El resultado del job es el de la build, y el log trae el enlace para instalar el APK. Solo corre desde `main` o un tag `v*`.

APK de producción para testers, sin Google Play (AWS29): Actions → Mobile release → `profile = production-apk`, `platform = android`, `submit` desactivado, `backend = aws`, `wait` activado. Es la app de producción en un APK que se instala desde el enlace del log. Con `backend = aws` las variables de producción en EAS quedan apuntando a AWS: para sacar otra vez una build de Supabase hay que correrlo con `backend = supabase`.

#### Versión mínima

Al abrir, al volver del fondo y cada 10 minutos, la app llama a la RPC pública `mobile_app_requirements` de su servidor. Si su versión es menor a la mínima de su plataforma, en lugar de todas las pantallas muestra "Actualiza la app" con el botón a la tienda. Si la llamada falla, no cambia nada: un operador sin señal no se queda fuera del viaje. Lo que guardó sin conexión sigue en el teléfono y se manda después de actualizar.

Los valores son ajustes de la plataforma (`mobile.min_version_ios`, `mobile.min_version_android`, `mobile.update_url_ios`, `mobile.update_url_android`). Los cambia el admin en `/admin/ajustes`, sección "Versión de la app", y cada cambio queda en la auditoría. Vienen vacíos: no bloquean a nadie.

Para obligar a actualizar:

1. Subir `version` en [app.config.ts](../apps/mobile/app.config.ts) (tres números) antes de construir. Dos builds con la misma versión no se distinguen: `autoIncrement` solo cambia el número de build.
2. Construir, enviar a la tienda y comprobar que la versión nueva ya se puede instalar.
3. En `/admin/ajustes`, guardar el enlace de la tienda y después la versión mínima. Si la versión mínima todavía no se puede instalar, nadie entra a la app; se corrige con "Quitar" y los teléfonos la ven en 10 minutos o al tocar "Revisar otra vez".

Cada servidor tiene sus propios ajustes: una build que apunta a Supabase pregunta en Supabase y una de AWS pregunta en Aurora.

Si falla:

| Qué falla | Qué hacer |
| --- | --- |
| `AWS settings` falla con `ParameterNotFound` | Los stacks de ese entorno no están desplegados: correr Deploy AWS |
| `<VARIABLE> is missing` o `is not valid` | Un parámetro de SSM no tiene la forma esperada. El log no imprime el valor |
| "Generating a new Keystore is not supported in --non-interactive mode" o faltan credenciales de iOS | Crear las llaves con `eas-cli credentials` (arriba) y repetir |
| La app abre con "Falta configuración" | La build no tiene las variables de AWS ni las de Supabase: repetir con `backend = aws` |
