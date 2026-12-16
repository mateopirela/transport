# Runbook del corte a AWS (AWS11)

Cómo pasar producción de Supabase y Vercel a AWS (D60, [plan-aws.md](plan-aws.md) §4, fase AWS-5) y cómo regresar. El corte lo aprueba y lo agenda Mateo; ningún workflow lo hace solo. Mientras no se haga, producción sigue en Supabase y Vercel y nada de este documento cambia lo que ven los usuarios.

Herramientas:

- [aws-rehearsal.yml](../.github/workflows/aws-rehearsal.yml): copia los datos a Aurora y los archivos a S3. Con `source = demo` hace además el ensayo con la seed y las pruebas E2E en Amplify.
- [infra/datacopy/](../infra/datacopy/README.md): los scripts de la copia (solo lectura sobre Supabase).
- [deploy-aws.yml](../.github/workflows/deploy-aws.yml): despliega la infraestructura; a producción solo con ejecución manual.

> **En pausa desde el 2026-12-16 (AWS30).** Mateo decidió que producción sigue en Supabase y Vercel y que de AWS solo quede lo necesario. La base, PostgREST, la red privada y el firewall de las dos cuentas se apagaron. Antes de retomar el corte hay que encender todo (§11) y repetir el ensayo completo (§3).

## 0. Antes de agendar: lo que falta

**El código está listo; el corte todavía no se puede agendar** (AWS23, 2026-12-15). El ensayo con la seed pasó completo, 20 de 20 pruebas (§10). Lo que falta son los pasos de Mateo de esta tabla. Ninguno pide cambiar código.

### Bloqueos

| # | Qué falta | Qué pasaría en el corte | Cómo se sabe | Para quién |
| --- | --- | --- | --- | --- |
| ~~1~~ | ~~Que el navegador suba archivos y mande mensajes sin Supabase~~ Hecho en AWS20 | | Ensayo del 2026-12-15: el mensaje llega por AppSync Events y el documento se sube a S3 | |
| ~~2~~ | ~~Que `trip-route-path`, `shared-document-url`, `validate-carrier-cfdi` e `issue-client-cfdi` acepten el token de Cognito~~ Hecho en AWS21 | | Deploy AWS del 2026-12-15 las prueba con una sesión real, y el ensayo desde sus pantallas | |
| ~~3~~ | ~~Aceptar una invitación con Cognito~~ Hecho en AWS22 | | Las tres pruebas de invitaciones pasan en el ensayo | |
| ~~4~~ | ~~Una corrida de `dispatch-notifications` contra Aurora~~ Hecho | | Log de la Lambda en staging: el último 503 es de las 15:13 UTC del 2026-12-15 y desde las 15:14 todas las corridas responden 200. Los correos salen simulados porque su secreto no tiene proveedor (bloqueo 8) | |
| ~~5~~ | ~~Repetir la copia con datos reales (§3.2)~~ Hecho | | [Corrida 49628201027](https://github.com/mateopirela/transport/actions/runs/49628201027) del 2026-12-15, en 4 min: 19 cuentas, 34 cargas, 15 viajes y 4 archivos; 0 tokens de push en staging. Después se volvió a copiar la seed | |
| ~~6~~ | ~~Correr Deploy AWS con `production`~~ Hecho | | [Corrida 49604271084](https://github.com/mateopirela/transport/actions/runs/49604271084) del 2026-12-15: stacks y web en verde, en `https://transport.amplify.app`. Si después hay cambios en `main`, se repite antes del corte | |
| 7 | Decidir qué reciben los testers con el APK viejo (§0.2) | Su app deja de guardar cambios en T-0 | | Mateo |
| 8 | Llenar en producción el secreto de `dispatch-notifications` (correo), §2 paso 5. Necesita un dominio propio en Resend y todavía no hay. **No bloquea el corte** | No salen los correos de aviso; los avisos dentro de la plataforma siguen. Nada se cae | En `transport-prod` ese secreto sigue como lo creó el stack | Mateo, cuando haya dominio |

### Orden para poder agendar

1. ~~Cerrar los despliegues viejos de staging~~ Hecho el 2026-12-15.
2. ~~Correr la copia con datos reales en staging y enseguida la de la seed (§3.2)~~ Hecho el 2026-12-15.
3. ~~Correr Deploy AWS con `production` (§2 paso 4)~~ Hecho el 2026-12-15.
4. ~~Llenar los secretos de mapas y de Supabase en `transport-prod` y crear en Cognito las cuentas del admin y de Logística (§2 pasos 5 y 6)~~ Hecho el 2026-12-15. El correo espera al dominio (bloqueo 8).
5. Decidir qué reciben los testers (§0.2) y, si es la app nueva, sacar la build (§2 paso 8).

Con eso se fija la ventana con JP (§1).

### Listo

| Qué | Bloque | Probado en staging |
| --- | --- | --- |
| Acceso, registro y recuperación con Cognito en la web | AWS12 | Sí: registro, código equivocado, primer ingreso con su empresa y envío del código de recuperación. Falta escribir un código leído de un correo real (ninguna prueba lee ese buzón) |
| Admin con app autenticadora en Cognito | AWS12 | Sí: la da de alta, vuelve a entrar con el código y abre `/admin/usuarios` |
| Credencial de servicio para PostgREST | AWS13 | Sí: el firmador de S3, las funciones con sesión y `dispatch-notifications` |
| Archivos en S3 | AWS14, AWS20 | Sí, desde la web: documento del viaje, documento compartido (copiado desde Supabase Storage) y CFDI de los dos lados, con XML y PDF |
| Chat en tiempo real | AWS10, AWS20 | Sí, en los dos sentidos |
| Invitaciones | AWS22 | Sí: operador nuevo por teléfono, operador que restablece su acceso y coordinador por correo |
| Oferta, contratación y asignación de un viaje | AWS23, AWS26 | Sí. El trazo para camión lo dibuja Amazon Location desde AWS26 |
| Ruta de funciones y AWS WAF | AWS15, AWS21 | Sí, con sesión de Cognito |
| Web en Amplify | AWS16 | Sí, con contraseña. Producción: desplegada, sin tráfico |
| App con backend en AWS y versión mínima | AWS17 | No en este ensayo. La build `preview` de Android contra staging compiló el 2026-12-15 (#178) y nadie la ha instalado. Faltan las credenciales de iOS en EAS (Mateo) |
| `send-sms` y Stripe: nada más depende de ellas | AWS19 | §0.1 |

### Sin dominio propio

Decisión de Mateo (2026-12-14). No bloquea el corte y tiene dos efectos:

- La web queda en `https://transport.amplify.app`. La dirección se confirma en el primer despliegue a producción; si Amplify le agrega un sufijo, el job falla y dice qué línea de `infra/src/web-origins.ts` cambiar.
- Cognito manda sus correos con el remitente de AWS y un tope de 50 al día. Quien entra con su contraseña de siempre no recibe correo. Lo gastan los registros y las recuperaciones, incluidas las del admin y Logística (§2 paso 6). La copia del 2026-12-14 tenía 19 cuentas, así que alcanza. Para quitar el tope hace falta el dominio ([release.md §7.14](release.md#714-correos-de-cognito-con-ses-y-dominio-propio-aws19)).

El SMS de las dos cuentas sigue en sandbox. Mientras siga así, el ajuste `auth.phone_verification` se queda apagado y basta con confirmar el correo.

### 0.1 Revisión de `send-sms` y Stripe (AWS19, 2026-12-14)

Hecha con `git grep` sobre `main` (`apps/`, `packages/`, `supabase/`, `infra/` y los workflows) y leyendo cada uso:

- **`send-sms`:** su único llamador es el *Send SMS Hook* de Supabase Auth (Mateo lo activa en el panel, release.md §3.9). Supabase Auth lo usa al confirmar el teléfono: `auth.updateUser({ phone })` y `auth.verifyOtp({ type: 'phone_change' })` en la web ([apps/web/src/lib/auth/phone.ts](../apps/web/src/lib/auth/phone.ts)) y en la app ([apps/mobile/src/lib/auth-backend.ts](../apps/mobile/src/lib/auth-backend.ts)), según [packages/shared/src/phone-verification.ts](../packages/shared/src/phone-verification.ts). Ninguna migración, tarea de pg_cron ni otra función la llama (`net.http_post` solo va a `dispatch-notifications` e `import-sat-lists`). En AWS esa confirmación la hace Cognito con su propio SMS (End User Messaging, AWS7) y su flujo de verificación de atributos, que conecta AWS12; [infra/functions/edge/catalog.ts](../infra/functions/edge/catalog.ts) la deja fuera por eso. Más allá del flujo de teléfono de AWS12, nada se rompe al apagar Supabase.
- **Stripe (`billing-checkout`, `billing-portal`, `stripe-webhook`):** ni la web ni la app las llaman (no hay `functions.invoke` ni URL hacia ellas; `/admin/suscripciones` solo redirige, D24-E2). Ninguna tarea de pg_cron ni trigger las invoca. Solo aparecen en CI (pruebas de Deno), en `catalog.ts` (no portadas) y en las RPC de servicio de la migración de cobro, que nadie llama mientras Stripe esté apagado. Se mueven cuando vuelva la suscripción (§9).

### 0.2 Testers con el APK de Android

Hoy hay testers con un APK de Android (build de EAS `830050bc`, environment `production`) que apunta a Supabase. En el corte, cuando Supabase quede en solo lectura (§4, T-0), esa build deja de poder escribir: no podrá publicar, ofertar, mandar mensajes ni subir archivos. El día del corte hay que hacer una de dos cosas, y decidirla antes de agendar la ventana:

1. Darles la build con las variables de AWS (AWS17) antes de T+50 y pedirles que instalen esa; o
2. Mantener Supabase en solo lectura con un aviso en la app vieja (el canal de soporte de JP) hasta que todos tengan la nueva.

El aviso de §1 (72 horas antes) debe decirles cuál de las dos aplica.

## 1. Ventana

- Duración: 2 horas, con 1 hora extra de margen para regresar (§6). Propuesta: domingo de 22:00 a 00:00 hora de Monterrey, cuando no hay viajes en curso que reporten estados. La fija Mateo con JP.
- Aviso a los usuarios: 72 horas antes y el mismo día, por el canal de soporte (WhatsApp de JP), con los textos de §4.1. Durante la ventana la web y la app quedan en solo lectura.
- Quién: Mateo (aprueba cada paso marcado "Mateo" y hace los de consola) y quien opere los workflows. Nadie hace merge a `main` durante la ventana.
- Tiempos medidos (§10):

  | Paso | Duración |
  | --- | --- |
  | Copia con datos reales a staging, de punta a punta (2026-12-14: 19 cuentas, 4 archivos) | 2 min 23 s; la carga en Aurora, 1 min 27 s |
  | Copia con la seed a staging (2026-12-15, cuatro corridas) | 3 min 49 s a 6 min 33 s, con el arranque de Supabase en el runner |
  | Compilar y publicar la web, y las 20 pruebas (2026-12-15) | 7 min; las pruebas, 4 min |
  | Deploy AWS a staging | 6 a 13 min |

  En §4 la copia tiene media hora, de sobra para repetirla una vez. No hace falta cambiar las 2 horas.

## 2. Preparación (días antes)

Cada paso con su comprobación. Lo que dice "Mateo" necesita credenciales que solo él tiene.

1. Mateo: en el Supabase de producción, crear el rol de solo lectura para la copia (SQL Editor, como `postgres`):

   ```sql
   create role aws_copy_reader login password '<generada, 32+ caracteres>' bypassrls;
   grant pg_read_all_data to aws_copy_reader;
   alter role aws_copy_reader set default_transaction_read_only = on;
   ```

   `bypassrls` hace falta porque `pg_dump` se niega a leer tablas con RLS que lo filtrarían; `pg_read_all_data` da `select` en todo y nada más. Por verificar que el usuario `postgres` de Supabase pueda dar `bypassrls` y `pg_read_all_data`; si no, usar la URL de `postgres` (el script fuerza solo lectura en cada sesión y lo comprueba antes de leer). Comprobación: con ese rol, `create table x(id int)` debe fallar con "read-only transaction".

2. Mateo: crear una llave S3 de Storage solo para la copia (Storage → S3 Connection → New access key). Supabase no tiene llaves S3 de solo lectura; el script solo lista y descarga. Se revoca al terminar el corte (§7).

3. Mateo: guardar en GitHub (Settings → Environments, en `staging` para el ensayo y en `production` para el corte) los secretos `SUPABASE_SOURCE_DB_URL` (URL del *session pooler*, ver [infra/datacopy/README.md](../infra/datacopy/README.md)), `SUPABASE_SOURCE_S3_ACCESS_KEY_ID`, `SUPABASE_SOURCE_S3_SECRET_ACCESS_KEY` y las variables `SUPABASE_SOURCE_DB_CA_CERT` (certificado de la CA de la base, para `verify-full`), `SUPABASE_SOURCE_S3_ENDPOINT` y `SUPABASE_SOURCE_S3_REGION`. Recomendado: en el environment `production`, una regla de *required reviewers* con Mateo, para que ningún job de producción corra sin su aprobación.

4. Desplegar la infraestructura y la web a producción: Actions → Deploy AWS → Run workflow → `production`, desde el mismo commit que tiene producción en Supabase (mismas migraciones). La web queda en `https://transport.amplify.app`, sin tráfico pero abierta: quien tenga la dirección ve `/login`. Comprobación: los dos jobs terminan en verde y el paso de migraciones dice la misma última migración que `supabase_migrations.schema_migrations` del Supabase de producción.

5. Mateo, en la cuenta `transport-prod`: secretos de los stacks como en staging (`SupabaseMigrationSecret` con la URL y la llave anon del Supabase de producción, para que las cuentas se muevan al iniciar sesión; secretos de las Lambdas; llaves de Amazon Location), salida del sandbox de SMS y suscripción a las alarmas (release.md §7.4 a §7.10). Lo que el ensayo mostró que es fácil olvidar:
   - `TripRoutePathSecret…`: `"MAPS_PROVIDER": "aws"` y `"AWS_LOCATION_API_KEY"` con la llave `transport-production-server`. Sin ellos la función responde bien y el viaje se queda con el trazo aproximado. Hecho en las dos cuentas el 2026-12-15; el ensayo (§3.1) falla si el trazo no sale de Amazon Location.
   - `DispatchNotificationsSecret…`: `EMAIL_PROVIDER_API_KEY`, `EMAIL_FROM` y `"SITE_URL": "https://transport.amplify.app"`. Sin los dos primeros los correos de aviso solo se registran en el log.
   - `SupabaseMigrationSecret…`: necesita `url`, `anonKey` y `serviceRoleKey` (la llave *legacy* `service_role`, que es un JWT); sin la última nadie puede registrarse ni recuperar una cuenta que no se ha movido. Se guardó completo el 2026-12-15. Falta verlo funcionar con una cuenta real.

6. Admin y Logística (D46): sus cuentas tienen TOTP en Supabase y el trigger no las migra (release.md §7.6). Mateo las crea en Cognito con `aws cognito-idp admin-create-user --user-pool-id <pool> --username <correo> --message-action SUPPRESS --user-attributes Name=email,Value=<correo> Name=email_verified,Value=true Name=custom:app_user_id,Value=<id de Supabase>`. Así la cuenta queda en `FORCE_CHANGE_PASSWORD` y Cognito **no le manda el código de recuperación** (la pantalla dice que sí, porque los clientes ocultan los errores de cuentas): hay que pasarla a `CONFIRMED` con `aws cognito-idp admin-set-user-password --permanent` y una contraseña al azar que nadie guarda. Después cada uno entra con la recuperación de contraseña y da de alta su TOTP en `/segundo-factor`. Las dos cuentas de producción ya están en `CONFIRMED` (2026-12-16) y al admin le llegó el código. Comprobación: `admin_list_users` responde con `aal2` y no con `aal1`.

7. Ensayo con datos reales en staging (§3.2), con tiempo medido.

8. Build de la app con las variables de AWS lista en TestFlight y en la pista interna de Play, sin publicar: subir `version` en `app.config.ts` y correr Mobile release con `profile = production`, `backend = aws` ([release.md §7.16](release.md#716-app-con-backend-en-aws-y-versión-mínima-aws17)). Comprobación: la app de TestFlight entra con una cuenta de prueba de `transport-prod`.

## 3. Ensayo en staging

### 3.1 Con la seed (lo que corre AWS11)

Actions → AWS rehearsal and data copy → Run workflow → `source = demo`, `environment = staging`. El job:

1. Levanta Supabase en el runner con las migraciones, la seed, un PDF en `trip-documents` y otro en `documents` (la constancia de situación fiscal que Transportes Regios comparte con Ana). Revisa también las direcciones de la web de staging (§3.2); en este ensayo solo avisa.
2. Copia con los mismos scripts del corte: `dump-source.sh` en solo lectura, la tarea de restauración en Aurora de staging y `copy-storage.sh` al bucket de archivos.
3. Crea usuarios de Cognito para ocho cuentas demo (`rehearsal-accounts.sh`, contraseñas al azar en cada corrida).
4. Compila la web con todos los backends en AWS (Cognito, PostgREST, AppSync Events y S3; sin Supabase) y la despliega al entorno `preview` de la app de Amplify de staging (el plan de la app admite dos entornos, `preview` y `production`, y no se pudo crear un tercero). Al terminar quita las variables del ensayo de `preview`, así el siguiente Deploy AWS lo deja como lo dejó AWS4. El job de la web del ensayo comparte el grupo de concurrencia del job `web` de Deploy AWS, así que los dos nunca despliegan a `preview` al mismo tiempo; si la variable de un ensayo no se puede quitar, el job falla y dice cómo quitarla a mano.
5. Corre las pruebas de [e2e/aws/](../e2e/aws). Las que escriben (AWS18):
   - `writes.spec.ts`: Andrea y Ana se escriben en el chat del viaje y el mensaje llega por AppSync Events sin recargar; Andrea sube la Carta Porte a S3, Ana la abre y recibe los mismos bytes, y Luis (otra empresa) recibe 404.
   - `account-writes.spec.ts`: una cuenta se registra en Cognito, entra con su empresa y pide recuperar su contraseña; el admin da de alta su app autenticadora y solo entra al panel con el código. La cuenta usa el simulador de correo de SES (`success+…@simulator.amazonses.com`). Nadie lee ese buzón: el job la confirma con su rol de AWS y la borra al final.
   - `functions.spec.ts` (AWS23): Andrea oferta, Luis acepta y Andrea asigna el viaje, que pide su trazo a `trip-route-path`; Ana abre un documento compartido y Luis recibe 404; un admin y Jorge suben sus CFDI, uno con el receptor equivocado se rechaza, y cada lado descarga solo el suyo.
   - `invitations.spec.ts` (AWS22): operador nuevo, operador que restablece su acceso y coordinador.

   Las de lectura, en [rehearsal.spec.ts](../e2e/aws/rehearsal.spec.ts): anónimo redirigido a iniciar sesión; cliente, Gerente, coordinadores y hombre-camión entran con Cognito y leen por PostgREST; RLS en Aurora separa unidades de negocio y empresas; una sesión con un token que Cognito no firmó no recibe datos.

El reporte y las capturas quedan como artefacto del job (solo datos demo).

Después del ensayo la base de staging queda con la seed y lo que escribieron las pruebas (mensajes, un documento, una empresa), todo inventado. La copia siguiente lo reemplaza. El siguiente Deploy AWS vuelve a agregar las cuentas de la prueba de humo de PostgREST.

### 3.2 Con datos reales

Igual, con `source = supabase`, `environment = staging`. Copia producción a staging en solo lectura; no corre E2E (las cuentas reales no tienen usuario de Cognito hasta que entran). Sirve para medir el tiempo de la copia y revisar conteos. Ojo: la web de staging en Amplify queda con datos reales; pide usuario y contraseña desde AWS16 (release.md §7.5; la copia se detiene si no los pide). Al terminar, volver a copiar la seed.

Corrió el 2026-12-14 y otra vez el 2026-12-15, ya con las direcciones viejas de `transport-web` cerradas (§10).

Antes de leer nada del origen, el workflow lista todos los entornos y despliegues de esa app y pide `/login` a cada dirección sin contraseña ([amplify-web-closed.sh](../scripts/amplify-web-closed.sh)). Solo sigue si todas responden 401, 403, 404 o 410, o mandan al acceso de IAM Identity Center. Para saber si siguen cerradas sin copiar nada: `AWS_PROFILE=transport-staging bash scripts/amplify-web-closed.sh transport-web`. El control de acceso de Amplify responde 403 o un 302 hacia ese acceso; cualquier otra redirección cuenta como abierta (AWS27).

## 4. Día del corte, en orden

| Hora | Paso | Comprobación |
| --- | --- | --- |
| T-60 min | Avisar el inicio (§4.1). Confirmar que nadie hará merge. Tener listo el cambio de T+50 en Vercel y comprobar que ese día Vercel acepta despliegues: el 2026-12-15 rechazó dos por su límite diario de archivos. Revisar que el último Deploy AWS de producción y el de Supabase son del mismo commit. Si hay builds de la app que apuntan a Supabase en teléfonos: en `/admin/ajustes` de la web actual, guardar el enlace y la versión mínima de la build de AWS (después de T-0 Supabase ya no acepta el cambio). Desde ese momento esas builds quedan bloqueadas | Misma última migración en los dos |
| T-0 | Solo lectura en Supabase (SQL Editor, Mateo): `alter role authenticated set default_transaction_read_only = on; alter role anon set default_transaction_read_only = on; alter role service_role set default_transaction_read_only = on; notify pgrst, 'reload config';` y `update cron.job set active = false;` | Desde la web de Vercel, guardar algo debe fallar. Por verificar en el ensayo: que el PostgREST de Supabase aplique la configuración de rol al cambiar de rol en cada petición; si no, poner la web en mantenimiento y apagar las Edge Functions que escriben |
| T+5 | Actions → AWS rehearsal and data copy → `step = copy`, `source = supabase`, `environment = production`, `confirm = copiar-a-produccion`. La tarea pausa las tareas de pg_cron de Aurora antes de cargar y en producción las deja pausadas, para que ninguna (por ejemplo `expire-stale-loads`) cambie la copia mientras se revisa | El log de la tarea muestra "Restored" con el conteo de cada tabla y "pg_cron jobs active: 0"; el paso de archivos dice "0 without the same file in S3" |
| T+35 | Revisar en Aurora de producción (tarea de migraciones o consola de RDS Query Editor si se habilita): `select count(*) from auth.users`, `from public.trips`, `from storage.objects` contra los mismos conteos en Supabase | Iguales |
| T+38 | Mateo: en Secrets Manager de `transport-prod`, agregar `"DATA_BACKEND": "aws"` y `"STORAGE_BACKEND": "aws"` (AWS14) al secreto `/transport/functions/data-api-secret-arn` y poner `{ "dataBackend": "aws" }` en `/transport/storage/data-api-secret-arn` (AWS13). Las funciones lo leen en 5 minutos como máximo | Log de `transport-cron-dispatch-notifications` sin `not_configured` ni `service token failed` |
| T+40 | Mateo entra a `https://transport.amplify.app` con su cuenta (se mueve a Cognito al entrar) y con la del admin (TOTP) | Ve sus viajes; `/admin/usuarios` abre con el código |
| T+45 | Probar: publicar una carga de prueba, ofertar, mandar un mensaje en el chat (llega sin recargar, AppSync Events), subir y abrir un documento | Todo responde; el log de PostgREST no tiene 5xx |
| T+50 | Cambiar la entrada de la web: en el proyecto de Vercel, redirección temporal (307) de `/:path*` a `https://transport.amplify.app/:path*`. Temporal, porque los navegadores guardan una permanente y estorbaría al regresar (§6). Conservar la ruta deja funcionando los enlaces ya enviados. Publicar la build de la app. En `/admin/ajustes` de la web de Amplify, guardar el enlace de cada tienda y la misma versión mínima (la copia trae los valores de Supabase: comprobar) | `https://transport-five-delta.vercel.app/login` lleva a `https://transport.amplify.app/login` |
| T+55 | Reactivar las tareas de pg_cron en Aurora: el mismo workflow con `step = resume-cron`, `environment = production`, `confirm = copiar-a-produccion`. Revisar los secretos de las Lambdas de producción | El log dice cuántas tareas quedaron activas; `cron.job_run_details` con corridas exitosas |
| T+60 | Avisar el fin con la dirección nueva (§4.1). Vigilar alarmas, logs de PostgREST, de las Lambdas y Sentry durante 2 horas | Sin errores nuevos |

Si un paso falla y no se arregla en 15 minutos, se regresa (§6).

### 4.1 Avisos a los usuarios

Los manda JP por WhatsApp. Entre corchetes va lo que se llena al agendar. Todos tienen que volver a iniciar sesión, porque la sesión de la web anterior no pasa a la nueva.

72 horas antes:

> El [día] de [hora] a [hora] vamos a cambiar Transport de servidor. En ese rato vas a poder consultar tus cargas y viajes, pero no publicar, ofertar, mandar mensajes ni subir documentos. Al terminar, la página va a estar en https://transport.amplify.app. Entras con el mismo correo y la misma contraseña.

Al terminar:

> Ya puedes usar Transport en https://transport.amplify.app. Guarda esa dirección. La anterior te lleva a la nueva. Vuelve a iniciar sesión con tu correo y tu contraseña de siempre. Si no te deja entrar, usa "¿Olvidaste tu contraseña?" y te llega un código por correo (revisa spam). Si sigue sin funcionar, escríbeme por aquí.

A quien tenga la app se le agrega la línea de §0.2: el enlace de la versión nueva o que espere. Al admin y a Logística les avisa Mateo aparte, porque entran con la recuperación de contraseña y dan de alta otra vez su app autenticadora (§2 paso 6).

## 5. Comprobaciones después del corte

- Primeras 24 horas: cada usuario que entra aparece en Cognito con su `custom:app_user_id` igual a su id de siempre.
- `cron.job_run_details`: `dispatch-notifications` cada minuto sin errores.
- Archivos: abrir un documento compartido y una evidencia de viaje.
- Costo: Cost Explorer de `transport-prod` a la semana, contra §8.
- Alertas: presupuesto de US$300 al mes de la cuenta (ver §8: el estimado típico lo pasa).

## 6. Regreso a Supabase

Antes de abrir tráfico (hasta T+60): no se escribió nada en AWS que importe.

1. Quitar la solo lectura en Supabase: `alter role authenticated reset default_transaction_read_only;` (lo mismo para `anon` y `service_role`), `notify pgrst, 'reload config';`, `update cron.job set active = true;`.
2. Si ya se cambió la entrada de la web, quitar la redirección en Vercel. La app nueva no se publicó todavía; si se publicó, sacar otra build que apunte a Supabase (Mobile release con `backend = supabase`; release.md §5 y §7.16).
3. Avisar a los usuarios.

Después de abrir tráfico: lo escrito en Aurora no existe en Supabase. No hay una copia de regreso automática (los scripts van de Supabase a Aurora). Mientras Supabase siga intacto en solo lectura (30 días), regresar quiere decir: poner AWS en solo lectura (los mismos `alter role` en Aurora), exportar lo que cambió desde el corte (`audit_log` y las columnas `created_at`/`updated_at` dan qué filas) y cargarlo a mano en Supabase. Por eso la decisión de quedarse o regresar se toma en las primeras 24 horas. Una copia de regreso automatizada es seguimiento.

## 7. Baja de Supabase y Vercel (30 días después)

Mientras tanto Supabase queda en solo lectura y Vercel con la redirección, como respaldo. A los 30 días, si no se regresó:

1. Respaldo final: `pg_dump` completo del Supabase de producción (esquema y datos, con `auth`) y copia de los buckets, guardados en un bucket de `transport-prod` con retención (Glacier) y acceso solo de Mateo. Comprobar que el archivo restaura en una base local.
2. Revocar la llave S3 de la copia y borrar el rol `aws_copy_reader`. Borrar los secretos `SUPABASE_SOURCE_*` de GitHub.
3. Vaciar el secreto `SupabaseMigrationSecret` de Cognito: las cuentas que no entraron en 30 días tendrán que recuperar su contraseña (plan-aws.md §7). Las Lambdas de Cognito guardan el secreto 5 minutos: esperar 5 minutos después de vaciarlo antes de pausar Supabase o rotar la llave service role; antes de eso el registro podría rechazarse.
4. Rotar o borrar los secretos que vivían en Supabase (Twilio, HERE, Google, Resend, la llave de SMS de AWS3 si ya no se usa).
5. Pausar el proyecto de Supabase y, una semana después, borrarlo. Borrar el proyecto de Vercel y su dominio.
6. En el repo: quitar `deploy.yml`, `deploy-production.yml`, `deploy-staging.yml` y `release.yml` de Supabase/Vercel, marcar D27 como reemplazada por D60 y actualizar release.md.

## 8. Costo mensual estimado de producción

Precios de lista de us-east-1 que conozco al 2026-12-14; **por verificar con la calculadora de AWS** (no se consultó la API de precios: necesita credenciales de la cuenta). Supuestos: piloto con 200 a 1,000 usuarios activos al mes, la configuración de producción de los stacks (Aurora 0.5 a 8 ACU con lectora, 2 tareas de PostgREST, endpoints en 2 AZ). 730 horas al mes.

| Servicio | Mínimo (US$) | Típico (US$) | Supuesto |
| --- | --- | --- | --- |
| Aurora Serverless v2, cómputo (US$0.12 por ACU-hora) | 87.60 | 175.20 | Escritora y lectora a 0.5 ACU; típico 1 ACU cada una |
| Aurora, almacenamiento y E/S | 5.00 | 22.00 | 10 a 20 GB; 20 a 100 millones de E/S |
| Fargate, PostgREST (2 tareas de 0.5 vCPU y 1 GB) | 36.04 | 36.04 | |
| Balanceador de aplicación | 19.34 | 22.27 | 0.5 a 1 LCU |
| Endpoints de interfaz (6 en 2 AZ) | 87.60 | 87.80 | Secrets Manager, ECR (2), Logs, STS, Lambda |
| Cognito, plan Plus (US$0.02 por usuario activo) | 4.00 | 20.00 | 200 a 1,000 usuarios activos |
| Secrets Manager (12 a 14 secretos) | 4.80 | 5.60 | |
| CloudWatch Logs y flow logs | 2.50 | 10.00 | 5 a 20 GB al mes |
| Amplify Hosting (web) | 5.00 | 20.00 | Por uso |
| Amazon Location (mapas, lugares, rutas) | 5.00 | 25.00 | Por uso |
| SMS de End User Messaging | 10.00 | 50.00 | El tope es el límite de gasto de US$50 |
| AWS WAF (AWS15) | 11.60 | 12.80 | Un web ACL con 6 reglas (US$11) y 1 a 3 millones de peticiones; desde febrero de 2027 solo las peticiones (release.md §7.12) |
| S3, Lambda, AppSync Events, CloudFront, ECR | 3.00 | 10.00 | Casi todo dentro de la capa gratuita |
| **Total** | **281.48** | **496.71** | |

Lo más caro es Aurora y los endpoints de interfaz. Para bajarlo, sin tocar las migraciones:

- Endpoints en una sola AZ en producción (`interfaceEndpointAzs: 1` en `config.ts`): US$43.80 menos; si esa AZ falla, las tareas de la otra no llegan a los servicios de AWS.
- Sin lectora en Aurora (`readers: 0`): US$43.80 menos como mínimo; una falla de la escritora tarda más en recuperarse.
- RDS PostgreSQL `db.t4g.small` Multi-AZ en lugar de Aurora: precio por verificar; sin escalar ni pausar.

Hoy se paga Supabase Pro y Vercel Pro (precio por verificar con las facturas de Mateo). La alerta de presupuesto de producción está en US$300 al mes ([account-baseline.yaml](../infra/bootstrap/account-baseline.yaml)): el estimado típico la pasa, así que Mateo decide si la sube o aplica los ahorros de arriba antes del corte.

## 9. Seguimiento consolidado de AWS1 a AWS10

Lo que dejaron pendiente los PR #146 a #159, agrupado. "Corte" quiere decir que bloquea §4.

### Corte

| Pendiente | Bloque |
| --- | --- |
| ~~Registro, confirmación y recuperación de contraseña con Cognito en la web y la app; recuperación de cuentas no migradas (migrarlas con la API de administración de Supabase); *Pre sign-up* que rechace correos que existen en Supabase~~ Hecho en AWS12. Falta: `serviceRoleKey` en el secreto (Mateo) y recuperación en la app | AWS7, AWS12 |
| ~~Credencial de servicio aceptada por PostgREST para `storage-signer` (`confirm`), las Lambdas y `dispatch-notifications`~~ Hecho en AWS13. Los handlers que llamaban a `/auth/v1/user` aceptan la sesión de Cognito desde AWS21. ~~Mover a Cognito la creación de usuarios de `redeem-invitation`~~ Hecho en AWS22. Probado en staging el 2026-12-15: subidas con `confirm` y `dispatch-notifications` con `DATA_BACKEND=aws` | AWS6, AWS9, AWS10, AWS13 |
| ~~`documents` e `invoices` a S3; `shared-document-url` y CFDI sobre S3 (subir el XML y el PDF con URL firmada por el tope de 6 MB)~~ Hecho en AWS14. Probado en el ensayo del 2026-12-15 (AWS23): un documento compartido y el CFDI de los dos lados | AWS6, AWS9, AWS14 |
| ~~Ruta `/functions/v1/*` en CloudFront o `FUNCTIONS_URL` en los clientes~~ Hecho (AWS15) | AWS9 |
| ~~Web de producción en Amplify y la URL de Amplify en `WEB_REFERERS` (Location) y `webOrigins` (S3)~~ Hecho en AWS16 (`infra/src/web-origins.ts`); falta el primer despliegue a producción, que confirma la dirección | AWS2, AWS4, AWS6, AWS16 |
| ~~SES con dominio propio para los correos de Cognito~~ Código en AWS19 (stack `TransportEmail`, plantillas en español, activación con `SES_DOMAIN`). Falta: que Mateo elija el dominio y haga los pasos de release.md §7.14 | AWS7, AWS19 |
| ~~AWS WAF con límite de peticiones delante de CloudFront y de las function URL~~ Hecho (AWS15); concurrencia reservada lista, se aplica cuando Mateo suba la cuota de Lambda (hoy 10 en las dos cuentas) | AWS8, AWS9 |
| ~~Refrescar el token de Cognito y guardar las cookies en el proxy de la web~~ Hecho en AWS12 | AWS8, AWS12 |
| Decidir con Mateo si el admin y Logística vuelven a escribir su código cada hora con Cognito. AWS12 lo dejó igual (cada hora): D46 pide el código por sesión, pero un refresh no dice nada de la sesión y no hay forma segura de dar `aal2` a un token refrescado (release.md §7.6) | AWS7, AWS12 |
| ~~Control de acceso de la web de staging en Amplify antes de copiarle datos reales~~ Hecho en AWS16: la web de staging pide usuario y contraseña, y el workflow de copia se detiene si no la pide | AWS4, AWS16 |

### Antes o poco después del corte

| Pendiente | Bloque |
| --- | --- |
| Reducir `AdministratorAccess` del rol de despliegue a los roles de `cdk bootstrap` (y conservar `amplifygen3`) | AWS1, AWS4 |
| Mateo: actualizar el StackSet de la línea base con `GitHubRepository = mateopirela@131885138/transport@1420122836` | AWS1 |
| Rotación de la contraseña de `authenticator` y del secreto de cron; volver a copiar el JWKS si Cognito rota llaves | AWS8, AWS9 |
| Rotar la llave de la credencial de servicio una vez al año (tres despliegues, release.md §7.13) | AWS13 |
| Prueba de humo automática del WebSocket de AppSync Events en deploy-aws.yml | AWS10 |
| Sentry en las Lambdas (hoy solo CloudWatch) | AWS9 |
| ~~Limpieza de archivos subidos a S3 que nunca se confirmaron~~ Hecho en AWS14: etiqueta `transport-upload=pending` y regla de ciclo de vida de 1 día | AWS6 |
| Acotar el rol de SMS de Cognito; revisión periódica de la *protect configuration* | AWS3, AWS7 |
| Revisar si la escritora de staging se pausa con pg_cron (métrica `ServerlessDatabaseCapacity`) | AWS5 |
| Certificado propio con TLS 1.2 mínimo y dominio propio | AWS4, AWS8 |
| Llave de Location para búsquedas desde la app, si se usa | AWS2 |
| Mover Stripe cuando vuelva la suscripción (AWS19 revisó que hoy nada lo llama, §0.1) | AWS9 |
| ~~Revisar el aviso de vulnerabilidad de Next.js 16.4.1~~ Hecho: `main` está en 16.4.5 (#166) y `pnpm audit` ya no reporta ningún aviso de `next` (2026-12-14) | AWS4, AWS16 |

### Por verificar en staging

| Qué | Bloque |
| --- | --- |
| Entrega de SMS en México sin sender ID y precio por mensaje | AWS3 |
| Casetas de Amazon Location en el corredor MTY–GDL | AWS2 |
| `BYPASSRLS` de `service_role` en Aurora | AWS5 |
| Cuánto espera `aws_lambda.invoke` si Lambda no responde | AWS10 |
| Subida a S3 de punta a punta (firma, `PUT`, `confirm`, lectura): la corre cada Deploy AWS a staging desde AWS14 (paso "Smoke test files in S3") | AWS6, AWS14 |

### De AWS11

| Pendiente | Para quién |
| --- | --- |
| ~~Repetir el ensayo con datos reales (§3.2)~~ Hecho el 2026-12-15 | |
| Copia de regreso automatizada (Aurora a Supabase) | Seguimiento |
| ~~E2E del admin con TOTP en Cognito y de escrituras (chat en tiempo real, subida de archivos) en el ensayo~~ Hecho en AWS18; todas pasan desde AWS20 | AWS18 |
| Que `dump-source.sh` pueda tomar `pg_read_all_data` y `bypassrls` en Supabase (§2 paso 1) | Por verificar |
| Que el PostgREST de Supabase aplique `default_transaction_read_only` por rol (§4, T-0) | Por verificar |
| ~~El aviso "no configurado" del inicio de sesión depende de las variables de Supabase aunque el acceso sea con Cognito~~ Hecho en AWS12 | AWS12 |

### De AWS18

| Pendiente | Para quién |
| --- | --- |
| ~~Bloqueos 1 a 3 de §0~~ Hechos en AWS20, AWS21 y AWS22; probados en el ensayo de AWS23 | AWS23 |
| ~~Que el workflow de copia revise también los despliegues viejos de staging, no solo la dirección principal~~ Hecho en AWS23 | AWS23 |
| Recuperar una contraseña con un código leído de un correo real (a mano, en staging) | Mateo |
| La pantalla de alta de la app autenticadora dice que el factor se borra "desde el panel de Supabase"; con Cognito es en Cognito | Bloque nuevo |

### De AWS20

| Pendiente | Para quién |
| --- | --- |
| ~~Correr las dos pruebas de `e2e/aws/writes.spec.ts` contra la web con AWS20~~ Pasan (2026-12-15) | AWS23 |
| ~~`redeem.ts` sigue con `createBrowserSupabase()`~~ Hecho en AWS22: usa `publicFunctionsCaller()` | AWS22 |
| El token de acceso (1 hora) todavía llega al navegador para abrir el WebSocket de AppSync Events. Quitarlo pide otra credencial solo para tiempo real | Seguimiento |

### De AWS22

| Pendiente | Para quién |
| --- | --- |
| ~~Correr `e2e/aws/invitations.spec.ts`: operador nuevo por teléfono, operador que restablece su acceso y coordinador por correo~~ Pasan (2026-12-15) | AWS23 |
| El token de acceso de un operador sigue sirviendo en PostgREST hasta una hora después de restablecer su acceso (Cognito solo corta el refresh). En Supabase pasa lo mismo | Seguimiento |
| Si la Lambda se cae justo entre usar un enlace de restablecer acceso y guardar la contraseña, ese enlace queda usado y hay que generar otro. En los demás errores el enlace se devuelve | Seguimiento |

### De AWS23

| Pendiente | Para quién |
| --- | --- |
| Secreto de correo de las Lambdas (bloqueo 8 de §0); el de mapas quedó lleno en las dos cuentas el 2026-12-15 | Mateo |
| Ver la ruta de camión dibujada por Amazon Location en el ensayo. La prueba acepta el trazo aproximado y deja un aviso; con la llave en el secreto debe responder `road` | Después de Mateo |
| Un aviso push real desde AWS: ninguna cuenta demo tiene un teléfono registrado (`"pushed":0` en todas las corridas) | Con la build de la app (§2 paso 8) |

### De AWS17

| Pendiente | Para quién |
| --- | --- |
| Crear en EAS las credenciales de iOS (interactivo; el keystore de Android ya existe) y poner `EXPO_PUBLIC_SITE_URL` (release.md §7.16) | Mateo |
| Subir `version` de la app antes de la build de producción del corte | Quien haga la build |
| Mapa real en Android con Amazon Location (hoy, sin Google, la ruta esquemática). Necesita un módulo nativo de mapas y una llave restringida a la app | Seguimiento |

### De AWS15

| Pendiente | Para quién |
| --- | --- |
| Pedir en Service Quotas 1,000 ejecuciones simultáneas de Lambda en `transport-staging` y `transport-prod`, y luego subir `ACCOUNT_CONCURRENCY` en `infra/src/stacks/concurrency.ts` | Mateo |
| Revisar las métricas y muestras de WAF después del ensayo (`PerIp`, `CrossSiteScripting_BODY`) y ajustar límites si bloquean tráfico real | Por verificar en el ensayo |
| ~~Que los handlers acepten el token de Cognito (hoy `/auth/v1/user` de Supabase)~~ Hecho en AWS21 | AWS21 |
| ~~`redeem-invitation` en la web sigue en Supabase (registro con Supabase Auth)~~ Hecho en AWS22 | AWS22 |
| Rotación del secreto de origen junto con un despliegue de `TransportApi` | Seguimiento |
| WAF de la web en Amplify (firewall propio de Amplify) | Seguimiento |

### De AWS16

| Pendiente | Para quién |
| --- | --- |
| ~~Confirmar el nombre de la app de Amplify de producción~~ Hecho: se llama `transport` (Mateo, 2026-12-15) | Mateo |
| ~~Primer Deploy AWS a `production` con la web~~ Hecho el 2026-12-15: `https://transport.amplify.app`, sin sufijo | |
| ~~Cerrar los despliegues de staging anteriores a AWS16~~ Hecho el 2026-12-15: el entorno `preview` de `transport-web` tiene control de acceso con `--scope non-active`, así que cada despliegue que no es el activo pide entrar con IAM Identity Center (grupo `transport-staging-web`). El activo sigue con su contraseña | |

## 10. Resultado del ensayo en staging

Se llena con cada corrida de §3.1 (fecha, commit, duración de la copia, resultado de las pruebas y enlace al job).

| Fecha | Commit | Copia | E2E | Job |
| --- | --- | --- | --- | --- |
| 2026-12-14 | `029df62` | Dump, archivos y subida del dump bien; la tarea falló sin cambiar nada: `permission denied for function alter_job` (el usuario maestro de Aurora no puede ejecutar `cron.alter_job`). Corregido con `update cron.job` | No corrió | [49366110520](https://github.com/mateopirela/transport/actions/runs/49366110520) |
| 2026-12-14 | `#161` | Bien: 15 cuentas, 1 archivo, 7 tareas de pg_cron activas al terminar; el archivo en S3 con su tamaño; 6 usuarios de Cognito | No corrió: Amplify no dejó crear el entorno `rehearsal` (límite de entornos del plan). Se usa `preview` | [49371147852](https://github.com/mateopirela/transport/actions/runs/49371147852) |
| 2026-12-14 | `#162` | Bien (como la anterior) | Web desplegada en `preview` (`https://preview-x3h3--transport-web.amplify.app`) con Cognito, PostgREST y Aurora. 5 de 6 pruebas bien: anónimo, Gerente, coordinadores (RLS por unidad de negocio), hombre-camión y sesión falsificada. La del cliente esperaba 404 en la carga de otra empresa y la página responde 200 con la pantalla de no encontrada (la ruta tiene `loading.tsx`); se corrigió la prueba | [49379845195](https://github.com/mateopirela/transport/actions/runs/49379845195) |
| 2026-12-14 | `#163` | Bien: 15 cuentas y 1 archivo en Aurora y S3, 7 de 7 tareas de pg_cron activas; 3 min 38 s | 6 de 6 en `preview` con Cognito, PostgREST y Aurora; web y E2E en 3 min 8 s; variables del ensayo quitadas de `preview` al terminar | [49388316041](https://github.com/mateopirela/transport/actions/runs/49388316041) |
| 2026-12-14 | `6e3a901` | **Datos reales** (`source = supabase`), 2 min 23 s: 19 cuentas y 4 archivos; "0 without the same file in S3" y 7 de 7 tareas de pg_cron activas. Enseguida se volvió a copiar la seed | No aplica | [49392058482](https://github.com/mateopirela/transport/actions/runs/49392058482) |
| 2026-12-14 | `c9a4f58` | Bien, 3 min 11 s | Bien | [49392701852](https://github.com/mateopirela/transport/actions/runs/49392701852) |
| 2026-12-15 | rama de AWS18 | Bien, 3 min 33 s | No corrió: error de configuración en la prueba nueva, corregido | [49469874857](https://github.com/mateopirela/transport/actions/runs/49469874857) |
| 2026-12-15 | rama de AWS18 | Bien, 3 min 31 s | 12 de 14. Pasan las lecturas, el registro, la recuperación y el admin con TOTP. Fallan el chat y la subida a S3 desde la web (bloqueo 1 de §0) | [49470823323](https://github.com/mateopirela/transport/actions/runs/49470823323) |
| 2026-12-15 | `b095009` (AWS18) | Bien, 3 min 29 s | Igual: 12 de 14, con los mismos dos fallos. Web y pruebas en 4 min 30 s | [49474051187](https://github.com/mateopirela/transport/actions/runs/49474051187) |
| 2026-12-15 | `64ef3b1` (AWS20 a AWS22) | Bien, 3 min 49 s | 17 de 17: primera vez que pasan el chat, la subida a S3 y las invitaciones. Web y pruebas en 4 min 30 s | [49583846244](https://github.com/mateopirela/transport/actions/runs/49583846244) |
| 2026-12-15 | `f3d10a0` (rama de AWS23) | Bien, 3 min 52 s: 2 archivos, "0 without the same file in S3", 7 de 7 tareas de pg_cron | 19 de 20. La prueba nueva del viaje pulsó "Aceptar" en la pantalla de la carga mientras cambiaba a la negociación; se corrigió la prueba | [49586864278](https://github.com/mateopirela/transport/actions/runs/49586864278) |
| 2026-12-15 | `c778bdb` (rama de AWS23) | Bien, 5 min 39 s | **20 de 20**, con trazo de ruta (aproximado, sin proveedor de mapas), documento compartido y CFDI. Web y pruebas en 7 min 6 s | [49589795880](https://github.com/mateopirela/transport/actions/runs/49589795880) |
| 2026-12-15 | `1b079bf` (rama de AWS23) | Bien, 6 min 33 s | **20 de 20**. El CFDI del transportista también se descarga de S3. Web y pruebas en 6 min 46 s | [49594837425](https://github.com/mateopirela/transport/actions/runs/49594837425) |
| 2026-12-15 | `f15267e` (AWS24 a AWS27) | **Datos reales** (`source = supabase`), 4 min: 19 cuentas y 4 archivos, 0 tokens de push y 7 de 7 tareas de pg_cron activas. La seed se volvió a copiar a los 49 minutos, porque se cortó la conexión desde la que se lanzaba | No aplica | [49628201027](https://github.com/mateopirela/transport/actions/runs/49628201027) |
| 2026-12-15 | `f15267e` | Bien: 18 cuentas y 2 archivos | **20 de 20**, con la ruta para camión de Amazon Location | [49638337375](https://github.com/mateopirela/transport/actions/runs/49638337375) |
| 2026-12-15 | `97b9f54` (X8) | Bien | **20 de 20**, con la ruta obligatoria para todos los viajes | [49720970060](https://github.com/mateopirela/transport/actions/runs/49720970060) |

## 11. AWS en reposo y cómo volver a encenderlo (AWS30)

**Qué queda encendido en las dos cuentas.** Amazon Location (las rutas de producción lo usan con `MAPS_PROVIDER=aws`) y los SMS de End User Messaging. También siguen, sin costo fijo o con uno de centavos: la red sin sus endpoints de interfaz, las Lambdas, Cognito, los buckets, AppSync, los secretos y las apps de Amplify, cuya web ya no tiene servidor de datos.

**Qué se borró.** `TransportApi` (PostgREST en Fargate, balanceador, CloudFront y WAF), `TransportDataCopy` y `TransportDatabase` (Aurora), y los endpoints de interfaz de `TransportNetwork` y `TransportFunctions`.

**Copias de las bases**, en RDS → Snapshots de cada cuenta: `transport-production-before-idle-20261216` (sin datos de usuarios: nunca recibió la copia) y `transport-staging-before-idle-20261216` (la seed de demo).

**Qué hace Deploy AWS ahora.** Cada push a `main`, y cada corrida manual con `stacks = needed`, despliega solo los stacks de `NEEDED_STACKS` con `-c idle=true`. `infra/src/idle.test.ts` revisa que ninguno cobre por hora.

**Para encender todo en una cuenta:**

1. Actions → Deploy AWS → Run workflow → el entorno, con `stacks = all`. Los pushes a `main` siguientes quitarían otra vez los endpoints de staging: si va a quedar encendido, cambiar antes `ALL_STACKS` en un PR.
2. La base nace vacía, con las migraciones. No hace falta restaurar el snapshot: los datos salen de Supabase (§3.2 y §4) o de la seed (§3.1).
3. La dirección del API cambia, porque CloudFront es nuevo. Las builds de la app que apuntan a AWS dejan de servir: sacar otras con Mobile release.
4. Correr el ensayo de §3.1. Este regreso **no se ha probado**: si un stack conserva un valor viejo del API o de la base, o falla porque un recurso ya existe, revisarlo antes de seguir.
