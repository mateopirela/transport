# Plan de ajustes de perfiles, flota y ruta (ola T)

Sale de la reunión con JP del 2026-12-03 y de la lista que Mateo dejó después. Las decisiones están en [decisiones.md](decisiones.md), "Enmiendas del 2026-12-03": D24-E2, D19-E1, D19-E2, D52, D53, D31-E1 y D54.

**Lo que pidió Mateo para esta ola:**

1. Quitar el selector de unidad de negocio de todas partes, menos Flota y Mi Empresa.
2. En Flota, agregar operadores (y coordinadores, según la reunión).
3. Conexión con Google Maps: mapa real en el detalle de la carga.
4. Ruta sugerida → **obligatoria**.
5. Quitar la suscripción para **todos** los perfiles.
6. Cada empresa registra sus unidades de negocio en el formulario de registro inicial.
7. Coordinador: sin selector de unidad de negocio y sin Cobranza.

**Qué se encontró** (auditoría de `main` en `1c1dfea`):

| Tema | Hoy |
|---|---|
| Selector de unidad de negocio | Web: `BusinessUnitPicker` en la barra de `transportista/layout.tsx`, visible en todas las pantallas; además hay columna o campo "Unidad de negocio" en Negociaciones, la oferta (`negotiation-panel.tsx`), Viajes y la asignación (`trip-assign-form.tsx`), Cargas y Cobranza. La app no tiene selector global |
| Suscripción | Web: `/transportista/suscripcion`, entrada en el menú, `BillingBanner` en el layout, `/admin/suscripciones` y la bandera de piloto en `/admin/ajustes`. App: `(carrier)/subscription.tsx`, entrada en "Más" y `billing-banner.tsx`. Backend: `20261102000000_billing.sql`, tres Edge Functions de Stripe y `assert_billing_allows` en `make_offer`, `set_vehicle_availability` y el candado de viajes (apagado mientras dure el piloto) |
| Unidad "Principal" | Un trigger de `companies` (`20261026020000_business_units.sql`) crea "Principal" para cada transportista; `register_company` y `access_base` cuentan con ella. Los camiones, negociaciones y viajes llevan `business_unit_id` |
| Flota | Web: `/transportista/flota` con Unidades, Operadores y Documentos; los coordinadores solo aparecen en Mi Empresa. App: pestaña "Unidades"; Operadores vive fuera de las pestañas (`(carrier)/operators.tsx`) |
| Cobranza | La ven el Gerente y el Coordinador (menú web, "Más" e inicio de la app); la RLS de `freight_invoices` y del libro de fletes incluye a los coordinadores de la unidad |
| Mapa y ruta | Web: Google Maps JS ya cargado (`lib/google-maps.ts`, `route-map.tsx`, `trip-map.tsx`), sin llave se degrada. "Ruta sugerida" (H4, D31) es una lista de tramos y casetas del catálogo de carreteras, sin mapa, y solo informativa. App: sin `react-native-maps`; `route-preview.tsx` no es un mapa real |
| "Negociaciones" | Nombre del menú y de las pantallas en web (`carrierWebCopy.nav.negotiations`) y app |

**Qué no cambia:** el modelo de unidades de negocio (D19: el Coordinador opera solo sus unidades; RLS igual), invitaciones (D43), candado de viajes (D45), acceso (D42-E1, D48), flujo del flete (D08-E2), superficies por perfil (D06-E1) y el sistema visual Fulmis (D26-E2).

**Fuera de esta ola** (se habló en la reunión; Mateo no lo incluyó en su lista, quedan para la siguiente):

- Verificación por SMS en lugar de correo (necesita proveedor de SMS: D15-E2).
- INE por QR y validación del RFC contra el SAT; solo empresas mexicanas.
- Dirección de la empresa en el registro (el domicilio fiscal ya se pide en "datos fiscales").
- Foto de la carga tomada por el operador al recibirla.
- Perfil de administrador intermediario para JP (ya existe `/admin/intermediadas`; falta revisar contra lo que pidió).
- Mapa especializado en transporte con desvíos en vivo (§3).
- Términos y condiciones (borrador de JP), lista de secciones del Coordinador y del Operador (JP), nombre y dominio.

---

## 0. Cómo se ejecuta

### 0.1 Reglas comunes

Las de [plan-registro.md §0.1](plan-registro.md) con su definición de terminado (§0.4, además de plan-v1.md §0.3) y las de [plan-acceso.md §0.1](plan-acceso.md). Además:

- **Lo que se quita de la pantalla también se cierra en Postgres** cuando era un permiso (Cobranza del Coordinador). Lo que solo era navegación (selector, suscripción) se quita de la UI y el backend queda inactivo, sin borrar tablas ni datos.
- **Sin recursos en la nube.** Las llaves de Google Maps (web, Android, iOS) se leen del entorno; sin llave, cada mapa muestra su alternativa. Mateo las da de alta.
- Cada bloque actualiza los flujos de Playwright y Maestro que toca **en el mismo PR**.

### 0.2 Olas y dependencias

| Ola | Bloques | Depende de |
|---|---|---|
| T-A | T1 🔒 (backend, lógica y copy compartidos) | — |
| T-B | T2 (web) y T3 (app) en paralelo | T1 |
| T-C | T4 (cierre) | T2 y T3 |

Para no chocar en T-B: T1 deja en `packages/shared` la lógica y el copy que usan los dos; T2 solo edita `apps/web` y `e2e/`; T3 solo `apps/mobile`.

---

## 1. Lo que se reutiliza

- `carrierContext` y `lib/carrier/business-units.ts`: ya resuelven las unidades que opera quien entra. Sin selector, cada pantalla lista **todas** las que opera.
- `register_company`, `/completar-registro` y `company.tsx`: el formulario de datos fiscales es el "registro inicial" de la empresa (D42-E1).
- Mi Empresa (G4): alta, renombrado y coordinadores de las unidades de negocio.
- Catálogo de carreteras y `RoadSuggestion` (H4): corredor, tramos, casetas por clase y avisos.
- `lib/google-maps.ts`, `route-map.tsx` y `trip-map.tsx` en la web.

---

## 2. Bloques

#### T1 🔒 · Base: sin suscripción, unidades propias, Cobranza del Gerente y ruta asignada

- **Objetivo:** dejar el backend y lo compartido listos para que la web y la app cambien sin tocarse.
- **Alcance:**
  - **Suscripción (D24-E2):** `assert_billing_allows` deja de rechazar siempre ("Same as …, except …") y `company_billing_state` responde "sin suscripción" para todos; las tablas, los planes y las Edge Functions de Stripe quedan inactivos y **no se borran**. `billingCopy` conserva solo lo que use el admin en bitácora, si algo.
  - **Unidades propias (D19-E1):** `register_company` acepta una lista opcional de nombres de unidades de negocio (validada: sin vacíos ni repetidos, máximo razonable) y las crea en la misma transacción. Si la empresa no registra ninguna, el trigger crea una unidad **interna** (`business_units.is_default = true`), que la UI nunca muestra por nombre. Al crear la primera unidad propia, lo que estaba en la interna pasa a ella y la interna se elimina. Las "Principal" que nadie renombró y son la única de su empresa se marcan `is_default`. Esquema Zod y helper compartido para "¿hay unidades visibles?".
  - **Unidad de la oferta y del viaje (D19-E2):** `make_offer` y la asignación dejan de exigir que el cliente mande la unidad: sale del camión; sin camión, de la única unidad que opera quien oferta, o de la interna. Si opera varias y no eligió camión, la oferta pide camión (error estable y copy).
  - **Cobranza solo del Gerente (D53):** las políticas y RPC de `freight_invoices` y del libro de fletes dejan de incluir al Coordinador; sus notificaciones de cobro van solo al Gerente. pgTAP de que el Coordinador no lee nada de Cobranza.
  - **Coordinadores en Flota (D52):** lectura de los coordinadores de la empresa con sus unidades para el Gerente (si la consulta de Mi Empresa ya sirve, se reutiliza y no se agrega nada).
  - **Ruta asignada (D31-E1):** al asignar el viaje se guarda la ruta del catálogo (corredor y versión) en el viaje; RPC `acknowledge_trip_route` del operador, y el inicio del viaje la exige cuando hay ruta. Sin corredor para el par, no se exige nada. `roadsCopy` pasa a "Ruta asignada" y "obligatoria".
  - **Copy:** "Negociaciones" → "Historial" (D54) en `carrier-web.ts` y `mobile.ts`; textos del mapa sin llave.
- **Fuera de alcance:** pantallas; detectar desvíos; borrar tablas de facturación; SMS.
- **Tests:** pgTAP de cada punto, suite 18 y `security_matrix` actualizadas; Vitest de esquemas y helpers; `pnpm db:types`.

#### T2 · Web

- **Alcance:**
  - Quitar `BusinessUnitPicker` del layout y las columnas, filtros y campos "Unidad de negocio" de Inicio, Cargas, Historial, Viajes, la oferta, la asignación y Cobranza. Se quedan en Flota (con su filtro propio) y en Mi Empresa.
  - Quitar Suscripción: página, entrada del menú, `BillingBanner`, `/admin/suscripciones` y la bandera de piloto de `/admin/ajustes`; las rutas viejas redirigen al inicio.
  - Coordinador: sin Cobranza en el menú ni en el inicio; `/transportista/cobranza` lo manda al inicio.
  - Flota: sección "Coordinadores" (lista con sus unidades; el Gerente invita desde ahí); Operadores se queda; el Coordinador puede invitar operadores (ya puede: se verifica).
  - Datos fiscales del Gerente y del hombre-camión: campo opcional para agregar unidades de negocio, con la nota "Puedes hacerlo después en Mi Empresa".
  - Menú y títulos "Historial"; las rutas `/negociaciones` no cambian.
  - Detalle de la carga: **mapa real** con origen, destino y el trazo de la ruta asignada (`route-map.tsx`), junto a la lista de tramos, casetas (cuota o libre) y kilómetros; etiqueta "Ruta obligatoria".
- **Tests:** Playwright por rol (Gerente, Coordinador); capturas claro/oscuro en `assets/T2-screenshots`.

#### T3 · App

- **Alcance:**
  - Quitar Suscripción (pantalla, "Más", banner) y, para el Coordinador, Cobranza ("Más" e inicio).
  - Quitar "Unidad de negocio" de la carga, la oferta y los viajes; se queda en Flota y Mi Empresa.
  - Pestaña "Flota" con Unidades, Operadores y Coordinadores (hoy "Unidades", con Operadores aparte).
  - Datos fiscales: unidades de negocio opcionales, igual que la web.
  - "Historial".
  - **Mapa real** (`react-native-maps`, proveedor Google en Android) en el detalle de la carga y en el viaje del operador, con el trazo de la ruta asignada; sin llave, la vista actual.
  - Operador: la ruta se presenta como **obligatoria**, la confirma antes de iniciar ("Seguiré la ruta asignada") y "Abrir en Google Maps" abre la navegación con los puntos intermedios del corredor.
- **Tests:** Maestro (09, 11, 17, 18 y los que toque); capturas en `assets/T3-screenshots`.

#### T4 · Cierre

- E2E completos web y app, `docs/release.md` (llaves de Maps por plataforma y APIs que hay que activar), `producto-v1.md` al día y "Seguimiento" consolidado.

---

## 3. Mapa especializado en transporte (pendiente de investigar)

Esta ola usa Google Maps para mostrar y navegar la ruta. Lo que pidió JP (desvíos por accidentes tipo Waze, con restricciones de camión) no lo da Google Maps para camiones. Punto de partida para la investigación de Mateo, **sin verificar todavía**:

| Opción | Qué daría | Duda |
|---|---|---|
| HERE Routing | Perfil de camión (peso, altura, materiales), costo de casetas, tráfico | Cobertura y precios de casetas en México; costo |
| TomTom Routing | Perfil de camión y tráfico | Igual |
| Google Routes | Tráfico y casetas para auto | Sin perfil de camión |
| TruckMap / Trucker Path | Apps para el operador | No parecen ofrecer SDK para integrarlas; enfocadas en EE. UU. |
| Waze | Desvíos en vivo | Solo enlace para abrir la app; sin perfil de camión |

Hasta decidir, las casetas y los avisos salen del catálogo propio (H4).

---

## 4. Preguntas abiertas

- **JP:** secciones exactas del Coordinador y del Operador; borrador de términos; qué significa "obligatoria" en la operación (¿basta con que el operador la confirme, o se quiere alerta al desviarse?).
- **Mateo:** llaves de Google Maps para Android e iOS; ¿se desmontan después las Edge Functions de Stripe en producción?
