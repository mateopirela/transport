# Plan de notificaciones de logística (solicitud G)

> Estado: auditoría inicial. Este documento es el paso 1 del bloque G. Sirve de base para decidir qué incluye la migración `20270101000000_logistics_notification_events.sql` y qué se deja a bloques posteriores.

## 1. Alcance y método

La solicitud G pide notificar a logística (dueño y empleados autorizados) siete eventos, por tres canales: in-app, push y email.

Principios del diseño:

- **Una sola tubería.** Un trigger de BD o un job de cron inserta una fila en la tabla de notificaciones. `dispatch-notifications` envía push y email a partir de esa fila. El inbox web y los textos de `packages/shared/src/copy` la muestran. No se crea un sistema paralelo.
- **Destinatarios resueltos en el servidor**, a partir del rol de logística y del permiso del empleado. Nunca se escriben a mano en el código.
- **Las transiciones de estado siguen en RPC.** Los triggers solo encolan notificaciones.
- **Sin precios ajenos.** Ningún texto de notificación incluye una tarifa que el destinatario no pueda ver. La tarifa privada del cliente y la del transportista permanecen aisladas entre sí.
- **Degradación elegante.** Si faltan las claves de push o de email, el despacho no falla y deja la fila marcada como no enviada por ese canal.

Método: se revisan cuatro piezas del código:

1. Los triggers y las funciones que encolan notificaciones.
2. Los valores del enum de tipos de notificación.
3. El despacho (`supabase/functions/dispatch-notifications`).
4. Los textos (`copy/notifications.ts` y `copy/notification-email.ts`) y el enlace profundo de cada tipo.

Cada celda de la matriz se confirma contra esas piezas antes de implementar. Las celdas que sigan marcadas como "por confirmar" al abrir el PR se resuelven leyendo el código y actualizando esta tabla en el mismo PR.

## 2. Leyenda

| Marca | Significado |
| --- | --- |
| ✅ Funciona | El evento llega al destinatario por ese canal de punta a punta. |
| 🟡 Parcial | Existe una parte (tipo, copy o canal), pero falta algo: destinatarios por permiso, enlace, plantilla o deduplicación. |
| ❌ Falta | No existe nada de ese evento para ese canal. |
| ❓ Por confirmar | Se asume lo indicado, pero debe verificarse en el código antes de implementar. |

## 3. Matriz de auditoría

Columnas por canal: **In-app** (fila en el inbox), **Push** (vía `dispatch-notifications`) y **Email** (plantilla en `notification-email`). Destinatarios: **Dueño** (dueño de la cuenta de logística) y **Empleado** (empleado con permiso de notificaciones).

| # | Evento | Quién lo origina | Canal | Dueño | Empleado autorizado | Acción propuesta |
| --- | --- | --- | --- | --- | --- | --- |
| 1 | Carga enviada por el cliente | Cliente | In-app | 🟡 ❓ | ❌ | Encolar a dueño y a empleados con permiso. |
| | | | Push | 🟡 ❓ | ❌ | Añadir tipo al ruteo de push. |
| | | | Email | ❌ | ❌ | Plantilla de email (evento relevante). |
| 2 | Cotización aceptada o rechazada | Cliente | In-app | 🟡 ❓ | ❌ | Dos variantes de copy, sin mostrar tarifa ajena. |
| | | | Push | 🟡 ❓ | ❌ | Ruteo de push. |
| | | | Email | ❌ | ❌ | Plantilla de email. |
| 3 | Oferta de transportista recibida | Transportista | In-app | 🟡 ❓ | ❌ | Copy sin la tarifa privada del cliente. |
| | | | Push | 🟡 ❓ | ❌ | Ruteo de push. |
| | | | Email | ❌ | ❌ | Opcional; decidir según volumen de ofertas. |
| 4 | Viaje confirmado | Logística / transportista | In-app | 🟡 ❓ | ❌ | Enlace a `/logistica/viajes`. |
| | | | Push | 🟡 ❓ | ❌ | Ruteo de push. |
| | | | Email | ❌ | ❌ | Plantilla de email. |
| 5 | Incidente, retraso, robo o accidente | Transportista / seguimiento | In-app | ❌ | ❌ | Nuevo tipo con severidad. |
| | | | Push | ❌ | ❌ | Push prioritario. |
| | | | Email | ❌ | ❌ | Plantilla de email. |
| 6 | Documento por vencer | Cron | In-app | ❌ | ❌ | Job de pg_cron con clave de deduplicación. |
| | | | Push | ❌ | ❌ | Ruteo de push. |
| | | | Email | ❌ | ❌ | Plantilla de email. |
| 7 | Pago vencido | Cron | In-app | ❌ | ❌ | Job de pg_cron con clave de deduplicación. |
| | | | Push | ❌ | ❌ | Ruteo de push. |
| | | | Email | ❌ | ❌ | Plantilla de email. |

Lectura general de la matriz:

- Los eventos 1 a 4 corresponden al flujo comercial que ya existe. Se asume que hay una tubería parcial para el dueño, pero no está confirmado que los empleados se resuelvan por permiso. Por eso esas celdas están en 🟡 ❓ o ❌, nunca en ✅, hasta verificarlas.
- Los eventos 5 a 7 no tienen origen automático conocido. Son los que más trabajo requieren: tipos nuevos, copy y, en 6 y 7, jobs programados.
- El canal de email es el más incompleto. Solo se añadirán plantillas a los eventos que lo justifiquen.

## 4. Reglas por evento

| Evento | In-app | Push | Email | Deduplicación |
| --- | --- | --- | --- | --- |
| Carga enviada | Sí | Sí | Sí | Una por carga enviada. |
| Cotización aceptada o rechazada | Sí | Sí | Sí | Una por cambio de estado de la cotización. |
| Oferta de transportista | Sí | Sí | No (se revisa tras el piloto) | Una por oferta. |
| Viaje confirmado | Sí | Sí | Sí | Una por viaje confirmado. |
| Incidente, retraso, robo o accidente | Sí | Sí, prioritario | Sí | Una por incidente reportado. |
| Documento por vencer | Sí | Sí | Sí | Una por documento y ventana de aviso. |
| Pago vencido | Sí | Sí | Sí | Una por pago y ventana de aviso. |

Los jobs de documentos por vencer y pagos vencidos usan una clave de deduplicación (por ejemplo, tipo, entidad y ventana) para no reenviar el aviso cada día. Deben ser idempotentes: ejecutarlos dos veces seguidas no crea filas nuevas.

## 5. Resumen de brechas de las secciones 3, 4 y 5 de la solicitud

### §3 Comunicación entre perfiles

| Punto | Estado | Comentario |
| --- | --- | --- |
| Logística recibe avisos del cliente y del transportista | 🟡 | Cubierto por los eventos 1 a 4. Falta resolver empleados por permiso. |
| Cliente y transportista reciben avisos de sus propios cambios | ❓ | Fuera del alcance de G. Se revisa en un bloque posterior. |
| Mensajería o negociación dentro de la plataforma | ❓ | No forma parte de las notificaciones. Se audita aparte. |

### §4 Seguridad

| Punto | Estado | Comentario |
| --- | --- | --- |
| Aislamiento de precios entre cliente y transportista | ❓ | Ya existe parte del aislamiento por RLS. G solo asegura que los textos no filtren tarifas. El resto se audita en su propio bloque. |
| Verificación en dos pasos | ❌ | Bloque independiente. |
| Bitácora de auditoría | ❓ | Se audita y, si hace falta, se completa en un bloque aparte. |
| Margen mínimo con aprobación del dueño | ❌ | Bloque independiente. |
| Permisos financieros por empleado | 🟡 | El permiso de notificaciones se reutiliza en G. Los permisos financieros finos se separan en otro bloque. |

### §5 Demo

| Punto | Estado | Comentario |
| --- | --- | --- |
| Flujo e2e completo (carga, cotización, aceptación, publicación, oferta, negociación, contratación, asignación, seguimiento, evidencia y margen) | 🟡 | Existe una base en `logistics.spec.ts`. G añade `logistics-notifications.spec.ts`, que sigue el flujo y comprueba las notificaciones. |
| Empleado sin permiso no ve notificaciones ni datos financieros | ❌ | Se verifica en el e2e nuevo y en pgTAP. |

## 6. Partición en bloques

Un PR corresponde a un bloque. Esta solicitud se divide así:

| Bloque | Contenido | Estado |
| --- | --- | --- |
| G (este) | Auditoría, eventos de notificación faltantes, copy, despacho, enlaces, inbox y e2e de la demo. | En curso |
| Seguimiento 1 | Aislamiento de precios entre perfiles (§3 y §4): auditoría y refuerzos. | Pendiente |
| Seguimiento 2 | Verificación en dos pasos (§4). | Pendiente |
| Seguimiento 3 | Bitácora de auditoría (§4). | Pendiente |
| Seguimiento 4 | Margen mínimo con aprobación del dueño (§4). | Pendiente |
| Seguimiento 5 | Permisos financieros por empleado (§4). | Pendiente |

## 7. Alcance del bloque G

Dentro del alcance:

- Migración con los tipos de notificación y los triggers o jobs que faltan, reutilizando la función de encolado existente.
- Textos en español para cada tipo nuevo, sin tarifas que el destinatario no pueda ver.
- Plantillas de email solo para los eventos que lo justifican.
- Ruteo de push y email en `dispatch-notifications`, con reglas por tipo.
- Enlaces profundos por tipo y revisión del inbox de logística.
- Pruebas: pgTAP, Vitest y un e2e de la demo.

Fuera del alcance (va a "Seguimiento" del PR):

- Verificación en dos pasos, bitácora de auditoría, margen mínimo y permisos financieros finos.
- Cambios en el flujo de notificaciones de cliente y transportista.
- Un sistema de notificaciones nuevo o paralelo.

## 8. Criterios de aceptación

1. Cada evento de la sección 4 crea una notificación para el dueño y para un empleado autorizado.
2. No llega a un empleado sin permiso, a un cliente ni a un transportista ajeno.
3. Los jobs de documentos por vencer y pagos vencidos son idempotentes.
4. Un usuario solo lee sus propias notificaciones (RLS).
5. Ningún texto muestra a un perfil la tarifa privada del otro.
6. Si faltan las claves de push o email, el despacho no falla.
7. Cada tabla o RPC nuevo tiene RLS y pgTAP. Se ejecutó `pnpm db:types` si cambió el esquema.
8. Lint, typecheck y test pasan, y la matriz de la sección 3 está actualizada con el estado real tras la implementación.