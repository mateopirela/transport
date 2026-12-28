# Postgres sin Supabase (AWS5)

Las 98 migraciones de `supabase/migrations` y la suite pgTAP corren en PostgreSQL 17 sin Supabase: en CI (job `db-aws`) sobre un contenedor, y en AWS sobre Aurora PostgreSQL Serverless v2. Plan: [docs/plan-aws.md](../../docs/plan-aws.md) §3.1 y §8.

## Archivos

| Archivo                                  | Qué hace                                                                                                                                      |
| ---------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------- |
| `compat/*.sql`                           | La capa de compatibilidad: lo que las migraciones esperan de Supabase. Corre una vez, antes de las migraciones                                |
| `rewrites/*.sed`                         | Cambios puntuales a una migración que usa algo que solo existe en Supabase. Hoy hay uno: quitar `create extension pg_net`                     |
| `migrate.sh`                             | Aplica la capa y las migraciones pendientes, cada archivo en su transacción, y los registra en `supabase_migrations`                          |
| `Dockerfile`                             | PostgreSQL 17 con PostGIS, pg_cron y pgTAP, para CI y para probar en local                                                                    |
| `tests/postgrest.test.sql`               | pgTAP de `auth.check_request()` (AWS8)                                                                                                        |
| `tests/cognito-accounts.test.sql`        | pgTAP de `public.cognito_sync_account()` (AWS12)                                                                                              |
| `tests/cognito-invitations*.test.sql`    | pgTAP de las RPC de invitaciones con Cognito, con dos sesiones a la vez (AWS22)                                                               |
| `smoke/fixtures.sql`                     | Las dos cuentas de la prueba de humo de PostgREST; solo en staging (`SMOKE_FIXTURES=1`, `migrate-task.sh` lo rechaza en otro entorno)         |
| `tests/compat.test.sql`                  | pgTAP de la capa misma: `auth.uid()` con tokens de Supabase y de Cognito, roles sin login, `vault` vacío, `net.http_post` cerrado a la API    |
| `test.sh`                                | Levanta ese contenedor, aplica todo y corre `tests/` y la suite pgTAP de Supabase tres veces (base vacía, seed + `seed-tests`, base con seed) |
| `migrator.Dockerfile`, `migrate-task.sh` | La imagen de la tarea de ECS que aplica las migraciones a Aurora. Después le pone a `authenticator` la contraseña de su secreto (AWS8)        |
| `run-migration-task.sh`                  | Lo corre `deploy-aws.yml` después de `cdk deploy`: lanza la tarea, espera, imprime el log y falla si la tarea falla                           |

```sh
sh infra/postgres/test.sh            # todo (unos 3 minutos con la imagen ya construida)
sh infra/postgres/test.sh --no-seed  # solo la suite sobre la base vacía
```

Solo necesita Docker. El contenedor no publica puertos y se borra al terminar (`KEEP_CONTAINER=1` lo deja vivo para revisarlo).

## La capa de compatibilidad

| Archivo                      | Supabase                                                                                                                           | Aquí                                                                                                                                                                                                                                                                                                                |
| ---------------------------- | ---------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `00_roles.sql`               | Roles `anon`, `authenticated`, `service_role`, `authenticator`, `supabase_auth_admin`                                              | Los mismos, sin login. `service_role` con `BYPASSRLS` si el servidor lo permite (en Aurora, por verificar). `authenticator` recibe contraseña en AWS8                                                                                                                                                               |
| `01_extensions.sql`          | Esquema `extensions` y `search_path = "$user", public, extensions`                                                                 | Igual. En Aurora instala `aws_lambda`                                                                                                                                                                                                                                                                               |
| `02_auth.sql`                | `auth.users`, `identities`, `sessions`, `refresh_tokens`, `mfa_factors`; `auth.uid()`, `auth.role()`, `auth.jwt()`, `auth.email()` | Las mismas columnas que GoTrue v2. Las funciones leen `request.jwt.claims` como PostgREST. `auth.uid()` usa `app_user_id` si viene; en un token de Cognito (tiene `token_use`) nunca usa `sub`                                                                                                                      |
| `03_storage.sql`             | `storage.buckets` y `storage.objects` con RLS y sus triggers                                                                       | Las mismas columnas, permisos y triggers (incluido el que impide `delete` directo). En AWS6 la fila se crea cuando el archivo ya está en S3                                                                                                                                                                         |
| `04_vault.sql`               | `vault.secrets` y `vault.decrypted_secrets`                                                                                        | Siempre vacías: la tabla rechaza toda fila. Los secretos van en Secrets Manager; las tareas de cron invocan Lambda sin pasar por aquí (AWS9)                                                                                                                                                                        |
| `05_net.sql`                 | `net.http_post` de pg_net                                                                                                          | Misma firma. En Aurora, con `aws_lambda` y una fila en `net.lambda_target`, invoca esa Lambda en modo `Event`; si no, no hace nada. No guarda la petición (los encabezados llevan secretos)                                                                                                                         |
| `06_default_privileges.sql`  | Lo que crea `postgres` en `public` se concede a los roles de la API                                                                | Igual. La migración `20261019000000_security_hardening` luego lo quita para tablas y secuencias                                                                                                                                                                                                                     |
| `07_postgrest.sql`           | (Nada: el PostgREST de Supabase acepta sus propios tokens)                                                                         | `auth.check_request()`, el `db-pre-request` de PostgREST en AWS (AWS8): solo pasan tokens de acceso de Cognito con `role = authenticated` y `app_user_id`; sin token, `anon`                                                                                                                                        |
| `08_service_credential.sql`  | (Nada: en Supabase la llave de servicio es del propio proyecto)                                                                    | Reemplaza `auth.check_request()` (AWS13): además deja pasar como `service_role` solo los tokens de servicio de las Lambdas, con `iss`, `aud`, `token_use` y `role` exactos, sin usuario y de 15 minutos como máximo                                                                                                 |
| `09_cognito_accounts.sql`    | (Nada: Supabase Auth escribe `auth.users` solo)                                                                                    | `public.cognito_sync_account()` (AWS12): la web y la app la llaman con el token de acceso al entrar y al confirmar el teléfono. Crea la fila de `auth.users` (y el perfil, por `handle_new_user`) con el id, el correo y el teléfono verificados del token, o lleva a `auth.users` un teléfono que Cognito verificó |
| `10_cognito_invitations.sql` | (Nada: Supabase Auth crea la cuenta del operador)                                                                                  | Las cinco RPC de `redeem-invitation` con las cuentas en Cognito (AWS22), solo para `service_role`: escribir la cuenta y usar el enlace en una transacción, cancelar un intento, saber si un teléfono ya tiene cuenta, buscar el correo de un operador y devolver un enlace de restablecer acceso                    |
| `11_phone_login.sql`         | (El trigger `rename_phone_login` de las migraciones)                                                                               | `public.cognito_sync_account` también trae el correo sintético nuevo de un operador que cambió de teléfono (X7)                                                                                                                                                                                                     |
| `12_client_invitation.sql`   | (Nada: Supabase Auth guarda los metadatos del registro)                                                                            | `public.cognito_sync_account` también conserva `client_invitation`, con lo que un empleado de un cliente se registra sin teléfono (N8)                                                                                                                                                                              |

Los archivos de `compat/` no se editan después de aplicarse: `migrate.sh` guarda su checksum y se detiene si uno cambió. Un cambio va en un archivo nuevo (`07_…`), porque volver a correr uno viejo podría deshacer lo que cambió una migración (`06` concede lo que la migración de B24 revoca).

Las migraciones deben correr con el rol `postgres` (la de B24 dice `for role postgres`), y pg_cron corre sus tareas en la base `postgres`. Por eso Aurora usa `postgres` como usuario maestro y como base.

### Lo que no se pudo dejar igual

- `create extension pg_net`: no existe fuera de Supabase. `rewrites/20261017090000_notification_dispatch.sql.sed` quita esa línea y `05_net.sql` da la función. `migrate.sh` falla si el sed deja de cambiar su migración.
- Publicación `supabase_realtime`: la crean las migraciones y existe, pero en AWS nadie la lee. AWS10 pone en sus seis tablas triggers que mandan avisos a AppSync Events con `aws_lambda` (migración `20261217000000_realtime_signals`). En el contenedor de CI PostgreSQL avisa que `wal_level` no basta para publicar cambios; es esperado.
- Ninguna prueba pgTAP depende de Supabase de forma legítima: las 92 de `tests/database` y las 4 de `seed-tests` pasan sin cambios. En CI el usuario `postgres` es superusuario, igual que en el Supabase local; en Aurora no lo es (es `rds_superuser`), y eso solo se prueba al desplegar a staging.

## Aurora (`infra/src/stacks/database-stack.ts`)

Stack `TransportDatabase`:

- Aurora PostgreSQL 17.9 Serverless v2 en las subredes aisladas de AWS1, cifrado, con `rds.force_ssl = 1`, autenticación IAM disponible y protección contra borrado. La contraseña del usuario maestro la genera y la rota RDS en Secrets Manager (`manageMasterUserPassword`); no está en el template ni en el repo.
- Grupo de parámetros con `pg_cron` y `pg_stat_statements` precargados. El log de PostgreSQL va a CloudWatch con conexiones y errores, nunca sentencias.
- El security group de la base solo acepta 5432 desde el de la tarea de migraciones. AWS8 y AWS9 agregan sus propias reglas.
- La tarea de migraciones: ECS Fargate (0.25 vCPU, 512 MB) en las subredes aisladas, con la imagen de `migrator.Dockerfile`. La contraseña entra desde Secrets Manager; la conexión exige TLS verificado contra las CA de RDS. Solo corre cuando el workflow la lanza.
- Parámetros SSM `/transport/database/*` (endpoint, puerto, ARN del secreto, security group, ARN del cluster) para los bloques que siguen.

|                    | Staging                                            | Producción                        |
| ------------------ | -------------------------------------------------- | --------------------------------- |
| Capacidad          | 0 a 2 ACU; se pausa tras 10 minutos sin conexiones | 0.5 a 8 ACU                       |
| Instancias         | Escritora                                          | Escritora y lectora en la otra AZ |
| Respaldos          | 7 días                                             | 30 días                           |
| Al borrar el stack | Snapshot final                                     | Se conserva                       |

### Costo y comparación con RDS

Precios de us-east-1 de la guía de Aurora consultada el 2026-12-13: US$0.12 por ACU-hora, US$0.10 por GB al mes y US$0.20 por millón de operaciones de E/S.

| Opción                                                        | Cómputo al mes                                                  | Nota                                                                                                                                                                             |
| ------------------------------------------------------------- | --------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Aurora Serverless v2, staging (mínimo 0)                      | US$0 en pausa; US$43.80 si nunca se pausa (0.5 ACU todo el mes) | pg_cron corre una tarea cada minuto. Si Aurora cuenta esas conexiones, la escritora no se pausa nunca (**por verificar** en staging con la métrica `ServerlessDatabaseCapacity`) |
| Aurora Serverless v2, producción (mínimo 0.5, dos instancias) | desde US$87.60                                                  | Crece con la carga                                                                                                                                                               |
| RDS PostgreSQL db.t4g.micro, una AZ                           | unos US$12 más disco                                            | Precio aproximado, **por verificar** en la calculadora de AWS. Sin pausa y sin escalar; producción necesitaría Multi-AZ (el doble)                                               |

Staging, en el peor caso: unos US$44 de Aurora más los US$37 de los endpoints de AWS1, por debajo de la alerta de US$100 al mes. Si la escritora no se pausa y el gasto molesta, RDS db.t4g.micro baja el cómputo a una cuarta parte; el cambio es de este stack y no toca las migraciones.

### Por verificar en staging

- Que el usuario maestro pueda dar `BYPASSRLS` a `service_role`. Si no, `00_roles.sql` avisa y el rol se queda con RLS (más restrictivo).
- Si las tareas de pg_cron impiden la pausa de la escritora.
- `aws_lambda`: AWS9 asocia al cluster el rol `LambdaInvokeRole` (solo `transport-cron-*`) y crea el endpoint de interfaz de Lambda en `TransportFunctions`. Que la invocación llegue se ve en `cron.job_run_details` y en los logs de las Lambdas (por verificar en staging).
- AWS10 suma al mismo rol y a la política del endpoint las funciones `transport-<entorno>-db-*` (la publicadora de tiempo real). Por verificar en staging: cuánto espera `aws_lambda.invoke` si Lambda no responde (el aviso se pierde pero el commit espera).

## Despliegue

En cada push a `main`, `deploy-aws.yml` hace `cdk deploy` y después `run-migration-task.sh`. La primera vez Aurora tarda unos 15 minutos en crearse y la tarea aplica las 98 migraciones; después solo aplica las nuevas. Si una migración falla, el job falla con el log de psql y la base queda en la última migración que entró.

Datos: este bloque no copia nada desde Supabase. Eso es AWS11.
