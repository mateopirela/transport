# Plan de migración a AWS

Mateo pidió el 2026-12-13 "un plan para migrar todo a AWS" y ese mismo día eligió la **migración completa** (opción A, fases 1–5) con workflow. Las decisiones quedan en [decisiones.md](decisiones.md), "Enmiendas del 2026-12-13" (D60). Los bloques están en §8. Las verificaciones de servicios de AWS salen de su documentación oficial consultada ese día; lo que no se pudo confirmar está marcado como **por verificar**.

## 1. Qué hay hoy (inventario de `main` en `a3ec61d`)

Cifras contadas sobre el repo: las de la base, recorriendo las migraciones en orden (lo creado menos lo borrado); las del cliente, en el código de `apps/` y `packages/` sin pruebas ni E2E.

| Pieza | Hoy | Tamaño |
|---|---|---|
| Base de datos | Supabase Postgres 17 (`transport-prod`, us-east-1) con PostGIS, pg_cron, pg_net, pgcrypto y Vault | 98 migraciones, 72 tablas, 352 funciones (538 definiciones contando los reemplazos), 104 políticas RLS vigentes (134 creadas, 30 borradas; 12 en `storage.objects`), 242 usos de `auth.uid()` |
| API de datos | PostgREST de Supabase: la web y la app llaman directo a tablas y RPC con `supabase-js`; la autorización vive en Postgres (RLS) | ~265 `.from()` y ~195 `.rpc()` en `apps/` y `packages/` (sin pruebas) |
| Autenticación | Supabase Auth: correo y contraseña, código de 6 dígitos, recuperación, TOTP del admin y de Logística (D46), hooks de Auth (bloqueo por intentos de contraseña y de segundo factor; *Send SMS Hook* con la función `send-sms`) | 35 llamadas a `auth` (24 de acceso y cuenta, 11 de sesión) y 7 de MFA |
| Archivos | Supabase Storage: 5 buckets privados (`documents`, `evidence`, `chat`, `trip-documents`, `invoices`), con políticas en `storage.objects` | 14 llamadas en 12 archivos de la web y la app |
| Tiempo real | Supabase Realtime (`postgres_changes`) | 5 archivos: chat, aviso de notificaciones, refresco de pantallas, cargas en la app |
| Funciones | 12 Edge Functions en Deno (notificaciones, recomendaciones, invitación, documentos compartidos, CFDI, Stripe inactivo, SMS, listas del SAT, ruta de camión) | 7 tareas de pg_cron, 2 llamadas con pg_net + Vault |
| Web | Next.js 16.4.1 en Vercel (`transport-five-delta.vercel.app`), con `proxy.ts` (el antiguo middleware) | — |
| App | Expo / EAS (TestFlight, Play interna) | No cambia de proveedor |
| Mapas | Google Maps (web), Google Routes y HERE (servidor), sin llaves en producción | — |
| Pipeline de solicitudes | Agentes en Blaxel | Fuera de este plan |
| Despliegue | GitHub Actions → Supabase CLI + Vercel CLI | — |

**Lo más valioso que hay que conservar:** la autorización en Postgres (RLS + RPC) y sus pruebas pgTAP (92 archivos, ~3,780 aserciones). Una migración que obligue a reescribir eso en otra capa es la más cara y la más riesgosa.

## 2. Opciones

| Opción | Qué es | A favor | En contra |
|---|---|---|---|
| **A. Recomendada: Postgres en AWS + PostgREST + Cognito** | Aurora PostgreSQL (o RDS PostgreSQL) con las mismas migraciones; PostgREST en contenedor (ECS Fargate) para que `supabase-js` siga hablando con tablas y RPC; Cognito para el acceso; S3, Lambda y Amplify Hosting para lo demás | Conserva RLS, RPC y pgTAP casi intactos; los ~460 llamados de datos del cliente no se reescriben | Hay que operar PostgREST y una capa de compatibilidad de `auth.uid()`; el acceso (17 + 7 llamadas) sí se reescribe |
| B. Supabase autoalojado en AWS | Correr todos los servicios de Supabase en ECS/EC2 | Casi sin cambios de código | Operar ~10 servicios (Auth, Realtime, Storage, Kong…), parches y respaldos a cargo de Fulmis |
| C. Reescritura nativa (Amplify Gen 3 / AppSync / DynamoDB) | Rehacer el backend con servicios administrados | Todo administrado | Reescribir la autorización, el esquema y las pruebas: meses y riesgo alto |
| D. Solo lo periférico | Mapas, SMS y web en AWS; la base y Auth siguen en Supabase (que ya corre en AWS us-east-1) | Barato y sin riesgo | No es "todo en AWS": Supabase se sigue pagando aparte |

**Recomendación:** A, por fases. La fase 1 (mapas, SMS y web) sirve también si al final se decide D.

## 3. Arquitectura destino (opción A)

| Hoy | En AWS |
|---|---|
| Supabase Postgres | **Aurora PostgreSQL Serverless v2** (o RDS PostgreSQL si sale más barato para el volumen del piloto), Multi-AZ, PostGIS y **pg_cron** (soportados; pg_cron se activa en `shared_preload_libraries`) |
| pg_net + Vault | Extensión **`aws_lambda`** (Aurora/RDS invocan Lambda desde SQL) + **Secrets Manager** |
| PostgREST de Supabase | **PostgREST** en **ECS Fargate** detrás de un balanceador, validando el JWT de Cognito con su JWKS. `supabase-js` apunta a esa URL para datos |
| Supabase Auth | **Cognito**: correo/teléfono y contraseña, TOTP, SMS por **AWS End User Messaging** (Cognito lo usa directo), y un trigger *Pre token generation* (versión 2, que personaliza el token de acceso y pide el plan Essentials o Plus de Cognito) que pone en el token los claims de §3.1. Las cuentas se migran **al iniciar sesión** con el trigger *Migrate user* (las contraseñas actuales no se pueden exportar a Cognito) |
| `auth.users`, `auth.uid()`, `auth.role()`, `auth.jwt()` | Capa de compatibilidad en Postgres (§3.1). Las 104 políticas y la mayoría de las RPC no cambian; las que leen `auth.users`, `auth.sessions` o `storage.objects` se adaptan |
| Supabase Storage | **S3** (bucket privado, cifrado, sin acceso público) con URLs firmadas que emite una RPC/Lambda después de la misma autorización de hoy |
| Supabase Realtime | **AppSync Events** (canales por conversación y por usuario) publicados desde Postgres vía `aws_lambda`, o sondeo donde baste |
| Edge Functions (Deno) | **Lambda** (Node.js 24); el código es casi todo `fetch` y se porta con cambios menores. Las tareas de pg_cron siguen en la base y llaman a Lambda |
| Vercel | **AWS Amplify** (la versión actual, CLI `aws amplifygen3`): soporta Next.js 16.2+ y `proxy.ts`. Amplify Hosting clásico, el único con recurso de CloudFormation, llega solo a Next.js 15. AWS4 comprobó la compilación de 16.4 con `proxy.ts` y la despliega a staging desde GitHub Actions ([release.md](release.md) §7.5) |
| Google Maps / Routes / HERE | **Amazon Location Service**: mapas (incluido estilo para camión), lugares y autocompletado, y **rutas en modo camión con casetas** (datos de HERE). Cobertura de casetas en México **por verificar** en el corredor MTY–GDL |
| Sentry | Se queda (o CloudWatch, opcional) |
| GitHub Actions | Se queda: despliega con **AWS CDK** (TypeScript, carpeta `infra/`) usando OIDC, sin llaves de larga duración |

### 3.1 Capa de compatibilidad (lo que el SQL de hoy espera de Supabase)

Contado en las migraciones de `main` (sin comentarios). Esto es lo que AWS5–AWS8 tienen que dar para que las migraciones y pgTAP corran sin Supabase:

| Dependencia | Usos | En AWS |
|---|---|---|
| `auth.uid()` | 242 | Función en el esquema `auth` que lee el id de usuario de la plataforma del claim del token (`request.jwt.claims` de PostgREST). El `sub` de Cognito es otro uuid, así que el id de hoy va en un claim propio (`app_user_id`) |
| `auth.role()` | 31 (guardas de `service_role`) | Función que devuelve el rol de base de la petición |
| `auth.jwt()` | 2, entre ellas `is_admin()`, que exige `aal = 'aal2'` (segundo factor, D46) | Función que devuelve los claims. El trigger de Cognito pone `aal2` solo si la sesión pasó TOTP: **por verificar** que el evento del trigger permita saberlo; si no, el segundo factor del admin se comprueba de otra forma y `is_admin()` cambia |
| `auth.users` | 56 referencias, 38 de ellas llaves foráneas (`profiles.id` y otras); varias RPC leen sus columnas (correo, teléfono, confirmación) | Tabla `auth.users` propia con los mismos uuid y las columnas que se leen, llenada por el trigger *Migrate user* y los de alta de Cognito |
| `auth.sessions`, `auth.refresh_tokens` | 1 y 1 | Se reescriben las RPC que las usan (cerrar sesiones va a Cognito: `AdminUserGlobalSignOut`) |
| `storage.objects` | 47 (políticas y RPC como `submit_document`, que exigen que el archivo exista) | Tabla `storage.objects` propia con los metadatos. La fila se crea **solo cuando el archivo ya está en S3**: con el evento `ObjectCreated` de S3 hacia una Lambda, o con una Lambda que confirma con `HeadObject` después de la subida; nunca al firmar la URL de subida, para que `submit_document` no acepte un documento cuyo archivo no llegó; las políticas de lectura se mantienen y la URL firmada se emite después de esa misma comprobación |
| Roles `anon`, `authenticated`, `service_role` | 424 `grant … to authenticated`, 34 a `service_role`, 6 a `anon` | Se crean los mismos roles; PostgREST se conecta con un rol autenticador que puede cambiar a ellos |
| `net.http_post` + `vault.decrypted_secrets` | 2 y 4 | `aws_lambda.invoke` + Secrets Manager (AWS9) |

**Claims y roles de PostgREST:** PostgREST usa el claim `role` del token para elegir el rol de Postgres de cada petición. Por eso `role` siempre es `authenticated` (o `anon` sin sesión) y nunca el rol de la plataforma (cliente, Gerente, operador, admin…). El rol de la plataforma sigue saliendo de las tablas, como hoy, y el id va en `app_user_id`. Si Cognito no deja usar `role` como claim, se configura `jwt-role-claim-key` de PostgREST para leer otro (**por verificar** en AWS7).

Región: **us-east-1**. La región México (Central, `mx-central-1`) tiene RDS, Cognito, ECS, Lambda y End User Messaging, pero **no** Amplify Hosting, Amazon Location ni AppSync (consultado el 2026-12-13 en la disponibilidad regional de AWS: `AWS::Amplify::App`, `AWS::Location::Map` y `AWS::AppSync::Api` no existen en `mx-central-1`), así que se descarta por ahora.

## 4. Fases

Cada fase es una ola con su plan, bloques y gate de Greptile, como las anteriores. Cada una se puede revertir sin tocar las demás.

| Fase | Qué | Riesgo | Depende de |
|---|---|---|---|
| **AWS-1 · Periféricos** | Mapas, lugares y rutas de camión con Amazon Location (reemplaza Google y HERE en web, app y `trip-route-path`); SMS de verificación por End User Messaging (con el *Send SMS Hook* que ya existe, mientras Auth siga en Supabase); web en Amplify Hosting con dominio propio; IaC con CDK y OIDC de GitHub | Bajo | Cuenta de AWS |
| **AWS-2 · Base y archivos** | Aurora PostgreSQL con las 98 migraciones y pgTAP corriendo contra ella en CI; S3 para documentos con URLs firmadas; `aws_lambda` + Secrets Manager en lugar de pg_net + Vault; réplica lógica desde Supabase para ensayar | Medio | AWS-1 (IaC) |
| **AWS-3 · Acceso y API** | Cognito con migración al iniciar sesión, TOTP, SMS y bloqueo por intentos; PostgREST en Fargate; capa de compatibilidad `auth.uid()`; la web y la app cambian sus 42 llamadas de acceso, sesión y MFA; pruebas de cada rol (cliente, Gerente, Coordinador, operador, Logística, admin) | Alto | AWS-2 |
| **AWS-4 · Funciones y tiempo real** | Las 12 funciones a Lambda; las 7 tareas de pg_cron llamando a Lambda; chat y avisos con AppSync Events | Medio | AWS-3 |
| **AWS-5 · Corte** | Ensayo completo en un entorno de staging en AWS; ventana de mantenimiento (copia final, cambio de URL, build nueva de la app); 30 días con Supabase y Vercel en solo lectura como respaldo; luego se dan de baja | Alto | AWS-4 |

**Reglas para todas las fases:** la autorización sigue en Postgres y no se relaja; pgTAP corre contra Aurora en CI; nada de llaves en el repo (Secrets Manager); toda la infraestructura en CDK; una cuenta de AWS para producción y otra para staging (AWS Organizations).

## 5. Qué hace Mateo

| Paso | Cuándo |
|---|---|
| ~~Crear las cuentas~~ Hecho el 2026-12-13: cuentas `transport-staging` (319698060311) y `transport-prod` (972602748525) en la Organization de Fulmis, con el rol `transport-github-deploy` (OIDC, solo el environment de GitHub de cada una) y alertas de presupuesto (US$100 y US$300 al mes) desde `infra/bootstrap/account-baseline.yaml` | — |
| Activar Amazon Location Service y End User Messaging; registrar un sender ID para México si se quiere un remitente con nombre | AWS-1 |
| Dominio propio (lo tiene pendiente JP) para la web en Amplify | AWS-1 |
| Aprobar la ventana de corte y avisar a los usuarios | AWS-5 |

## 6. Decisiones para Mateo

1. ~~Alcance~~: migración completa (Mateo, 2026-12-13).
2. ~~Región~~: us-east-1 (México Central no tiene Amplify, Location ni AppSync).
3. **Base:** Aurora Serverless v2 o RDS PostgreSQL (se decide con el costo estimado en AWS-2).
4. **Pipeline de solicitudes (Blaxel):** se queda donde está o se mueve después.

## 7. Riesgos

- **Contraseñas:** Cognito no importa los hashes de Supabase; con el trigger *Migrate user* cada usuario se migra al entrar. Quien no entre antes de apagar Supabase tendrá que restablecer su contraseña.
- **Operar PostgREST:** es un servicio más (parches, escalado, monitoreo) que hoy da Supabase.
- **Tiempo real:** AppSync Events no es igual a `postgres_changes`; el chat y los avisos se rediseñan.
- **Amplify y Next.js 16.4:** el adaptador de Amplify compila la web (16.4.1, con `proxy.ts` en su propio cómputo) solo con `node_modules` plano; con el almacén aislado de pnpm falla. AWS4 lo resolvió en el script de compilación y lo prueba en CI. Que corra bien en Amplify lo confirma la prueba de humo del primer despliegue a staging. Si Amplify dejara de servir, la alternativa es OpenNext en Lambda o la imagen `standalone` de Next.js en ECS Fargate.
- **Casetas de Amazon Location en México:** por confirmar en el corredor.
- **Costo:** Aurora Multi-AZ, Fargate y NAT pueden costar más que Supabase Pro para el volumen del piloto; se estima con la calculadora de AWS antes de AWS-2.

## 8. Bloques (workflow)

**Reglas de la ola, además de las de §4:**

- **Producción sigue en Supabase y Vercel hasta el corte.** Todo lo de AWS entra detrás de variables de entorno (`DATA_BACKEND`, `AUTH_BACKEND`, `MAPS_PROVIDER`…) con el valor actual por defecto: cada merge a `main` sigue desplegando lo de hoy y no cambia nada para los usuarios.
- **Despliegues a AWS solo desde GitHub Actions** con el rol OIDC de cada cuenta (`vars.AWS_DEPLOY_ROLE_ARN` del environment). Ningún agente usa credenciales de AWS locales ni las de la cuenta principal. `staging` se despliega en cada merge; `production` solo con ejecución manual hasta el corte.
- **Costo de staging bajo:** sin NAT Gateway (endpoints de VPC), Aurora Serverless v2 con el mínimo de capacidad (o RDS t4g pequeño), una tarea de Fargate, y apagar lo que no se use.
- **CDK en TypeScript** en `infra/` (paquete del workspace), con `cdk-nag` y pruebas de aserciones; cada bloque agrega su propio stack en su archivo.

| Bloque | Qué | Depende de |
|---|---|---|
| AWS1 🔒 | Base de la infraestructura: paquete `infra/`, VPC, convención de stacks, `deploy-aws.yml` (OIDC, `cdk bootstrap` y `cdk deploy` a staging en cada merge; producción manual), `cdk-nag` | AWS0 |
| AWS2 | Amazon Location: mapas (web y app), lugares y rutas de camión con casetas en `trip-route-path`; reemplaza Google y HERE con `MAPS_PROVIDER=aws` y deja el respaldo actual. Hecho: stack `TransportLocation` (llave web y llave de servidor), MapLibre en la web, Places v2 en el formulario y `CalculateRoutes` de camión en `trip-route-path`; la app conserva react-native-maps y toma el trazo del servidor; pasos de Mateo en [release.md §7.6](release.md#76-amazon-location-aws2) | AWS1 |
| AWS3 | SMS por End User Messaging: proveedor del *Send SMS Hook* de Supabase (sirve desde ya) y configuración lista para Cognito. Hecho: `SEND_SMS_PROVIDER=aws`, stack `TransportSms` (solo México, usuario de solo envío, alarmas de gasto); pasos de Mateo en [release.md §7.4](release.md#74-sms-con-aws-end-user-messaging-aws3) | AWS1 |
| AWS4 | Web en Amplify Hosting (staging), apuntando todavía a Supabase; verificar Next.js 16.4 y el middleware. **Hecho con la CLI de Amplify, no con CDK** (no hay recurso de CloudFormation para la versión que soporta Next.js 16): ver [release.md](release.md) §7.5 | AWS1 |
| AWS5 🔒 | Base de datos: Aurora/RDS PostgreSQL con PostGIS, pg_cron y `aws_lambda`; la capa de compatibilidad de §3.1 (`auth.users`, `auth.uid()`, `auth.role()`, `auth.jwt()`, `storage.objects`, roles `anon`/`authenticated`/`service_role`); las 98 migraciones y pgTAP corriendo sobre Postgres sin Supabase en CI | AWS1 |
| AWS6 🔒 | Archivos en S3 con URLs firmadas tras la misma autorización de hoy; la web y la app eligen con `STORAGE_BACKEND`. Hecho: stack `TransportStorage` (un bucket, carpetas por bucket de Supabase), Lambda `storage-signer` en Node.js 26 (el más nuevo que acepta cdk-nag) y las RPC `storage_object_access` y `storage_register_object_service`. Se mueven `chat`, `evidence` y `trip-documents`; `documents` e `invoices` esperan a AWS9 porque dos Edge Functions los usan directo; pasos de Mateo en [infra/functions/storage-signer/README.md](../infra/functions/storage-signer/README.md) | AWS5 |
| AWS7 🔒 | Cognito: grupo de usuarios, *Pre token generation*, *Migrate user* contra Supabase Auth, TOTP, SMS, bloqueo por intentos; capa de acceso en web y app con `AUTH_BACKEND`. Hecho: stack `TransportAuth`, capa en `packages/shared/src/auth/` (cliente de Cognito, sesión y errores con los códigos de Supabase), la app la usa con `EXPO_PUBLIC_AUTH_BACKEND=cognito` y la web en el inicio y cierre de sesión con `AUTH_BACKEND=cognito`; pasos de Mateo en [release.md §7.6](release.md#76-acceso-con-cognito-aws7). Verificado: `role` sí se puede agregar al token de acceso (no está entre los claims reservados), así que no hace falta `jwt-role-claim-key`; el evento del trigger no dice si la sesión pasó TOTP, así que `aal2` sale de un inicio de sesión de una cuenta con TOTP activo (Cognito lo pide en cada inicio de sesión) y nunca de un refresh, que no trae datos de la sesión; el admin y Logística vuelven a entrar con el código cada hora | AWS5 |
| AWS8 🔒 | PostgREST en Fargate detrás de un balanceador, con el JWT de Cognito; `supabase-js` apunta ahí con `DATA_BACKEND=aws`. Hecho: stack `TransportApi` (PostgREST v16.8 en Fargate, balanceador interno, CloudFront con VPC origin para el HTTPS porque no hay dominio propio), JWKS de Cognito copiado a un secreto por un recurso personalizado, `auth.check_request()` como `db-pre-request` (solo tokens de acceso), contraseña de `authenticator` desde Secrets Manager, prueba de humo con dos usuarios de Cognito en cada despliegue a staging; la web (servidor y `proxy.ts`) y la app usan `DATA_URL` con `DATA_BACKEND=aws`; detalles en [release.md §7.8](release.md#78-datos-con-postgrest-aws8) | AWS7 |
| AWS9 | Las 12 funciones a Lambda (los `handler.ts` se reutilizan), pg_cron con `aws_lambda`, Secrets Manager en lugar de Vault. Hecho: stack `TransportFunctions` con 8 Lambdas (Node.js 26, como AWS6) sobre los mismos `handler.ts` y una capa mínima (`infra/functions/edge/runtime.ts`); seis con function URL y las dos de cron sin URL, invocadas desde Aurora con `aws_lambda` (rol del cluster solo para `transport-cron-*`, endpoint de interfaz de Lambda); secretos en Secrets Manager. Las 3 de Stripe (D24-E2) y `send-sms` (Cognito manda sus SMS) no se movieron. Contra Aurora falta una credencial de servicio que PostgREST acepte; detalles en [infra/functions/edge/README.md](../infra/functions/edge/README.md) | AWS8 |
| AWS10 🔒 | Tiempo real con AppSync Events para chat, avisos y refresco. Hecho: stack `TransportRealtime` (API de AppSync Events con namespaces `chat`, `user` y `refresh`, autorizador Lambda que pregunta a Postgres con el token del usuario, publicadora con IAM), triggers diferidos en Postgres que mandan avisos sin datos con `aws_lambda` y la RPC `realtime_channel_allowed` (RLS decide cada suscripción); la web y la app los siguen con `DATA_BACKEND=aws` y `REALTIME_HOST` y vuelven a leer por PostgREST. Reutiliza el rol de `aws_lambda` del cluster y el endpoint de Lambda de AWS9, con permiso extra solo para `transport-<entorno>-db-*`; detalles en [release.md §7.10](release.md#710-tiempo-real-con-appsync-events-aws10) | AWS8 |
| AWS11 | Ensayo en staging de punta a punta (copia de datos desde Supabase, archivos a S3, E2E contra AWS) y el runbook del corte y del regreso. **El corte de producción no lo hace el workflow:** lo aprueba y lo agenda Mateo. Hecho: scripts de copia en solo lectura ([infra/datacopy/](../infra/datacopy/README.md)), stack `TransportDataCopy` (bucket de dumps de 3 días y tarea de ECS que restaura en una transacción), workflow manual `aws-rehearsal.yml` (con la seed: copia, web en Amplify con todos los backends en AWS y E2E de `e2e/aws`; con Supabase: copia real, a producción solo con confirmación escrita) y [runbook-corte-aws.md](runbook-corte-aws.md) con lo que falta antes de agendar el corte, la ventana, el regreso, la baja, el costo estimado y el seguimiento de AWS1–AWS10 | AWS2–AWS10 |
| AWS15 🔒 | Ruta `/functions/v1/*` a las Lambdas y AWS WAF. Hecho: comportamientos por función en el CloudFront de AWS8 (los clientes llaman `<DATA_URL>/functions/v1/<nombre>` con `DATA_BACKEND=aws`, sin variable nueva), secreto de origen que cada Lambda y el firmador revisan (las function URL directas responden 403; no OAC porque reemplaza el `Authorization` del usuario y exige el hash del cuerpo en POST), web ACL con límites por IP y sesión y reglas administradas, y concurrencia reservada por función que se aplica cuando se suba la cuota de Lambda (hoy 10); detalles en [release.md §7.12](release.md#712-ruta-de-funciones-y-aws-waf-aws15) | AWS8, AWS9 |
| AWS14 🔒 | Documentos, facturas y CFDI en S3. Hecho: `STORAGE_BACKEND=aws` mueve los cinco buckets; `shared-document-url` firma en S3 y las dos funciones de CFDI reciben el XML y el PDF con URL firmada directa a S3 (pasos `sign` y `submit`); cada subida lleva una etiqueta que `confirm` quita y una regla de ciclo de vida borra lo que nadie confirmó; prueba de punta a punta en cada despliegue a staging; detalles en [release.md §7.15](release.md#715-documentos-facturas-y-cfdi-en-s3-aws14) | AWS6, AWS9, AWS13 |
| AWS13 🔒 | Credencial de servicio para PostgREST en AWS. Hecho: stack `TransportServiceToken` (llave de KMS RSA 2048 de firma; su política niega `kms:Sign` a quien no tenga la etiqueta de firmante), tokens `service_role` de 10 minutos firmados por las 8 Lambdas y `storage-signer` con `DATA_BACKEND=aws`, la llave pública en el JWKS de PostgREST, `PGRST_JWT_AUD` y `auth.check_request()` para el resto de los claims; PostgREST real en CI con llaves desechables; rotación en [release.md §7.13](release.md#713-credencial-de-servicio-para-postgrest-aws13) | AWS8, AWS9 |
| AWS16 | Web de producción en Amplify. Hecho: el job `web` de `deploy-aws.yml` despliega también a producción con ejecución manual (app `transport`, todos los backends en AWS, sin variables de Supabase), la dirección de Amplify de cada cuenta en la llave de mapas y el CORS de S3 (`infra/src/web-origins.ts`), y contraseña de acceso en la web de staging (stack `TransportWeb`); detalles en [release.md §7.5](release.md#75-web-en-aws-amplify-aws4-y-aws16) | AWS4, AWS13, AWS15 |
| AWS17 | App con backend en AWS y actualización obligatoria. Hecho: `mobile-release.yml` con `backend` (`keep`, `aws`, `supabase`) lee de SSM los valores públicos de la cuenta del perfil y los guarda en EAS; la app arranca sin variables de Supabase; versión mínima por plataforma en `platform_settings`, que la app lee con `mobile_app_requirements` antes de entrar; detalles en [release.md §7.16](release.md#716-app-con-backend-en-aws-y-versión-mínima-aws17) | AWS12, AWS15 |
| AWS20 🔒 | Chat y archivos de la web sin Supabase en el navegador. Hecho: `/api/archivos` firma y confirma las subidas y `/api/funciones` llama a las Lambdas de CFDI y del trazo de ruta, las dos con el token de la cookie y una lista cerrada de operaciones; el navegador hace el `PUT` directo a S3 ([seguridad.md](seguridad.md#archivos-y-funciones-desde-el-navegador-aws20)) | AWS12, AWS14, AWS15 |
| AWS22 🔒 | Invitaciones con Cognito. Hecho: `redeem-invitation` crea en Cognito la cuenta del operador con `custom:app_user_id` y la liga a su empresa en una transacción (`infra/postgres/compat/10_cognito_invitations.sql`), restablece accesos y deshace lo que falló a medias; la web la llama sin Supabase; prueba en `e2e/aws/invitations.spec.ts` ([seguridad.md](seguridad.md#invitaciones-con-cognito-aws22)) | AWS12, AWS20, AWS21 |
| AWS23 | Ensayo final del corte. Hecho: 20 de 20 pruebas en staging, con contratación y asignación de un viaje, documento compartido y CFDI (`e2e/aws/functions.spec.ts`); la copia de datos reales revisa todas las direcciones de la web de staging. Falta lo de Mateo ([runbook §0](runbook-corte-aws.md#0-antes-de-agendar-lo-que-falta)) | AWS20, AWS21, AWS22 |

## 9. Línea base de las cuentas

`infra/bootstrap/account-baseline.yaml` es la plantilla de CloudFormation que ya está desplegada en `transport-staging` y `transport-prod` con un StackSet administrado por servicio desde la cuenta de administración de la Organization. Este repo la guarda como referencia; los cambios se aplican actualizando el StackSet, no desde GitHub Actions. Crea en cada cuenta:

- El proveedor OIDC de GitHub y el rol `transport-github-deploy`, que solo puede asumir un workflow de `mateopirela/transport` en el environment de GitHub de esa cuenta (`staging` o `production`). Sesiones de una hora como máximo.
- La alerta de presupuesto mensual `transport-monthly` (US$100 en staging y US$300 en producción): aviso por correo al pasar el 80 % del gasto real y cuando el pronóstico pasa el 100 %. El correo es un parámetro del StackSet y no está en el repo.

El rol tiene `AdministratorAccess` porque `cdk bootstrap` y los primeros despliegues crean roles de IAM y recursos de muchos servicios. Reducirlo es un **seguimiento**: cuando los stacks de AWS1–AWS10 estén estables, el rol queda con permiso solo para asumir los roles que crea `cdk bootstrap` (`cdk-*-deploy-role`, `cdk-*-file-publishing-role`, `cdk-*-image-publishing-role`, `cdk-*-lookup-role`), y los permisos de cada despliegue los da el rol de ejecución de CloudFormation.
