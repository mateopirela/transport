# Archivos en S3 (AWS6)

Con `STORAGE_BACKEND=aws` la web y la app guardan los archivos en S3 y no en Supabase Storage. Por defecto siguen en Supabase: nada cambia hasta que alguien pone esa variable. Plan: [docs/plan-aws.md](../../../docs/plan-aws.md) §3.1 y §8.

## Qué buckets se mueven

Con `aws` se mueven los cinco: `chat`, `evidence`, `trip-documents`, `documents` e `invoices` (`AWS_STORAGE_BUCKETS` en `packages/shared/src/file-storage.ts`). Las funciones que tocan `documents` e `invoices` sin pasar por el firmador (`shared-document-url` y las de CFDI) usan S3 cuando su propio secreto dice `"STORAGE_BACKEND": "aws"` (AWS14, [release.md §7.15](../../../docs/release.md#715-documentos-facturas-y-cfdi-en-s3-aws14)).

## Cómo funciona

1. El cliente llama a esta Lambda con su token de sesión, por `<DATA_URL>/functions/v1/storage-signer` (CloudFront y AWS WAF, AWS15; la function URL directa responde 403 porque le falta el secreto de origen que agrega CloudFront, ver [../edge/README.md](../edge/README.md)): `{ action: 'upload' | 'confirm' | 'download', bucket, path, … }`.
2. La Lambda llama a la RPC `storage_object_access` en el API de datos (PostgREST) **con el token del usuario**. PostgREST verifica el token y la RPC corre las políticas RLS de `storage.objects` como ese usuario: un `select` para leer y un `insert` que siempre se deshace para subir. Son las mismas políticas que aplica hoy Supabase Storage.
3. Solo si la respuesta es `allowed` la Lambda firma:
   - subida: `PUT` de 5 minutos. La firma cubre el tipo, el tamaño exacto, `If-None-Match: *` (nunca reemplaza un archivo), la etiqueta `transport-upload=pending` y el id de quien sube (metadato `owner`);
   - descarga: `GET` de 1 a 300 segundos.
4. Después del `PUT`, el cliente pide `confirm`. La Lambda revisa con `HeadObject` que el archivo esté en S3 y que lo haya subido el mismo usuario, quita la etiqueta y crea la fila de `storage.objects` con `storage_register_object_service` (rol de servicio), que aplica el límite de tamaño y los tipos del bucket. Hasta entonces nadie puede leer el archivo y `submit_document` lo rechaza. Si nadie confirma, la regla de ciclo de vida `unconfirmed-uploads` lo borra (AWS14).

Un solo bucket de S3 guarda los cinco buckets de Supabase como carpetas: `documents/…`, `evidence/…`, `chat/…`, `trip-documents/…` e `invoices/…`. La ruta dentro de cada carpeta es la misma que en Supabase.

| Archivo                                                    | Qué hace                                                                                                                |
| ---------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------- |
| `core.ts`                                                  | La lógica, sin clientes de AWS (probada con dobles en `core.test.ts`)                                                   |
| `aws.ts`                                                   | URLs firmadas, `HeadObject` y la lectura del secreto (`aws.test.ts` firma sin red y revisa los encabezados firmados)    |
| `handler.ts`                                               | Entrada de la Lambda                                                                                                    |
| `packages/shared/src/file-storage.ts`                      | El cliente de la web y la app: con `supabase` llama a Supabase Storage igual que antes; con `aws` habla con esta Lambda |
| `supabase/migrations/20261215000100_s3_storage_access.sql` | Las dos RPC (pgTAP en `88_s3_storage_access`)                                                                           |
| `infra/src/stacks/storage-stack.ts`                        | Stack `TransportStorage`                                                                                                |

## Pasos para Mateo

El stack se despliega solo a staging en cada merge. En staging el secreto ya empieza en `{ "dataBackend": "aws" }` (AWS14). En producción la Lambda responde 503 (`not_configured`) hasta que se llena.

1. **No usar el Supabase de producción.** La fila de `storage.objects` que crea `confirm` le dice a la base que el archivo existe, pero el archivo está en S3. Si esa base es la de producción, la web de Vercel (que lee de Supabase Storage) no lo encontraría. Además, el secreto lleva la llave de servicio de esa base. Llenarlo solo con un proyecto de pruebas, o con Aurora y PostgREST cuando exista AWS8.
2. En la cuenta `transport-staging`, Secrets Manager → el secreto `DataApiSecret…` del stack `TransportStorage` (el ARN está en el parámetro SSM `/transport/storage/data-api-secret-arn`) → reemplazar el valor por:

   ```json
   {
     "dataApiUrl": "https://<proyecto>.supabase.co/rest/v1",
     "anonKey": "<anon>",
     "serviceRoleKey": "<service role>"
   }
   ```

   La Lambda lo vuelve a leer cada 5 minutos.

   Con Aurora y PostgREST en AWS (AWS13), el secreto es solo `{ "dataBackend": "aws" }`: la Lambda lee la URL de PostgREST del parámetro `/transport/api/url` y firma en KMS un token de servicio para `confirm`, sin llave guardada ([release.md §7.13](../../../docs/release.md#713-credencial-de-servicio-para-postgrest-aws13)).

3. Web: `NEXT_PUBLIC_STORAGE_BACKEND=aws` y `NEXT_PUBLIC_STORAGE_SIGNER_URL=<DATA_URL>/functions/v1/storage-signer` (`DATA_URL` es el parámetro `/transport/api/url`; desde AWS15 la function URL de `/transport/storage/signer-url` solo es el origen de CloudFront y responde 403 si se llama directo). App: `EXPO_PUBLIC_STORAGE_BACKEND` y `EXPO_PUBLIC_STORAGE_SIGNER_URL`. Sin las dos, o con una URL que no sea https, se queda en Supabase.
4. Para subir desde el navegador, el origen de la web tiene que estar en `webOrigins` de `storage-stack.ts` (CORS de la function URL y del bucket). Están `localhost` (staging), Vercel (producción) y la web de Amplify de cada cuenta ([web-origins.ts](../../src/web-origins.ts), AWS16).

## Por verificar en staging

- ~~Una subida de punta a punta (firma, `PUT`, `confirm`, lectura).~~ La corre `smoke.sh` en cada Deploy AWS a staging (AWS14).
- Que la cuenta nueva tenga la concurrencia de Lambda suficiente. No se reservó concurrencia porque una cuenta nueva puede tener un límite de 10 y el despliegue fallaría.
- Las URL firmadas dependen de las credenciales temporales del rol de la Lambda. Si esas credenciales vencen antes que la URL, la URL deja de servir antes de tiempo.
