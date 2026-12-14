# Funciones en Lambda (AWS9)

Las Edge Functions de `supabase/functions` corren también en AWS Lambda, con el mismo `handler.ts`. Plan: [docs/plan-aws.md](../../../docs/plan-aws.md) §3 y §8. Producción sigue en las Edge Functions de Supabase hasta el corte (D60): nadie llama a estas Lambdas y la base de Aurora todavía no tiene datos.

## Cómo funciona

Cada `handler.ts` ya recibe su entorno como argumentos (`env`, `fetch`, `log`) y habla `Request` y `Response`, que Node.js tiene igual que Deno. En Supabase, `index.ts` conecta el handler con Deno; en AWS lo hace `runtime.ts`:

1. Convierte el evento de Lambda en un `Request`.
2. Llama al handler dentro del mismo `observe()` de B25 (id de petición, línea de log estructurada, 500 en JSON si algo truena).
3. Convierte la `Response` en la respuesta de Lambda.

`runtime.ts` no decide permisos ni tiene reglas de negocio. El entorno de cada invocación sale de dos secretos de Secrets Manager (ver abajo) y de las variables de la Lambda. Un secreto nunca puede reemplazar las variables del runtime (`AWS_REGION`, las credenciales del rol, `NODE_OPTIONS`…). Un valor vacío cuenta como si no existiera, así que cada función responde `not_configured` mientras su secreto tenga los valores iniciales.

Hay dos tipos de función:

| Tipo     | Funciones                                                                                                                      | Quién la llama                         | Cómo se autentica                                                                                                                                                                                          |
| -------- | ------------------------------------------------------------------------------------------------------------------------------ | -------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `url`    | `recommendations`, `redeem-invitation`, `shared-document-url`, `trip-route-path`, `issue-client-cfdi`, `validate-carrier-cfdi` | La web y la app, por la function URL   | Igual que en Supabase: el handler revisa el token del usuario (o el de la invitación). La URL no usa IAM. El handler responde CORS                                                                         |
| `invoke` | `dispatch-notifications`, `import-sat-lists`                                                                                   | pg_cron, desde Aurora con `aws_lambda` | IAM: solo el rol de Aurora puede invocarlas. No tienen URL. `runtime.ts` le pasa al handler el encabezado `x-dispatch-secret` con el secreto generado de la propia función, así que `handler.ts` no cambia |

Una función `url` rechaza un evento de cron y una `invoke` rechaza un evento de URL antes de llegar al handler.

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
| `lambda.ts`, `entries/*.ts`           | La entrada de cada Lambda: importa el `handler.ts` de Supabase y lo pasa a `runtime.ts`                                                          |
| `globals.d.ts`                        | El tipo `TextDecoder`, que Deno declara y `@types/node` no                                                                                       |
| `infra/src/stacks/functions-stack.ts` | Stack `TransportFunctions`                                                                                                                       |

## Secretos

Cada función lee dos secretos (JSON de `NOMBRE: valor`):

- **El del API de datos**, compartido (`DataApiSecret…`, ARN en `/transport/functions/data-api-secret-arn`): `SUPABASE_URL`, `SUPABASE_ANON_KEY`, `SUPABASE_SERVICE_ROLE_KEY`.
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

- **El rol de servicio contra PostgREST en AWS.** Los handlers usan la llave de servicio y verifican al usuario con `/auth/v1/user` de Supabase. PostgREST en AWS (AWS8) rechaza los tokens con `role = service_role` y Cognito no tiene `/auth/v1/user`. Mientras eso no cambie, estas Lambdas solo funcionan apuntando a un proyecto de Supabase; contra Aurora, las de cron responden error en el primer RPC. Es el mismo hueco que tiene `confirm` en `storage-signer` (AWS6). Hace falta una credencial de servicio que PostgREST acepte y validar el token de Cognito en los handlers.
- **Los clientes siguen llamando a Supabase.** La web y la app usan `supabase.functions.invoke`, que arma la URL con `SUPABASE_URL/functions/v1`. Para usar Lambda falta una ruta `/functions/v1/*` en el CloudFront de AWS8 o una variable `FUNCTIONS_URL` en los clientes.
- **Archivos de `documents` e `invoices`.** `shared-document-url` y las de CFDI siguen firmando y subiendo en Supabase Storage (`/storage/v1`). Moverlos a S3 cambia esos handlers.
- **Sentry.** `_shared/sentry.ts` usa el SDK de Deno; en Lambda los errores solo van a CloudWatch.
- **Tamaño de los CFDI.** Una function URL acepta hasta 6 MB por petición y un CFDI puede llegar a 6 MB más el multipart (XML de 1 MB y PDF de 5 MB). Los más grandes fallarían con 413 (por verificar en staging).
- **Límites de uso.** Las URL no usan IAM, como las Edge Functions; los límites por usuario siguen en la base (`consume_rate_limit`). No se reservó concurrencia (una cuenta nueva puede tener un límite de 10). Falta WAF o concurrencia reservada antes del corte.
- **Rotación** del secreto generado de las funciones de cron.
