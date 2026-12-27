# Demo local: datos semilla MTY ↔ GDL

`supabase db reset` (y el primer `supabase start`) aplica las migraciones y carga [supabase/seed.sql](../supabase/seed.sql): un entorno navegable del piloto Monterrey ↔ Guadalajara. Las fechas se calculan a partir de la hora del reset, así que la demo siempre se ve "de hoy".

> **Solo para entorno local.** Todos los usuarios demo comparten una contraseña publicada aquí. Nunca cargues este seed en staging ni en producción.

## Usuarios

Contraseña de todos: **`Demo1234`**

| Correo                       | Perfil                    | Empresa                                    | Para probar                                                        |
| ---------------------------- | ------------------------- | ------------------------------------------ | ------------------------------------------------------------------ |
| `admin@demo.test`            | Admin                     | —                                          | Cola de verificación (1 documento pendiente), todas las cargas. Pide el segundo factor (R5): ver abajo |
| `admin.nuevo@demo.test`      | Admin sin segundo factor  | —                                          | Primer ingreso de un admin: inscribe su app autenticadora en `/segundo-factor` (R5) |
| `logistica@demo.test`        | Logística (W2)            | —                                          | `/logistica`: las cargas que los clientes mandan a Transport, con sus dos precios. Pide el segundo factor: ver abajo |
| `ana.garza@demo.test`        | Cliente                   | Aceros del Norte (Monterrey)               | Viaje en descarga en GDL con mapa y chat; oferta pendiente         |
| `luis.ramirez@demo.test`     | Cliente                   | Alimentos de Occidente (Guadalajara)       | Carga GDL → MTY publicada; contraoferta esperando al transportista; sin póliza anual del seguro de la mercancía (I1) |
| `sofia.trevino@demo.test`    | Cliente                   | Empaques Plásticos Regios (Monterrey)      | Borrador, carga contratada con viaje asignado, carga expirada      |
| `jorge.villarreal@demo.test` | Gerente                   | Transportes Regios del Norte (Monterrey)   | Ve y opera las 2 unidades de negocio (app y web); su caja seca descarga en GDL |
| `andrea.cavazos@demo.test`   | Coordinadora              | TRN · "Corredor MTY–GDL"                   | `TRN-01`, `CS53-01`, Pedro López, el viaje en descarga y su chat (app y web)   |
| `hector.ibarra@demo.test`    | Coordinador               | TRN · "Regional Monterrey"                 | `RF53-01`, `TT-01`, Raúl y Arturo; no ve nada del corredor (app y web)          |
| `carmen.navarro@demo.test`   | Gerente                   | Fletes Tapatíos (Guadalajara)              | Contraoferta por responder; plataforma con póliza en revisión      |
| `jose.sanchez@demo.test`     | Gerente y operador        | José Sánchez Medina (hombre-camión, D13)   | Oferta pendiente; viaje cerrado que manejó él mismo; en la app, "Mi viaje" |
| `pedro.lopez@demo.test`      | Operador                  | Transportes Regios del Norte               | Viaje en descarga: actualizar el fin estimado y terminar; "Reportar al coordinador" (chat interno, H1), también del viaje cancelado GDL → MTY (`transport://chat/5eed0008-0000-4000-8000-000000000020`) |
| `raul.mendez@demo.test`      | Operador                  | Transportes Regios del Norte               | Operador sin viaje activo                                          |
| `miguel.hernandez@demo.test` | Operador                  | Fletes Tapatíos                            | Viaje asignado Apodaca → GDL: registrar la salida                  |
| `81 1000 0013` (teléfono)    | Operador sin correo (G2)  | TRN · "Regional Monterrey"                 | Iván Garza: entra con su teléfono y `Demo1234` ("Correo o teléfono"); licencia aprobada, se le puede asignar `RF53-01` |

**Segundo factor del admin (R5, D46):** `admin@demo.test` tiene un factor TOTP con la clave de prueba **`JBSWY3DPEHPK3PXPJBSWY3DPEHPK3PXP`** (solo local; la usa `e2e/support/totp.ts`). Agrégala como clave manual a una app autenticadora (Google Authenticator, 1Password…) y escribe el código que muestra en `/segundo-factor`, después de la contraseña. `admin.nuevo@demo.test` no tiene factor: al entrar, la web le pide configurarlo. `logistica@demo.test` tiene el suyo, **`KRSXG5CTMVRXEZLUKRSXG5CTMVRXEZLU`** (también solo local). Cinco contraseñas o códigos equivocados seguidos bloquean la cuenta 15 minutos (`supabase db reset` lo limpia).

**Código por SMS (W1, D15-E4):** nunca se manda un SMS en local. Los teléfonos de Ana, Jorge, Iván y Andrea, y `81 1000 0099` (que no es de nadie), se confirman con el código fijo **`123456`** (`[auth.sms.test_otp]` en `supabase/config.toml`); con cualquier otro número, Auth responde que no hay proveedor. El ajuste `auth.phone_verification` está apagado: para ver la pantalla del código, el admin lo prende en `/admin/ajustes` ("Teléfono") y entra Ana (web) o Andrea (app). Con otra cuenta, cambia el número por `81 1000 0099`. Al admin no se le pide.

**QR de la INE (W3, W4, D16-E4):** en la web se lee desde una foto del reverso; `e2e/support/web.ts` trae una de prueba (`INE_QR_PHOTO`). En la app hace falta un teléfono: en el simulador, "Escanear QR del reverso" dice que no hay cámara.

**Listas del SAT (W1, D58):** la seed trae una carga inventada de cada lista; Fletes Tapatíos aparece como "Presunto" en la 69-B. Aceros del Norte, Alimentos de Occidente, Transportes Regios y José Sánchez tienen dirección de la empresa (D57); Empaques Plásticos Regios y Fletes Tapatíos, no.

Arturo Cantú y Daniel Ortiz son operadores **sin cuenta** (para probar la invitación, D15).

Enlaces de invitación demo de TRN (G2, token fijo, **solo local** y de un solo uso: `supabase db reset` los renueva):

- Coordinador: `/invitacion/demo-coordinador-trn-0000000000000000000000` (web) o `transport://invitacion/demo-coordinador-trn-0000000000000000000000` (app).
- Operador por teléfono: `/invitacion/demo-operador-trn-0000000000000000000000000` (web) o `transport://invitacion/demo-operador-trn-0000000000000000000000000` (app; lo usa el flujo de Maestro `08-operator-invite.yaml`).

## Qué hay

- **6 empresas aprobadas** (3 clientes y 3 transportistas) con todos sus documentos aprobados, salvo la póliza de la plataforma de Fletes Tapatíos, que espera revisión: esa unidad no está lista para matching hasta que el admin la apruebe.
- **Constancia aprobada sola (M3):** la de Empaques Plásticos Regios viene con aprobación automática y una comprobación inventada, para probar en el Directorio cómo Logística la regresa a revisión. El interruptor sigue apagado: ninguna constancia nueva se aprueba sola.
- **Seguro de la mercancía (I1, D35-E1):** Aceros del Norte y Empaques Plásticos Regios tienen su póliza anual aprobada (vence en un año), así que sus viajes salen. **Alimentos de Occidente (Luis) no tiene**: un viaje suyo no puede salir hasta que suba la póliza del viaje o su póliza anual en "Empresa" y el admin la apruebe.
- **Términos aceptados (I1):** todos los usuarios demo aceptaron la versión vigente (`TERMS_VERSION` de `packages/shared/src/copy/legal.ts`). Si sube la versión, actualiza la seed o cada cuenta verá "Términos y condiciones" al entrar.
- **8 unidades** (tractocamiones, cajas secas, refrigerada, plataforma, tortons y rabón) y **7 operadores** (Iván Garza, solo con teléfono), con disponibilidad en Monterrey, Saltillo y Guadalajara, y rutas habituales MTY ↔ GDL.
- **15 cargas** en ambos sentidos y en todos los estados: 6 publicadas, 2 en negociación, 1 borrador, 1 contratada, 1 en curso, 2 completadas, 1 cancelada (contratada por Transportes Regios y cancelada por el cliente antes de salir) y 1 expirada.
- **5 viajes**: uno MTY → GDL **en descarga** con fin estimado en 2 horas (con línea de tiempo, puntos GPS del corredor, chat con el cliente y chat interno de Pedro con Andrea), uno asignado, dos cerrados y uno GDL → MTY **cancelado** con su chat interno abierto (H1, D20-E1).

### Libro del flete (I3)

- **Plazos de pago:** Aceros del Norte paga a 30 días, Alimentos de Occidente a 15 y Empaques Plásticos Regios queda con "Plazo por definir" (el admin lo fija en el detalle de la empresa).
- **Comisión:** 3 % (`freight.commission_bps = 300`), editable por el admin en **Flete** (`/admin/flete`); cada viaje la congela al crearse.
- **Viaje de aceptación:** Escobedo → Saltillo de Aceros del Norte con Transportes Regios (carga 25), **$10,000** entregado hace cuatro días. Ana ve en **Cartera** (`/cliente/cartera`) $10,000 con vencimiento a 30 días; Jorge y Andrea ven en **Cobranza** (web `/transportista/cobranza` y app "Más → Cobranza") $300 de comisión y un subtotal de **$9,700** con la misma fecha. Nadie ve el lado del otro.
- **Otros:** un viaje MTY → GDL de hace cinco semanas ya venció (Ana lo ve "Vencido" y Jorge "Retenido") y otro de hace tres semanas está pagado de los dos lados. El trabajo diario `process-freight-due` (pg_cron, 07:00) marca vencidos y retenidos; las pantallas los calculan al leer, así que se ven igual antes de que corra.

### Facturas del flete (I5)

- **Modo manual:** sin PAC (`CFDI_PROVIDER` vacío) la plataforma no emite. El admin sube en **Flete** (`/admin/flete`, "Subir factura emitida") el XML y el PDF del CFDI de Fulmis al cliente; el transportista sube el suyo a Fulmis en **Cobranza** ("Subir CFDI", web y app). Cada XML se valida (emisor, receptor, total, MXN, UUID único) y un error dice cada regla que falló.
- **Datos fiscales de Fulmis:** vacíos en la seed ("en proceso"); el admin los captura en **Ajustes** (`/admin/ajustes`). Sin RFC, los CFDI quedan "Sin validar" del lado de Fulmis.
- **Para probar:** cualquier CFDI 4.0 timbrado sirve; los tests generan XML sintéticos con `syntheticCfdi` (`packages/shared/src/freight/cfdi-fixtures.ts`). Con el viaje pagado MTY → GDL de Ana ($40,000; $38,800 netos), el receptor del CFDI del cliente es `ADN150301KQ7` y el emisor del de Transportes Regios, `TRN120210LP4`.

### Cargas intermediadas (I6)

- **Carga de aceptación:** Apodaca → Zapopan (torton) de Aceros del Norte (carga 26), mandada a la plataforma: **$12,000** al cliente y **$10,800** a los transportistas, ya aceptada por Ana y publicada. Ana la ve "Buscando transportista" a $12,000; los transportistas la ven a $10,800, sin etiqueta de quién la publicó (web y app "Cargas", D39-E2). Cuando el admin acepta una oferta de $10,800 en `/admin/intermediadas`, el libro del flete muestra $1,200 de margen solo al admin.

- **Toda carga de un cliente pasa por Logística (W2, D39-E1, N-D4):** el formulario y los borradores dicen "Enviar carga a Logística". El borrador de Sofía sirve para probarlo. Las cargas directas de la seed son de antes de ese cambio: conservan sus ofertas y su negociación.
- **Recorrido de Logística (W3):** Sofía abre su borrador y toca "Enviar carga a Logística"; `logistica@demo.test` lo encuentra en `/logistica` y fija el precio al cliente y la tarifa; Sofía acepta el precio; José oferta; Logística responde la oferta y ve el viaje en `/logistica/viajes`. El admin puede hacer lo mismo en `/admin/intermediadas`. En `/admin/usuarios` da o quita el rol de Logística, solo a una cuenta sin empresa (por ejemplo, un cliente recién registrado).

### Demo de Logística para JP (L14)

El recorrido que pidió JP, con las cuentas de la seed (todas con `Demo1234`; Logística y el admin piden además el código de su clave de prueba, ver arriba). Abre cada rol en una ventana distinta (o en una de incógnito) y deja `supabase db reset` para volver al punto de partida.

1. **El cliente envía.** `sofia.trevino@demo.test` abre `/cliente/cargas/nueva` (o su borrador) y toca "Enviar carga a Logística" con un precio objetivo.
2. **Aviso y cotización.** `logistica@demo.test` abre `/logistica/notificaciones`, entra a la carga desde el aviso y fija **precio al cliente** y **tarifa al transportista** (por ejemplo $22,000 y $19,500).
3. **El cliente acepta.** Sofía ve "Esperando aprobación de cotización", acepta el precio y la carga se publica. Nunca ve la tarifa.
4. **Oferta y negociación.** `jose.sanchez@demo.test` (o `hector.ibarra@demo.test`, con `RF53-01`, si la carga es refrigerada) oferta desde la app o `/transportista`; Logística contraoferta y acepta la respuesta. El margen sale en la carga, solo para el principal.
5. **El coordinador asigna.** `hector.ibarra@demo.test` (o `andrea.cavazos@demo.test` en su unidad) asigna unidad y operador en `/transportista/viajes`.
6. **Seguimiento.** En el teléfono, el operador (`raul.mendez@demo.test` con `RF53-01`) registra salida, llegada, carga, fotos y entrega. Logística lo ve en `/logistica/viajes` (lista, mapa, línea de tiempo y evidencias) y, si hay una incidencia, en el seguimiento y en el chat del viaje.
7. **Dinero.** En `/logistica/finanzas` (solo el principal): registra un gasto del viaje, y en "Rentabilidad" el viaje entregado muestra ingreso, costo del transportista, gastos y margen.
8. **Equipo y permisos.** En `/logistica/equipo` el principal invita a un empleado (la seed no trae ninguno): el enlace se abre en otra ventana, la persona se registra con un correo cualquiera, **confirma con el correo que llega a Mailpit** (`http://127.0.0.1:54324`, o el puerto de Mailpit de tu stack), toca "Unirme al equipo" y configura su app autenticadora en `/segundo-factor` (en local sirve la clave manual que muestra la pantalla). Con sus permisos en blanco no abre nada; el principal le da, por ejemplo, Cargas y Viajes y la persona ve solo esas pestañas, y el margen aparece únicamente si se le da "Ver el margen". Desactivarlo le quita el acceso al instante.

Las pruebas automáticas hacen lo mismo con cuatro empleados (`e2e/tests/logistics-demo.spec.ts`).

### Flujo completo con un empleado del cliente (N11)

`e2e/tests/full-journey.spec.ts` lo recorre entero. A mano, con las mismas cuentas:

1. **El empleado envía.** Sofía invita a una persona en `/cliente/equipo` con "Publicar cargas", "Aceptar cotizaciones", "Atender viajes" y los permisos que esas piden. Esa persona envía una carga refrigerada de 53 pies.
2. **Cotización y corrección.** Logística la cotiza. El empleado cambia el peso: el precio deja de valer, Logística cotiza otra vez y el empleado acepta.
3. **A quién le llega.** Héctor la ve porque tiene `RF53-01`, y en el formulario de la oferta solo aparece esa unidad. Carmen y José no la ven.
4. **Cobertura.** Héctor asigna `RF53-01` y a Raúl. La salida no se puede registrar hasta que Logística confirma la cobertura en el detalle del viaje.
5. **Cierre.** Con la entrega registrada, el empleado evalúa al transportista, Jorge al coordinador y Héctor al operador. Logística registra el cobro y el pago en `/logistica/finanzas`, "Cobros y pagos".

### Ruta de camión (W5)

En local no hay `HERE_API_KEY` ni `GOOGLE_ROUTES_API_KEY`: la ruta de un corredor se dibuja con el trazo aproximado y avisa que no considera restricciones para camión, y un viaje sin corredor dice que su ruta todavía no está disponible (D31-E4). Con la llave de HERE en `supabase/functions/.env` y `supabase functions serve`, un viaje asignado que no haya salido muestra "Ruta para camión" y las casetas de HERE.

### Pago rápido (I4)

- **Ajustes:** tarifa de **2.5 %** (`freight.quick_pay_fee_bps = 250`) y sin límite de exposición; el admin los cambia en **Flete** (`/admin/flete`, sección "Pago rápido"), donde también ve la exposición (lo aprobado que el cliente todavía no paga).
- **Para probar:** el viaje MTY → GDL de hace cinco semanas ($40,000; subtotal de **$38,800**, "Retenido"). Jorge sube en **Cobranza** su CFDI a Fulmis (emisor `TRN120210LP4`, total `38800.00`) y aparece "Pedir pago rápido": tarifa de $970 y **recibe $37,830**. El admin lo encuentra en **Flete → Pago rápido**, lo aprueba (queda "Programado") y registra el SPEI de $37,830. Ana sigue debiendo $40,000 en **Cartera** y nunca ve el pago rápido.
- **Reglas:** solo con la entrega registrada, el CFDI del transportista y nada pagado aún al transportista; lo pide el Gerente o el Coordinador de la unidad de negocio; cada solicitud la aprueba o rechaza (con motivo) el admin.

### Recorrido por perfil (G9)

Con la seed recién cargada, cada perfil tiene algo que ver en la web y en la app (las pruebas de punta a punta recorren lo mismo: `e2e/tests/profiles.spec.ts` y los flujos de Maestro de la tabla de abajo):

| Perfil | Usuario | Web | App |
| --- | --- | --- | --- |
| Cliente | `ana.garza@demo.test` | Su viaje MTY → GDL en descarga: mapa, documentos del transportista (G6), alta de proveedor y "Compartir" seguimiento (G7) | — (los clientes usan la web) |
| Gerente | `jorge.villarreal@demo.test` | "Supervisión" por unidad de negocio en el inicio, toda la flota y "Mi empresa" (G4) | Viaje de regreso, asignar y "Más → Mi empresa" |
| Coordinador | `andrea.cavazos@demo.test`, `hector.ibarra@demo.test` | Solo su unidad de negocio: Andrea no ve `RF53-01` ni a Raúl; Héctor no abre el viaje del corredor | Andrea: solo `TRN-01` y `CS53-01`, sin "Mi empresa"; Héctor: liberar una unidad (G5) |
| Operador | `pedro.lopez@demo.test`, `miguel.hernandez@demo.test`, `81 1000 0013` | — (los operadores usan la app) | Estados, fotos, incidencia sin conexión; Iván entra con su teléfono y ve el aviso de ubicación precisa (D17) |
| Hombre-camión | `jose.sanchez@demo.test` | Su empresa, `JSM-01` y él mismo como operador | Oferta con `JSM-01`, se asigna y opera su viaje en "Mi viaje" |
| Anónimo | (sin cuenta) | Un enlace público de seguimiento sin precio ni direcciones; revocado, "ya no está disponible" | — |

**Ubicación precisa (D17):** la app del operador (y "Mi viaje" del hombre-camión) muestra el aviso «Ubicación precisa y "Siempre"» con el botón "Abrir ajustes" mientras el permiso no sea "Siempre" o la ubicación sea aproximada. Para verlo en el simulador, da solo "Mientras se usa la app" (el flujo `12-operator-phone.yaml` lo hace).

### Escenario del viaje de regreso (B08)

La caja seca `CS53-01` de Transportes Regios está descargando en Guadalajara. Su disponibilidad se toma del fin estimado de descarga (`estimated_unload_end_at`) y queda en Guadalajara. La carga compatible más cercana es **GDL → MTY** de Alimentos de Occidente: con este seed, debe ser su primera recomendación.

Para probarlo: `supabase functions serve` y, con la sesión de `jorge.villarreal@demo.test`, `POST /functions/v1/recommendations` con `{"vehicleId": "5eed0004-0000-4000-8000-000000000002"}`. Sin `GOOGLE_ROUTES_API_KEY` (en `supabase/functions/.env`) las distancias son estimadas (haversine × `ROAD_DISTANCE_FACTOR`); con clave, solo el top N consulta Routes y el resultado queda en `route_distance_cache`.

### Notificaciones y crons (B09)

`pg_cron` corre estos trabajos (horario UTC; Ciudad de México es UTC−6):

| Trabajo                       | Cuándo           | Qué hace                                                                                   |
| ----------------------------- | ---------------- | ------------------------------------------------------------------------------------------ |
| `dispatch-notifications`      | cada minuto      | Llama a la Edge Function `dispatch-notifications` si hay notificaciones pendientes         |
| `expire-stale-loads`          | cada 15 min      | Expira las cargas publicadas o en negociación cuya ventana de recolección ya pasó          |
| `process-document-expiry`     | 07:00 (CDMX)     | Marca como `expired` los documentos vencidos y avisa de los que vencen en 30 y 7 días      |
| `remind-stale-trip-locations` | cada 10 min      | Recuerda al operador de un viaje activo que lleva más de 3 horas sin enviar su ubicación   |

La función envía push (Expo) a todos los dispositivos del usuario y correo a los usuarios web (Cliente y Admin). Sin `EMAIL_PROVIDER_API_KEY` o `EMAIL_FROM`, el correo se simula (queda en el log, no se envía). Para probarla en local:

```sh
# supabase/functions/.env: NOTIFICATIONS_DISPATCH_SECRET=<un secreto local> (y, si quieres, las claves de correo)
supabase functions serve
curl -X POST -H "x-dispatch-secret: <el mismo secreto>" http://127.0.0.1:54321/functions/v1/dispatch-notifications
```

Para que el cron la invoque, guarda la URL y el secreto en Vault (en staging/prod, con la URL del proyecto):

```sql
select vault.create_secret('http://host.docker.internal:54321/functions/v1/dispatch-notifications', 'notifications_dispatch_url');
select vault.create_secret('<el mismo secreto>', 'notifications_dispatch_secret');
```

Sin esos dos secretos el trabajo `dispatch-notifications` no hace nada (las notificaciones siguen en la bandeja de la app).

## Puertos alternos

Los ejemplos de esta página usan los puertos por defecto (API en `54321`, web en `3000`). Si están ocupados, corre todo en otros puertos sin editar `supabase/config.toml`:

```sh
eval "$(sh scripts/local-ports.sh 563)"   # en cada terminal que uses
supabase start                            # API en 56321, Studio en 56323, Mailpit en 56324
supabase status -o env                    # anon key; las URL ya reflejan los puertos nuevos
pnpm --filter @transport/web dev          # web en http://127.0.0.1:3020
```

El script solo imprime `export` de variables: `SUPABASE_*_PORT` (que Supabase CLI aplica sobre `config.toml`), la URL de Auth (`SUPABASE_AUTH_SITE_URL` y las redirecciones permitidas, para que los enlaces de los correos apunten a la web en su puerto), `PORT` y `NEXT_PUBLIC_*` para la web, y `E2E_BASE_URL` / `E2E_MAILPIT_URL` para Playwright. Corre `supabase stop` en una terminal con las mismas variables. En los comandos de arriba, cambia `54321` por el puerto de la API (p. ej. `56321`); la URL del despachador en Vault también (`http://host.docker.internal:56321/...`).

## Limitaciones

- **Archivos:** los documentos y la evidencia no tienen archivo en Storage (solo metadatos). El visor de documentos del admin no puede abrirlos.
- **Notificaciones:** las que generan los triggers se marcan como ya enviadas, para que el despachador (B09) no mande push ni correos con datos demo.

## Tests

- `supabase test db supabase/seed-tests` verifica el seed (corre justo después de `supabase db reset`).
- La suite pgTAP (`supabase test db`) crea sus propios datos y acota sus comprobaciones a ellos: pasa tanto sobre la base con seed como sobre una vacía (`supabase db reset --no-seed`). CI corre las tres cosas.
- Web de punta a punta: Playwright (`e2e/`) recorre los cinco perfiles y los escenarios de §G ([e2e/README.md](../e2e/README.md)).
- App móvil de punta a punta: `pnpm e2e:mobile` recorre en el simulador, sobre esta seed, al Gerente (Jorge: viaje de regreso, oferta, asignación y "Mi empresa"; Carmen: contraoferta), a los Coordinadores (Héctor libera una unidad; Andrea solo ve su unidad de negocio), a los operadores (Miguel: recolección, incidencia con foto sin conexión y entrega; Pedro: fin estimado y fin de descarga; un operador nuevo se da de alta por enlace con su teléfono; Iván entra con su teléfono) y al hombre-camión (José oferta, se asigna y sale en "Mi viaje"). Requisitos y cómo correrlo: [apps/mobile/.maestro/README.md](../apps/mobile/.maestro/README.md). No corre en CI.
