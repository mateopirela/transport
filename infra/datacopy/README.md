# Copia de datos de Supabase a AWS (AWS11)

Scripts para copiar los datos de la plataforma de Supabase a Aurora y los archivos de Supabase Storage a S3. Los usa el workflow [aws-rehearsal.yml](../../.github/workflows/aws-rehearsal.yml), tanto en el ensayo con la seed como en la copia real del corte. Los pasos del corte están en [docs/runbook-corte-aws.md](../../docs/runbook-corte-aws.md).

## Archivos

| Archivo                                                    | Qué hace                                                                                                                                                                                                                     |
| ---------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `dump-source.sh`                                           | Lee la base de origen en solo lectura y deja en una carpeta `data.sql` (datos de `public`), `auth_users.tsv`, `storage_objects.tsv`, `counts.tsv`, `manifest.json` y `SHA256SUMS`                                            |
| `pg-env.mjs`                                               | Convierte la URL de conexión en variables `PG*` para un archivo 0600; la contraseña nunca va en una línea de comandos                                                                                                        |
| `copy-storage.sh`                                          | `download`: baja los cinco buckets por el endpoint S3 de Supabase (solo `list` y `get`). `upload`: los sube al bucket de `TransportStorage` y revisa que cada fila de `storage.objects` tenga su archivo con el mismo tamaño |
| `run-restore-task.sh`                                      | Sube el dump al bucket de `TransportDataCopy` y corre la tarea de restauración dentro de la VPC                                                                                                                              |
| `restore-task.sh`, `restore.sql`, `restore.Dockerfile`     | La tarea de ECS que carga el dump en Aurora                                                                                                                                                                                  |
| `rehearsal-accounts.sh`                                    | Usuarios de Cognito para las cuentas demo del ensayo (solo staging)                                                                                                                                                          |
| `auth-users.columns`, `storage-objects.columns`, `buckets` | Columnas y buckets que se copian; los comparten el dump y la restauración                                                                                                                                                    |
| `test.sh`                                                  | Prueba con Docker: dump, restauración y rechazos (job `datacopy` de CI)                                                                                                                                                      |

## Qué se copia y qué no

- Todas las tablas de `public`, menos `rate_limit_counters` (contadores de minutos, se regeneran).
- `auth.users` con las columnas de la capa de compatibilidad. No se copian `encrypted_password`, los tokens de confirmación y recuperación, `auth.sessions`, `auth.refresh_tokens`, `auth.identities` ni `auth.mfa_factors`. Las contraseñas no se pueden pasar a Cognito: cada cuenta se mueve al iniciar sesión (trigger _Migrate user_, AWS7). Los factores TOTP se vuelven a dar de alta en Cognito.
- Las filas de `storage.objects` de `documents`, `evidence`, `chat`, `trip-documents` e `invoices`, y sus archivos en `s3://<bucket de archivos>/<bucket>/<ruta>`.
- No se tocan `storage.buckets`, `cron`, `app_realtime`, `vault` ni `supabase_migrations`: son de las migraciones y de cada entorno.

## Cómo carga la tarea

En una sola transacción: desactiva los triggers de usuario de las tablas que copia (para que no se creen perfiles, filas de auditoría ni avisos de tiempo real), quita las llaves foráneas entre ellas, vacía esas tablas, carga, vuelve a poner las llaves (lo que revisa cada fila) y los triggers, y compara el conteo de cada tabla con `counts.tsv`. Si algo falla, la base queda como estaba. Solo usa permisos del dueño de las tablas (el usuario maestro de Aurora), sin superusuario ni `session_replication_role`.

En staging, la misma transacción vuelve a poner las dos cuentas de la prueba de humo de PostgREST (`infra/postgres/smoke/fixtures.sql`): sin eso, un Deploy AWS que corre mientras se carga una copia prueba un API sin ellas y falla (pasó el 2026-12-14).

Fuera de producción, la misma transacción borra `push_tokens`: son los teléfonos de usuarios reales, y `dispatch-notifications` manda un push a cada token que encuentra (Expo no pide llave). En producción se conservan. Los correos no tienen esta protección: mientras staging tenga datos reales, su secreto de `dispatch-notifications` no debe llevar `EMAIL_PROVIDER_API_KEY`.

Dos cosas quedan fuera de esa transacción a propósito:

- Los valores de las secuencias (`setval` de `data.sql`) se aplican después del `commit`, porque PostgreSQL no deshace un `setval`: una carga que falla deja las secuencias como estaban.
- Las tareas de pg_cron se pausan al empezar. En staging vuelven a quedar activas al terminar; en producción se quedan pausadas hasta que se revisa la copia y se corre el workflow con `step = resume-cron`. Cuáles pausó la copia queda en la tabla `datacopy.paused_cron_jobs` (un esquema sin permisos para la API que crea la propia tarea), y reanudar solo enciende esas: una tarea que alguien apagó a mano sigue apagada.

Las llaves foráneas se quitan porque `loads`, `offers` y `negotiations` se apuntan entre sí: ningún orden de un dump de solo datos las cumple fila por fila. Es lo mismo que hace `pg_restore` en una restauración completa.

La tarea se niega si:

- el dump es para otro entorno (`targetStage` del manifiesto);
- el entorno es producción y el workflow no pasó la confirmación escrita (`ALLOW_PRODUCTION=1`);
- un archivo no coincide con `SHA256SUMS`;
- la última migración del dump no es la del destino.

## Solo lectura sobre producción

`dump-source.sh` se conecta a un origen remoto con `sslmode=verify-full` contra la CA de `SUPABASE_SOURCE_DB_CA_CERT` y rechaza una URL que pida menos. Corre cada sesión con `default_transaction_read_only=on` y se detiene si la sesión no lo confirma. `pg_dump` usa una foto de solo lectura (`--serializable-deferrable`). Ningún paso escribe en el origen. Para los archivos, `aws s3 sync` del origen a una carpeta local solo lista y descarga.

Las credenciales que hacen falta (las crea Mateo, runbook §2):

| Dónde                    | Nombre                                                                     | Qué es                                                                                                                                                                                                                                                                      |
| ------------------------ | -------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Secreto del environment  | `SUPABASE_SOURCE_DB_URL`                                                   | URL del _session pooler_ de Supabase (puerto 5432 de `aws-0-us-east-1.pooler.supabase.com`; la conexión directa `db.<proyecto>.supabase.co` es solo IPv6 y los runners de GitHub no la alcanzan) con el rol de solo lectura del runbook                                     |
| Secreto del environment  | `SUPABASE_SOURCE_S3_ACCESS_KEY_ID`, `SUPABASE_SOURCE_S3_SECRET_ACCESS_KEY` | Llave de acceso S3 de Storage (Storage → S3 Connection). Supabase no ofrece llaves S3 de solo lectura: se crea una solo para la copia y se revoca al terminar                                                                                                               |
| Variable del environment | `SUPABASE_SOURCE_DB_CA_CERT`                                               | El certificado de la CA de la base (Database settings → SSL Configuration → Download certificate), en PEM. La conexión usa `verify-full`: la contraseña solo va al servidor que esa CA firmó. Por verificar que el _session pooler_ presente un certificado de esa misma CA |
| Variable del environment | `SUPABASE_SOURCE_S3_ENDPOINT`                                              | `https://<proyecto>.supabase.co/storage/v1/s3`                                                                                                                                                                                                                              |
| Variable del environment | `SUPABASE_SOURCE_S3_REGION`                                                | Región que muestra esa misma pantalla (por defecto `us-east-1`)                                                                                                                                                                                                             |

## Probar en local

```sh
sh infra/datacopy/test.sh
```

Solo necesita Docker y Node. Levanta una base a la vez (origen y luego destino) en una red propia, sin puertos publicados.
