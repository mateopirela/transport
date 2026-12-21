# Plan: equipo del cliente, transferencia de control, modificación de cargas y retiro de la negociación directa

Este documento divide la petición en cuatro bloques secuenciales (A a D). Según [CLAUDE.md](../CLAUDE.md), **un PR = un bloque**: cada bloque respeta su alcance y su «fuera de alcance». Lo que se encuentre fuera de alcance va a la sección «Seguimiento» del PR y no se arregla ahí.

Las decisiones asociadas se registran en [decisiones.md](decisiones.md). El contexto general del producto está en [plan-v1.md](plan-v1.md) y [producto-v1.md](producto-v1.md).

## Convenciones comunes a todos los bloques

- **Lógica pura primero.** Cada bloque empieza por `packages/shared` con pruebas de Vitest (permisos, historial, reglas de edición por estado, evaluaciones).
- **Textos de UI** en español, en `packages/shared/src/copy/`. Código, identificadores, nombres de BD y commits en inglés.
- **Base de datos.** Cada tabla nueva lleva RLS y pgTAP. Las transiciones de estado se hacen solo por RPC. Cada función nueva lleva su migración y su prueba pgTAP.
- **Verificación de permisos en dos capas.** La web comprueba el permiso para mostrar u ocultar, y la base lo vuelve a comprobar en cada RPC.
- **Definición de terminado (plan-v1 §0.3).** `pnpm lint`, `pnpm typecheck` y `pnpm test` en verde. `pnpm db:types` si cambió el esquema. Capturas en el PR cuando haya UI. Sin secretos. Variables nuevas en `.env.example`.
- **Compatibilidad AWS.** Lo que cambie en invitaciones o autenticación se refleja en `infra/postgres/compat/` y en `infra/functions/edge/`.
- **Gate de merge (D14).** Squash solo con CI verde y Greptile con confianza ≥ 4/5, respondiendo cada comentario.

## Orden de merge

1. **Bloque A**: equipo del cliente. Define miembros, permisos e historial, de los que dependen los demás bloques.
2. **Bloque B**: transferencia del administrador principal. Usa miembros y `client_activity` del bloque A.
3. **Bloque C**: modificar carga y evaluaciones. Usa `has_client_permission` y `client_activity` del bloque A.
4. **Bloque D**: retirar la negociación directa. Va al final para que la limpieza se apoye en el flujo final ya alineado y los bloques anteriores no choquen con ella.

Cada bloque se mergea completo antes de abrir el siguiente. Cada rama sale de `origin/main` actualizado.

---

## Bloque A: equipo del cliente

### Objetivo

Que la empresa cliente pueda invitar empleados, darles permisos granulares, desactivarlos y ver un historial de quién hizo qué.

### Alcance

**Lógica pura (`packages/shared`)**
- Catálogo de permisos: `publish_loads`, `accept_quotes`, `review_trips`, `view_payments`, `manage_team`.
- Presets «acceso completo» y «solo lectura», y el helper `can(member, permission)`.
- Validación de invitación (correo y vencimiento).
- Regla: siempre queda al menos un administrador activo.
- Tipos, etiquetas y formateo del historial del cliente.
- Textos en `copy/client-team.ts`, exportados desde `copy/index.ts` e `index.ts`.

**Base de datos**
- Miembros de la empresa cliente con rol, estado (activo o desactivado) y permisos.
- Invitaciones con token hasheado y vencimiento.
- Tabla `client_activity`.
- Todo con RLS, y transiciones solo por RPC: `invite_client_employee`, `revoke_client_invitation`, `set_client_member_permissions`, `deactivate_client_member`, `reactivate_client_member`. Todas escriben en `client_activity`.
- El registro de la empresa asigna al responsable como administrador principal con todos los permisos.
- Función `has_client_permission(company, permission)`, aplicada en las RPC y políticas de publicar carga, aceptar cotización, ver viajes, ver cartera y administrar equipo.
- Registro en `client_activity` de quién publicó, aceptó o cambió.
- Compatibilidad AWS: `infra/postgres/compat/12_client_invitations.sql` y su prueba, y el tipo `client_employee` en `redeem-invitation`.

**Web**
- Pestaña `/cliente/equipo`: lista de empleados, invitaciones pendientes, «Invitar empleado» y enlace privado con vencimiento. Solo con `manage_team`.
- Detalle del empleado: permisos con atajo «acceso completo», desactivar y reactivar.
- Historial en `/cliente/equipo/actividad`.
- Canje de invitación del empleado con solo correo y contraseña. Queda vinculado automáticamente a la empresa que invitó. Se manejan enlaces vencidos o revocados.
- Cuenta del empleado (`/cliente/cuenta`): cambiar contraseña y solicitar cambio de correo con verificación de segundo factor o código.
- Helper `requireClientPermission`, aplicado en cargas, viajes y cartera.
- Menú del cliente filtrado por permisos. Los empleados desactivados quedan bloqueados en el layout.
- Reutiliza el patrón existente de invitaciones y de equipo de Logística (`invitation-forms`, `redeem.ts`, `redeem-invitation`, `logistica/equipo`).

**Pruebas**
- Vitest: matriz de permisos, presets, último administrador, invitación y vencimiento, mapeo de errores, `redeem`, `nav`.
- pgTAP: RLS y aislamiento entre empresas, permisos, invitación vencida o reutilizada, último administrador, empleado desactivado sin acceso.
- E2E: invitar, canjear, entrar con permisos limitados, desactivar, perder acceso y ver el historial.

### Fuera de alcance

- Transferencia o recuperación del administrador principal (bloque B).
- Edición de cargas por estado y evaluaciones (bloque C).
- Retirada de pantallas o RPC de negociación (bloque D).
- Roles personalizados por empresa o permisos por carga individual.
- Notificaciones por correo con plantillas nuevas, más allá del enlace privado.

### Criterios de aceptación

- Un empleado solo ve y hace lo que sus permisos permiten, tanto en la web como en las RPC.
- Una empresa nunca se queda sin administrador activo.
- Una invitación vencida, revocada o ya usada no se puede canjear.
- Todo cambio relevante queda en `client_activity` con autor y fecha.
- El token de invitación no se guarda en claro.

### Orden de merge

Primero en la secuencia. Debe mergearse antes que B, C y D.

---

## Bloque B: transferencia del administrador principal

### Objetivo

Permitir que una empresa cambie de administrador principal cuando ya no se puede acceder al correo anterior, sin perder sus datos y con verificación manual.

### Alcance

**Lógica y base de datos**
- Tabla `company_control_transfer_requests` con representante legal propuesto, documentos de identidad y poder notarial, y estados `pending`, `verified`, `approved`, `rejected`.
- RPC para solicitar, verificar y aprobar. La solicitud **no depende del correo del administrador anterior**.
- La aprobación la hace solo un usuario Admin de plataforma, con auditoría.
- La empresa conserva sus datos, documentos y viajes.
- Se invalidan las sesiones del administrador anterior.
- RLS y pgTAP: solo el Admin aprueba, el correo anterior no basta y la empresa conserva sus datos.

**Web**
- Página pública `/recuperar-empresa`: el representante legal sube identidad y representación.
- Server action de envío, sin sesión del administrador anterior.
- Cola de Admin en `/admin/transferencias`: comparar identidad, poder y acta, y aprobar o rechazar con confirmación textual.
- Textos de transferencia de control en `copy/client-team.ts`.
- Evento de transferencia de control en el historial (`client_activity`).

**Pruebas**
- pgTAP en `client_control_transfer.test.sql`.
- E2E: solicitud, aprobación por Admin y conservación de datos.

### Fuera de alcance

- Verificación automática de identidad con servicios externos.
- Fusión de empresas o cambio de razón social.
- Transferencia entre cuentas de Logística o transportista.
- Cambios al flujo normal de invitación y permisos (bloque A).

### Criterios de aceptación

- Solo un Admin de plataforma puede aprobar, y la acción queda auditada.
- Tras aprobar, el administrador anterior pierde sus sesiones y el nuevo queda como administrador principal con todos los permisos.
- Empresa, documentos y viajes siguen intactos.
- Los documentos subidos solo los ve el Admin de plataforma.

### Orden de merge

Segundo. Requiere el bloque A mergeado.

---

## Bloque C: modificar carga y evaluaciones

### Objetivo

Que el cliente pueda modificar una carga según su estado, con revisión de Logística cuando el cambio es mayor, y evaluar al transportista al completar el viaje.

### Alcance

**Lógica pura (`packages/shared`)**
- `load-amendment`: clasifica cada cambio como menor o mayor según el estado y devuelve el diff.
  - Mientras la carga no esté contratada, la edición es libre.
  - Tras aceptar la cotización, los cambios de peso, destino, mercancía u horarios requieren revisión de Logística.
  - Con viaje asignado, los cambios requieren autorización y aviso a las partes.
- `trip-rating`: estrellas de 1 a 5, comentario opcional con longitud máxima, solo viajes completados.

**Base de datos**
- RPC `update_client_load` con controles por estado.
- `load_change_requests` para cambios mayores, que Logística aprueba o rechaza.
- Con viaje asignado, notificación a las partes.
- Auditoría en `client_activity`.
- `trip_ratings` (una por viaje, estrellas 1-5, comentario) con RLS.
- RPC `rate_trip`: exige viaje completado y miembro del cliente con permiso.
- El promedio del transportista es visible solo para Logística y Admin.

**Web**
- Edición de carga con controles por estado. Un cambio mayor envía una solicitud de revisión en lugar de guardar directo.
- Aviso y estado «cambio en revisión» (`load-change-request`, `load-status-badge`).
- Formulario de evaluación en viajes completados y cambios autorizados visibles en el detalle del viaje.
- Nuevos errores: permiso faltante, cambio que requiere revisión, estado no editable.
- Enlaces de notificación hacia equipo y evaluaciones.

**Pruebas**
- Vitest de clasificación por estado y de validación de evaluaciones.
- pgTAP: cambios por estado, solicitud de cambio mayor, evaluación solo con viaje completado y una sola por viaje.
- E2E: editar por estado, cambio mayor a revisión y evaluar el viaje completado.

### Fuera de alcance

- Cancelación de cargas o viajes y sus penalizaciones.
- Evaluación del cliente por parte del transportista.
- Visibilidad del promedio para el cliente o el público.
- Cambios de tarifa por modificación (se renegocia en el flujo de Logística, no aquí).
- Cola de revisión avanzada para Logística más allá de aprobar o rechazar.

### Criterios de aceptación

- Ningún cambio mayor se aplica sin aprobación de Logística.
- Las partes reciben aviso cuando se autoriza un cambio con viaje asignado.
- No se puede evaluar un viaje no completado ni evaluar dos veces el mismo viaje.
- El cliente no ve el promedio del transportista.

### Orden de merge

Tercero. Requiere el bloque A (permisos e historial). Es independiente del bloque B, pero se mergea después para conservar la secuencia.

---

## Bloque D: retirar la negociación directa cliente-transportista

### Objetivo

Eliminar lo que permite al cliente negociar con transportistas y alinear la plataforma al flujo final.

### Flujo final

1. El cliente crea la carga.
2. Logística cotiza.
3. El cliente acepta la cotización.
4. Logística ofrece la carga.
5. El transportista oferta.
6. Logística negocia con el transportista.
7. El coordinador asigna.
8. El cliente sigue su viaje.

### Alcance

**Base de datos**
- Migración `remove_client_negotiation`: revoca o deshabilita las RPC y políticas que permiten a un cliente negociar con un transportista.
- **Antes de escribirla, se revisa el esquema vigente** (`negotiations`, `offers`) para no romper el flujo Logística-Transportista.
- Se conservan los datos históricos.
- pgTAP: el cliente no puede iniciar ni responder negociaciones con transportistas.

**Web**
- Se eliminan la página y el `loading` de negociación del cliente (`cliente/cargas/[id]/negociaciones/[negotiationId]`).
- Se quitan enlaces, botones, textos y acciones de negociación directa del detalle de carga, `load-actions`, `offers/actions`, `offer-board` y `offer-response`. Las ofertas de transportistas quedan solo para Logística.
- Se retiran las consultas de negociaciones del cliente en `loads/queries`.
- Las notificaciones antiguas de negociación del cliente redirigen a la carga.
- El detalle de carga muestra la cotización de Logística, la acción de aceptar y el seguimiento.
- Se simplifican el menú y el inicio del cliente.

**Textos**
- `copy/client-web.ts`: se quitan los textos de negociación directa, se simplifican los del perfil Cliente y se añaden los del flujo final.
- `copy/negotiation.ts`: queda solo para Logística y transportista.

**Pruebas y cierre**
- Se actualizan `shipper-journey.spec.ts` y `shipper-provider.spec.ts` al flujo final.
- Se ejecutan `pnpm db:types`, `pnpm lint`, `pnpm typecheck` y `pnpm test`.

### Fuera de alcance

- Borrar datos históricos de negociaciones u ofertas.
- Cambiar la negociación entre Logística y transportista.
- Rediseño visual del portal del cliente más allá de simplificar menú e inicio.
- Nuevos estados de carga distintos de los ya definidos en los bloques anteriores.

### Criterios de aceptación

- Ningún rol cliente puede iniciar, ver ni responder negociaciones con transportistas, ni desde la web ni por RPC.
- El flujo Logística-Transportista sigue funcionando sin cambios.
- Los datos históricos siguen consultables para Logística y Admin.
- Ningún texto de UI del cliente menciona negociar con transportistas.
- Los enlaces antiguos de notificación no dan error.

### Orden de merge

Cuarto y último. Requiere A, B y C mergeados.

---

## Seguimiento transversal

- Cada PR enlaza este documento e indica el bloque que implementa.
- Los hallazgos fuera de alcance se anotan en «Seguimiento» y no se arreglan en el mismo PR.
- Si una decisión cambia durante la implementación, se actualiza [decisiones.md](decisiones.md) en el mismo PR.
- Si Greptile no aprueba tras 5 rondas, o hay un desacuerdo irreconciliable, se escala a Mateo y no se hace merge.