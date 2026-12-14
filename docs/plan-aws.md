# Plan de migración a AWS

Mateo pidió el 2026-12-13 "un plan para migrar todo a AWS". Este documento es la propuesta; nada se construye hasta que Mateo apruebe el alcance y las decisiones de §6. Las verificaciones de servicios de AWS salen de su documentación oficial consultada ese día; lo que no se pudo confirmar está marcado como **por verificar**.

## 1. Qué hay hoy (inventario de `main` en `a3ec61d`)

| Pieza | Hoy | Tamaño |
|---|---|---|
| Base de datos | Supabase Postgres 17 (`transport-prod`, us-east-1) con PostGIS, pg_cron, pg_net, pgcrypto y Vault | 98 migraciones, 72 tablas, ~538 funciones, 134 políticas RLS, 242 usos de `auth.uid()` |
| API de datos | PostgREST de Supabase: la web y la app llaman directo a tablas y RPC con `supabase-js`; la autorización vive en Postgres (RLS) | ~310 `.from()` y ~193 `.rpc()` |
| Autenticación | Supabase Auth: correo y contraseña, código de 6 dígitos, recuperación, TOTP del admin y de Logística (D46), hooks de Auth (bloqueo por intentos, SMS) | 17 llamadas de acceso, 7 de MFA |
| Archivos | Supabase Storage (bucket privado `documents` y otros), con políticas en `storage.objects` | 2 puntos de uso en el cliente |
| Tiempo real | Supabase Realtime (`postgres_changes`) | 5 archivos: chat, aviso de notificaciones, refresco de pantallas, cargas en la app |
| Funciones | 12 Edge Functions en Deno (notificaciones, recomendaciones, invitación, documentos compartidos, CFDI, Stripe inactivo, SMS, listas del SAT, ruta de camión) | 7 tareas de pg_cron, 2 llamadas con pg_net + Vault |
| Web | Next.js 16.4 en Vercel (`transport-five-delta.vercel.app`) | — |
| App | Expo / EAS (TestFlight, Play interna) | No cambia de proveedor |
| Mapas | Google Maps (web), Google Routes y HERE (servidor), sin llaves en producción | — |
| Pipeline de solicitudes | Agentes en Blaxel | Fuera de este plan |
| Despliegue | GitHub Actions → Supabase CLI + Vercel CLI | — |

**Lo más valioso que hay que conservar:** la autorización en Postgres (RLS + RPC) y sus ~3,700 pruebas pgTAP. Una migración que obligue a reescribir eso en otra capa es la más cara y la más riesgosa.

## 2. Opciones

| Opción | Qué es | A favor | En contra |
|---|---|---|---|
| **A. Recomendada: Postgres en AWS + PostgREST + Cognito** | Aurora PostgreSQL (o RDS PostgreSQL) con las mismas migraciones; PostgREST en contenedor (ECS Fargate) para que `supabase-js` siga hablando con tablas y RPC; Cognito para el acceso; S3, Lambda y Amplify Hosting para lo demás | Conserva RLS, RPC y pgTAP casi intactos; los ~500 llamados de datos del cliente no se reescriben | Hay que operar PostgREST y una capa de compatibilidad de `auth.uid()`; el acceso (17 + 7 llamadas) sí se reescribe |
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
| Supabase Auth | **Cognito**: correo/teléfono y contraseña, TOTP, SMS por **AWS End User Messaging** (Cognito lo usa directo), y un trigger *Pre token generation* que pone en el token el `role` y el id de usuario de la plataforma. Las cuentas se migran **al iniciar sesión** con el trigger *Migrate user* (las contraseñas actuales no se pueden exportar a Cognito) |
| `auth.users`, `auth.uid()` | Tabla propia `app_auth.users` (mismos uuid de hoy) y `auth.uid()` reimplementada leyendo el claim del token. Las 134 políticas y las RPC no cambian |
| Supabase Storage | **S3** (bucket privado, cifrado, sin acceso público) con URLs firmadas que emite una RPC/Lambda después de la misma autorización de hoy |
| Supabase Realtime | **AppSync Events** (canales por conversación y por usuario) publicados desde Postgres vía `aws_lambda`, o sondeo donde baste |
| Edge Functions (Deno) | **Lambda** (Node.js 24); el código es casi todo `fetch` y se porta con cambios menores. Las tareas de pg_cron siguen en la base y llaman a Lambda |
| Vercel | **Amplify Hosting** (la documentación actual menciona soporte de Next.js 16.2+ con OpenNext; **por verificar** con 16.4 y el uso de middleware de la web) |
| Google Maps / Routes / HERE | **Amazon Location Service**: mapas (incluido estilo para camión), lugares y autocompletado, y **rutas en modo camión con casetas** (datos de HERE). Cobertura de casetas en México **por verificar** en el corredor MTY–GDL |
| Sentry | Se queda (o CloudWatch, opcional) |
| GitHub Actions | Se queda: despliega con **AWS CDK** (TypeScript, carpeta `infra/`) usando OIDC, sin llaves de larga duración |

Región: **us-east-1** por defecto (donde está hoy). Existe la región **México (Central)**; antes de elegirla hay que confirmar que tenga Aurora PostgreSQL con las extensiones, Cognito, Amplify Hosting, Location Service y End User Messaging (**por verificar**).

## 4. Fases

Cada fase es una ola con su plan, bloques y gate de Greptile, como las anteriores. Cada una se puede revertir sin tocar las demás.

| Fase | Qué | Riesgo | Depende de |
|---|---|---|---|
| **AWS-1 · Periféricos** | Mapas, lugares y rutas de camión con Amazon Location (reemplaza Google y HERE en web, app y `trip-route-path`); SMS de verificación por End User Messaging (con el *Send SMS Hook* que ya existe, mientras Auth siga en Supabase); web en Amplify Hosting con dominio propio; IaC con CDK y OIDC de GitHub | Bajo | Cuenta de AWS |
| **AWS-2 · Base y archivos** | Aurora PostgreSQL con las 98 migraciones y pgTAP corriendo contra ella en CI; S3 para documentos con URLs firmadas; `aws_lambda` + Secrets Manager en lugar de pg_net + Vault; réplica lógica desde Supabase para ensayar | Medio | AWS-1 (IaC) |
| **AWS-3 · Acceso y API** | Cognito con migración al iniciar sesión, TOTP, SMS y bloqueo por intentos; PostgREST en Fargate; capa de compatibilidad `auth.uid()`; la web y la app cambian sus 24 llamadas de acceso; pruebas de cada rol (cliente, Gerente, Coordinador, operador, Logística, admin) | Alto | AWS-2 |
| **AWS-4 · Funciones y tiempo real** | Las 12 funciones a Lambda; las 7 tareas de pg_cron llamando a Lambda; chat y avisos con AppSync Events | Medio | AWS-3 |
| **AWS-5 · Corte** | Ensayo completo en un entorno de staging en AWS; ventana de mantenimiento (copia final, cambio de URL, build nueva de la app); 30 días con Supabase y Vercel en solo lectura como respaldo; luego se dan de baja | Alto | AWS-4 |

**Reglas para todas las fases:** la autorización sigue en Postgres y no se relaja; pgTAP corre contra Aurora en CI; nada de llaves en el repo (Secrets Manager); toda la infraestructura en CDK; una cuenta de AWS para producción y otra para staging (AWS Organizations).

## 5. Qué hace Mateo

| Paso | Cuándo |
|---|---|
| Crear la cuenta de AWS (u Organization con cuentas de staging y producción), con facturación y alertas de presupuesto | Antes de AWS-1 |
| Activar Amazon Location Service y End User Messaging; registrar un sender ID para México si se quiere un remitente con nombre | AWS-1 |
| Dominio propio (lo tiene pendiente JP) para la web en Amplify | AWS-1 |
| Aprobar la ventana de corte y avisar a los usuarios | AWS-5 |

## 6. Decisiones para Mateo

1. **Alcance:** ¿migración completa (opción A, fases 1–5) o solo periféricos (opción D, fase 1)?
2. **Región:** us-east-1 o México (Central), si tiene todos los servicios.
3. **Base:** Aurora Serverless v2 o RDS PostgreSQL (se decide con el costo estimado en AWS-2).
4. **Pipeline de solicitudes (Blaxel):** se queda donde está o se mueve después.

## 7. Riesgos

- **Contraseñas:** Cognito no importa los hashes de Supabase; con el trigger *Migrate user* cada usuario se migra al entrar. Quien no entre antes de apagar Supabase tendrá que restablecer su contraseña.
- **Operar PostgREST:** es un servicio más (parches, escalado, monitoreo) que hoy da Supabase.
- **Tiempo real:** AppSync Events no es igual a `postgres_changes`; el chat y los avisos se rediseñan.
- **Amplify y Next.js 16.4:** soporte por confirmar en un despliegue de prueba (fase 1).
- **Casetas de Amazon Location en México:** por confirmar en el corredor.
- **Costo:** Aurora Multi-AZ, Fargate y NAT pueden costar más que Supabase Pro para el volumen del piloto; se estima con la calculadora de AWS antes de AWS-2.
