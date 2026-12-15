# Funciones en Lambda (AWS9)

Las Edge Functions de `supabase/functions` corren también en AWS Lambda, con el mismo `handler.ts`. Plan: [docs/plan-aws.md](../../../docs/plan-aws.md) §3 y §8. Producción sigue en las Edge Functions de Supabase hasta el corte (D60): nadie llama a estas Lambdas y la base de Aurora todavía no tiene datos.

## Cómo funciona

Cada `handler.ts` ya recibe su entorno como argumentos (`env`, `fetch`, `log`) y habla `Request` y `Response`, que Node.js tiene igual que Deno. En Supabase, `index.ts` conecta el handler con Deno; en AWS lo hace `runtime.ts`:

1. Convierte el evento de Lambda en un `Request`.
2. Llama al handler dentro del mismo `observe()` de B25 (id de petición, línea de log estructurada, 500 en JSON si algo truena).
3. Convierte la `Response` en la respuesta de Lambda.

`runtime.ts` no decide permisos ni tiene reglas de negocio. El entorno de cada invocación sale de dos secretos de Secrets Manager (ver abajo) y de las variables de la Lambda. Un secreto nunca puede reemplazar las variables del runtime (`AWS_REGION`, las credenciales del rol, `NODE_OPTIONS`…). Un valor vacío cuenta como si no existiera, así que cada función responde `not_configured` mientras su secreto tenga los valores iniciales.

Hay dos tipos de función:

| Tipo     | Funciones                                                                                                                      | Quién la llama                                                                        | Cómo se autentica                                                                                                                                                                                                                   |
| -------- | ------------------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `url`    | `recommendations`, `redeem-invitation`, `shared-document-url`, `trip-route-path`, `issue-client-cfdi`, `validate-carrier-cfdi` | La web y la app, por `<DATA_URL>/functions/v1/<nombre>` (CloudFront y AWS WAF, AWS15) | Igual que en Supabase: el handler revisa el token del usuario (o el de la invitación). La URL no usa IAM, pero `runtime.ts` rechaza con 403 lo que no trae el secreto de origen de CloudFront (ver abajo). El handler responde CORS |
| `invoke` | `dispatch-notifications`, `import-sat-lists`                                                                                   | pg_cron, desde Aurora con `aws_lambda`                                                | IAM: solo el rol de Aurora puede invocarlas. No tienen URL. `runtime.ts` le pasa al handler el encabezado `x-dispatch-secret` con el secreto generado de la propia función, así que `handler.ts` no cambia                          |

Una función `url` rechaza un evento de cron y una `invoke` rechaza un evento de URL antes de llegar al handler.

## Ruta por CloudFront y AWS WAF (AWS15)

`supabase-js` arma la URL de una función como `<url>/functions/v1/<nombre>`. Con `DATA_BACKEND=aws` su URL es `DATA_URL`, la distribución de CloudFront de PostgREST (AWS8), así que esa misma distribución tiene un comportamiento por función que va a su function URL (y uno para el firmador de archivos de AWS6, `/functions/v1/storage-signer`). Todo pasa por AWS WAF (`edge-protection.ts`). La web y la app no necesitan una variable nueva: `routeAwsDataClient` manda `functions` al cliente de AWS, con el token de Cognito.

- **Nadie se salta WAF.** CloudFront agrega a cada petición el encabezado `x-transport-origin` con un secreto generado (`OriginSecret…` en Secrets Manager, ARN en `/transport/functions/origin-secret-arn`). CloudFormation lo copia a la configuración de la distribución con una referencia dinámica, así que el valor no está en el template. `runtime.ts` lo compara en tiempo constante con el mismo secreto (el último de `FUNCTION_SECRET_ARNS`, para que un valor escrito a mano en el secreto de la función no lo reemplace) y responde 403 sin llamar al handler si falta o no coincide. Sin el secreto, la función no responde a nadie.
- **Por qué no OAC.** Con _origin access control_ la URL necesita IAM y CloudFront firma cada petición: reemplaza el `Authorization: Bearer` del usuario que leen los handlers y, en POST, obliga al cliente a mandar el SHA-256 del cuerpo en `x-amz-content-sha256` (guía de CloudFront, "Restrict access to an AWS Lambda function URL origin"). Todas las llamadas de la web y la app son POST con token, algunas multipart.
- **La dirección del cliente.** Detrás de CloudFront, la IP de origen que ve Lambda es la de un servidor de CloudFront. Una CloudFront Function pone `event.viewer.ip` en `x-transport-viewer-ip` (reemplaza lo que mande el cliente) y `runtime.ts` la usa como `cf-connecting-ip` solo si el secreto de origen es válido. `redeem-invitation` sigue limitando por dirección real.
- **Concurrencia reservada.** `infra/src/stacks/concurrency.ts` tiene un valor por función. Las cuentas tienen el límite inicial de 10 ejecuciones simultáneas y Lambda solo deja reservar hasta el límite menos 100, así que no se aplica hasta que Mateo suba la cuota ([release.md §7.12](../../../docs/release.md#712-ruta-de-funciones-y-aws-waf-aws15)).

## Quién llama: la sesión de Cognito (AWS21)

`trip-route-path`, `shared-document-url`, `validate-carrier-cfdi` e `issue-client-cfdi` usan la credencial de servicio en nombre de un usuario, así que primero necesitan saber quién es. Las cuatro lo preguntan en un solo lugar, `callerIdOf` (`supabase/functions/_shared/caller.ts`):

- **En Supabase**, como siempre: `GET /auth/v1/user` con el token del usuario.
- **En AWS** (`"DATA_BACKEND": "aws"`), `runtime.ts` le pasa `verifyCaller` (`cognito-caller.ts`), y `/auth/v1/user` no se llama nunca. No se puede tener Cognito en las funciones con los datos en Supabase: ese PostgREST no acepta el token.

`cognito-caller.ts` hace dos revisiones y las dos tienen que pasar:

1. El token, con `aws-jwt-verify` (la librería de AWS) y el JWKS del grupo: firma, emisor, `client_id` de la web o de la app, `token_use = access` y vencimiento. Después, `role = authenticated` y `app_user_id` uuid, que es el id que usa PostgREST.
2. La sesión, con `GetUser` de Cognito y ese mismo token. La firma sigue siendo válida hasta una hora después de cerrar sesión o de deshabilitar la cuenta; `GetUser` la rechaza en cuanto Cognito la revoca, como hacía Supabase Auth. No usa permisos de AWS.

Una sesión rechazada es 401. Si Cognito o el JWKS no contestan, la función responde 502: no deja pasar a nadie ni cierra la sesión del usuario por una caída.

Esto solo dice quién llama. El rol, el segundo factor (`is_admin()` lee `aal` del token) y la empresa suspendida los sigue decidiendo Postgres en las mismas RPC. `recommendations` no está en la lista porque solo lee con el token del usuario, que PostgREST revisa; `redeem-invitation` recibe el token de la invitación, no una sesión.

`COGNITO_USER_POOL_ID` y `COGNITO_CLIENT_IDS` las pone CDK desde los parámetros de `TransportAuth`, solo en las funciones con `checksCaller` en `catalog.ts`.

Prueba en staging (`smoke.sh`, en cada Deploy AWS): con una sesión real de `smoke-a` corre la revisión con la configuración de la Lambda desplegada. Mientras el secreto del API de datos no tenga `"DATA_BACKEND": "aws"`, las cuatro funciones responden `not_configured` y el paso deja un aviso; cuando lo tenga, también las llama por CloudFront con esa sesión.

## Cuentas de operadores invitados (AWS22)

`redeem-invitation` es la única que crea cuentas. Con `"DATA_BACKEND": "aws"`, `runtime.ts` le pasa `invitedAccounts` (`cognito-accounts.ts`, la API de administración de Cognito) y el handler sigue `supabase/functions/redeem-invitation/cognito-redeem.ts` en lugar de llamar a Supabase Auth. Sin `COGNITO_USER_POOL_ID` responde `not_configured`.

CDK le da esa variable y cinco acciones sobre el grupo de usuarios (`INVITED_ACCOUNT_ACTIONS` en `functions-stack.ts`) por el campo `managesInvitedAccounts` de `catalog.ts`. El orden de los pasos y qué pasa cuando uno falla está en [seguridad.md](../../../docs/seguridad.md#invitaciones-con-cognito-aws22).

## pg_cron con `aws_lambda`

La migración `20261216000000_lambda_cron_invocations.sql` cambia las dos tareas que llamaban Edge Functions (`invoke_notification_dispatcher` e `invoke_sat_list_imports`). Primero preguntan a `invoke_function_lambda`:

- En Supabase y en CI no existe `aws_lambda`: responde `false` y la tarea sigue igual que antes (Vault y pg_net).
- En Aurora invoca `transport-cron-<nombre>` en modo `Event` (asíncrono) con `{ "body": … }`. El evento no lleva secretos ni URL.

Los nombres son fijos (`catalog.ts`), así que el rol de Aurora (`database-stack.ts`, solo `lambda:InvokeFunction` sobre `transport-cron-*`) y el SQL no necesitan referencias al stack de las funciones. Aurora llega a Lambda por el endpoint de interfaz que crea `TransportFunctions`, cuya política solo deja invocar esas funciones. Lambda no reintenta una invocación fallida: la siguiente corrida de pg_cron recoge lo pendiente. pgTAP: `supabase/tests/database/90_lambda_cron_invocations.test.sql` (con un sustituto de la extensión que registra las llamadas).

Las otras cinco tareas de pg_cron son SQL puro y no cambian.

## Las que no se movieron

| Función                                                | Por qué                                                                                                                                                                         |
| ------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `billing-checkout`, `billing-portal`, `stripe-webhook` | Stripe está inactivo (D24-E2). Moverlas obliga a empaquetar el SDK de Stripe y deja abierta una URL sin tráfico (el webhook es público). Se mueven cuando vuelva la suscripción |
| `send-sms`                                             | Solo la llama el _Send SMS Hook_ de Supabase Auth. Cognito (AWS7) manda sus SMS directo por End User Messaging, así que en AWS nadie la llamaría                                |

Una prueba revisa que cada carpeta de `supabase/functions` esté en `EDGE_FUNCTIONS` o en `NOT_PORTED`.

## Archivos

| Archivo                               | Qué hace                                                                                                                                         |
| ------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------ |
| `runtime.ts`                          | La capa entre Lambda y el handler (pruebas en `runtime.test.ts`, que corren los handlers reales de `recommendations` y `dispatch-notifications`) |
| `secrets.ts`                          | Lee los secretos con caché de 5 minutos; nunca registra un valor (`secrets.test.ts`)                                                             |
| `catalog.ts`                          | Qué funciones corren en Lambda, su tipo, memoria, tiempo límite y nombres de su secreto                                                          |
| `cognito-caller.ts`                   | Quién llama, desde una sesión de Cognito (AWS21; pruebas con llaves desechables en `cognito-caller.test.ts`)                                     |
| `smoke.sh`, `smoke-caller.ts`         | Prueba de humo en staging con una sesión real (AWS21)                                                                                            |
| `cognito-accounts.ts`                 | Las cuentas de operadores invitados en Cognito, para `redeem-invitation` (AWS22)                                                                 |
| `invited-operator.ts`                 | La marca con la que _Pre sign-up_ reconoce a un operador invitado                                                                                |
| `lambda.ts`, `entries/*.ts`           | La entrada de cada Lambda: importa el `handler.ts` de Supabase y lo pasa a `runtime.ts`                                                          |
| `globals.d.ts`                        | El tipo `TextDecoder`, que Deno declara y `@types/node` no                                                                                       |
| `infra/src/stacks/functions-stack.ts` | Stack `TransportFunctions`                                                                                                                       |

## Secretos

Cada función lee dos secretos (JSON de `NOMBRE: valor`):

- **El del API de datos**, compartido (`DataApiSecret…`, ARN en `/transport/functions/data-api-secret-arn`): `SUPABASE_URL`, `SUPABASE_ANON_KEY`, `SUPABASE_SERVICE_ROLE_KEY`. Con `"DATA_BACKEND": "aws"` (AWS13) esos tres se ignoran: la función usa PostgREST en AWS (`DATA_URL`, variable que pone CDK) y un token de servicio firmado en KMS (`SERVICE_TOKEN_KEY_ARN`). Ningún secreto puede reemplazar esas dos variables, ni las de Cognito (`COGNITO_USER_POOL_ID`, `COGNITO_CLIENT_IDS`).
- **El suyo** (`<Función>Secret…`): las llaves de sus proveedores y sus ajustes. La descripción del secreto dice qué nombres lleva. Cualquier variable que lea el handler puede ir ahí (por ejemplo `LOG_LEVEL` o `SENTRY_ENVIRONMENT`).

| Función                                                             | Su secreto                                                                                                                         |
| ------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------- |
| `dispatch-notifications`                                            | `EXPO_ACCESS_TOKEN`, `EMAIL_PROVIDER_API_KEY`, `EMAIL_FROM`, `SITE_URL`; `NOTIFICATIONS_DISPATCH_SECRET` lo genera Secrets Manager |
| `import-sat-lists`                                                  | `NOTIFICATIONS_DISPATCH_SECRET` (generado)                                                                                         |
| `recommendations`                                                   | `GOOGLE_ROUTES_API_KEY`, `MATCHING_WEIGHTS`, `ROAD_DISTANCE_FACTOR` (opcionales)                                                   |
| `trip-route-path`                                                   | `MAPS_PROVIDER`, `AWS_LOCATION_API_KEY`, `AWS_LOCATION_REGION`, `HERE_API_KEY`, `GOOGLE_ROUTES_API_KEY`                            |
| `issue-client-cfdi`                                                 | `CFDI_PROVIDER`, `CFDI_API_KEY`                                                                                                    |
| `redeem-invitation`, `shared-document-url`, `validate-carrier-cfdi` | Nada propio                                                                                                                        |

CloudFormation escribe el valor inicial de cada secreto. Si en un PR cambia la plantilla de un secreto (por ejemplo, se agrega un nombre a `secretNames`), el siguiente despliegue lo reemplaza y se pierden los valores guardados a mano: hay que volver a llenarlo.

## Pasos para Mateo (staging)

1. **No usar el Supabase de producción.** El secreto del API de datos lleva la llave de servicio. Con el de producción, las Lambdas de staging trabajarían sobre los datos reales.
2. Llenar el secreto del API de datos con un proyecto de pruebas de Supabase y los secretos de cada función que se quiera probar (Secrets Manager en la cuenta `transport-staging`). Las Lambdas los vuelven a leer cada 5 minutos.
3. Las URL quedan en `/transport/functions/<nombre>/url` y en las salidas del stack. Probar con `curl` y un token de ese proyecto, por ejemplo `trip-route-path` o `recommendations`.
4. Las de cron no se prueban desde fuera: corren cuando Aurora tiene notificaciones pendientes o a las 03:20 (hora de Ciudad de México) para las listas del SAT. Sus logs están en CloudWatch (`TransportFunctions-DispatchNotificationsLogs…`, `…ImportSatListsLogs…`).

## Pendiente (seguimiento)

- ~~**El rol de servicio contra PostgREST en AWS.**~~ Hecho en AWS13: con `"DATA_BACKEND": "aws"` en el secreto del API de datos, `runtime.ts` llama a `DATA_URL` con un token `service_role` firmado en KMS (`infra/functions/service-token/`, [release.md §7.13](../../../docs/release.md#713-credencial-de-servicio-para-postgrest-aws13)) en lugar de la llave de servicio. Los handlers que llamaban a `/auth/v1/user` aceptan la sesión de Cognito desde AWS21. `redeem-invitation` crea las cuentas en Cognito desde AWS22.
- ~~**Los clientes siguen llamando a Supabase.**~~ Hecho en AWS15: con `DATA_BACKEND=aws` la web y la app llaman a `<DATA_URL>/functions/v1/<nombre>`. La web llama a `redeem-invitation` directo desde el navegador, sin sesión (AWS22).
- ~~**Archivos de `documents` e `invoices`.**~~ Hecho en AWS14: con `"STORAGE_BACKEND": "aws"` en el secreto del API de datos, `shared-document-url` y las de CFDI usan S3 (`files.ts`, [release.md §7.15](../../../docs/release.md#715-documentos-facturas-y-cfdi-en-s3-aws14)).
- **Sentry.** `_shared/sentry.ts` usa el SDK de Deno; en Lambda los errores solo van a CloudWatch.
- ~~**Tamaño de los CFDI.**~~ Hecho en AWS14: con los archivos en S3, el XML y el PDF van con URL firmada y no pasan por Lambda (6 MB por petición).
- ~~**Límites de uso.**~~ AWS15: AWS WAF con límites por IP y sesión delante de las URL; la concurrencia reservada queda lista y se aplica cuando Mateo suba la cuota de Lambda (hoy 10). Los límites por usuario siguen en la base (`consume_rate_limit`).
- **Rotación del secreto de origen** (AWS15): CloudFormation lo copia a la distribución solo al desplegar `TransportApi`; rotarlo exige rotar y redesplegar los dos juntos.
- **Rotación** del secreto generado de las funciones de cron.
