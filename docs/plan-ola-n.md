# Plan de la ola N (respuestas de JP del 2026-12-21)

Fuentes: WhatsApp de JP (11:32 a 14:08), sus dos tablas de camiones y sus tres peticiones en `/solicitudes` (e0661df0, 0dc53609 y df1ca502, todas del perfil Cliente). Contrastado con `main` en `9c813c5b`.

Las decisiones están en [decisiones.md](decisiones.md), "Respuestas de JP del 2026-12-21". Las condiciones de terminado son las de [plan-v1.md](plan-v1.md) §0.3.

JP avisó que durante el día manda lo que deben ver el operador y el coordinador, y comentarios de los otros perfiles. Eso no está aquí.

## 1. Decisiones que JP ya tomó

| Decisión | Respuesta de JP | Efecto |
|---|---|---|
| Margen mínimo | Desactivado, configurable desde su perfil | Ya está así: en producción vale 0 y la pantalla para cambiarlo existe. Sin trabajo |
| M-D2, avisos | Navegador, app y correo, según los permisos de cada empleado | Desbloquea M4. Para el perfil Cliente pidió que no haya avisos del navegador |
| M-D3, documentos | La Constancia en automático. El QR del INE y del RFC puede seguir manual | Desbloquea M3, solo para la Constancia |
| L-D3, cancelar viajes | Logística cancela con motivo, como permiso por empleado | Ya existe (`trips.cancel`, `logistics_cancel_trip`), hasta antes de "en tránsito". JP confirmó ese límite el 2026-12-22 |
| Año del camión | Se queda | Sin trabajo |

JP respondió M-D1 (registrar cobros y pagos desde Logística) el 2026-12-22: sí, y puede dar el permiso a sus empleados. Es el bloque M1b de [plan-cierre-logistica.md](plan-cierre-logistica.md).

## 2. Bloques

Un PR por bloque, con el gate D14. 🔒 marca los que tocan permisos o dinero.

| Bloque | Qué incluye | Depende de |
|---|---|---|
| N0 | Este plan, las decisiones de JP en `decisiones.md` y el estado de M3 y M4 en los planes que las citan (`plan-v1.md` y `plan-cierre-logistica.md`) | |
| N1 | Registro de camión: tipo de camión, tipo de unidad, tamaño en pies, capacidad en toneladas, sencillo o full, ejes del tractocamión y del remolque, año, cámara y GPS. Catálogo de configuraciones con sus límites. Web y app | N0 |
| N2 🔒 | Nueva carga del cliente: unidad, tamaño y ejes con opciones dependientes, requisitos escritos, "Notas para el gerente del transportista" (solo Logística y el gerente), precio opcional sin IVA, tiempos de carga y descarga, casetas opcionales desglosadas, valor declarado y seguro. Logística confirma la cobertura antes de salir. Propuestas N-D9 a N-D15 | N1 |
| N3 🔒 | Compatibilidad: una carga publicada solo llega a empresas con una unidad que cumpla tipo, tamaño, ejes, capacidad y peso. Lo que falta registrar no excluye: avisa. Propuestas N-D16 a N-D20 | N1, N2 |
| N4 🔒 | Quitar la publicación directa y la negociación entre cliente y transportista. Un solo botón "Enviar carga a Logística". Los ocho estados que pidió JP, con "Transportista asignado" en lugar de "Contratada" | N0 |
| N5 | Ficha del camión asignado para el cliente (tipo, tamaño, placas, empresa, operador, cámara, GPS) y leyenda "Ruta sugerida por Logística" para gerente, coordinador y operador | N1 |
| N6 | Cliente: documento vencido como "Vencido" con botón para subir otro, y avisos reducidos a los seis que listó | N0 |
| N7 🔒 | Evaluaciones de 1 a 5 con comentario opcional al terminar cada viaje: cliente a transportista, gerente a coordinador, coordinador a operador. Calificación del transportista para clientes y Logística, y control manual de Logística para dejar de publicarle cargas | N0 |
| N8 🔒 | Equipo del cliente: invitación por enlace, permisos por empleado, desactivar, historial | N0 |
| N9 🔒 | Transferir la administración de una empresa cliente a otro responsable, sin depender del correo anterior | N8 |
| N10 🔒 | Corregir una carga antes de contratar. Después de aceptar la cotización, los cambios de peso, destino, mercancía u horario vuelven a Logística. Propuestas N-D26 a N-D33 | N2, N4 |
| M3 🔒 | Constancia comprobada contra el SAT y aprobada sola | Construida y apagada. Que el SAT responda desde la región del proyecto se prueba con el modo "Solo comprobar" ([release.md](release.md) §3.10.1) |
| M4 | Avisos del navegador para Logística | Llaves VAPID (Mateo) |
| N11 | Cierre: e2e del flujo completo, documentación y Novedades | todos |

Orden: N0. Después N1, N4, N6, N7 y N8 en paralelo, coordinando las fechas de las migraciones. Luego N2 y N5, N3 y N10, N9. M3 y M4 pueden ir en cualquier momento. N11 al final.

## 3. Cuidados con las tablas de JP

1. La columna "Peso máximo" es peso bruto: camión, remolque y carga juntos. No es la capacidad de carga. Un T3-S3 de 54 t con unas 16 t de tara carga cerca de 38 t. El formulario pide la capacidad y valida que tara más capacidad no pase del límite de su configuración.
2. Los pesos y largos son los máximos de los mejores caminos (ET y A). La NOM-012 baja los límites en otros caminos. La app debe mostrarlos como referencia.
3. El alto de 2.70 m es el de la caja, no el del camión en la carretera. `vehicles.height_cm` guarda el alto total y con él se pide la ruta. El código usa 4.15 m para una caja seca. Si se guardara 2.70 ahí, la ruta podría mandar un tráiler por debajo de un puente bajo. El alto de la caja va en un campo aparte.
4. Los pesos de la tabla de JP coinciden con la tabla B-2 de la [NOM-012-SCT-2-2017](https://dof.gob.mx/nota_detalle_popup.php?codigo=5508944) para caminos ET y A. El código usa 38.5 t para cualquier combinación de cuatro ejes, que es el valor del T3-S1. El T2-S2 tiene 38 t y el rabón con remolque 37.5 t. N1 guarda la configuración y no solo el número de ejes.
5. La tabla trae diez configuraciones. Una que no esté se registra con "otra" y pasa a revisión, para no bloquear a un transportista.
6. Hoy "torton" y "rabón" están en la misma lista que "caja seca" y "plataforma" (`unit_type`). JP los quiere separados, así que N1 migra las unidades y las cargas que ya existen. En producción hay 8 unidades, ninguna con ejes registrados.

## 4. Los tres PR del pipeline

[#229](https://github.com/mateopirela/transport/pull/229), [#230](https://github.com/mateopirela/transport/pull/230) y [#231](https://github.com/mateopirela/transport/pull/231) salieron de las peticiones de JP. Los tres fallaban lint, typecheck, test, base de datos y e2e, y Greptile les dio 0/5. Se cerraron sin merge el 2026-12-21 y las ramas `pipeline/req-*` quedan como referencia. El trabajo se rehace con estos bloques.

## 5. Falta que conteste JP

La lista completa y sin repetir está en [preguntas-jp.md](preguntas-jp.md). JP contestó el 2026-12-22 que cámara y GPS los declara el transportista con dos casillas (N-D2-E1).

## 6. Estado final (2026-12-23)

Todos los bloques están en `main`: N0 a N10, M1b, M3, M4 y este cierre (N11, que incluye M5).

Dos cosas están publicadas y apagadas:

- La comprobación de la Constancia con el SAT (M3), hasta que JP apruebe el aviso a las empresas.
- Los avisos del navegador de Logística (M4), hasta que Mateo ponga las llaves VAPID.

Qué cerró N11:

- `e2e/tests/full-journey.spec.ts` recorre una carga desde que la crea un empleado del cliente hasta que Logística registra el pago al transportista.
- Cámara y GPS con casillas, en la web y en la app.
- Una empresa no oferta con una unidad que se sabe que no cumple (N-D34). El administrador de la plataforma respeta la pausa de Logística (N-D35).
- La prueba 14 de `105_logistics_available_trucks.test.sql` ya no falla por la hora en que corre.

Qué queda fuera, sin bloque asignado:

- Cambiar una carga con transportista asignado (N-D33). Espera la pregunta 2 de JP.
- Corregir un cobro o un pago mal registrado. Hecho después, en O1 (O-D1 a O-D6 de [decisiones.md](decisiones.md)).
- Que un empleado cambie su propio correo con verificación. Hecho después, en Y2 (Y2-D1 a Y2-D4 de [decisiones.md](decisiones.md)).
- Limitar qué datos de sus compañeros puede leer una cuenta por la API. Hecho después, en Y2 (Y2-D5 a Y2-D7).
- Revisar la unidad al asignarla: después de contratar se puede asignar otra que no cumple lo que pidió la carga.
- El aviso de la Constancia en la app (la web sí lo muestra).

- Que un empleado cambie su propio correo con verificación.
- Limitar qué datos de sus compañeros puede leer una cuenta por la API (nombre y teléfono).
- Revisar la unidad al asignarla. Hecho después, en Y4 (Y4-D1 a Y4-D4 de [decisiones.md](decisiones.md)).
- El aviso de la Constancia en la app. Hecho después, en Y4 (Y4-D5).
- Compilar y publicar la app con los cambios de las olas L y N.

## 7. Pasos para Mateo

1. Llevarle a JP las preguntas de [preguntas-jp.md](preguntas-jp.md). Las dos primeras detienen trabajo.
2. Generar las llaves VAPID para prender M4 ([release.md](release.md) §3.13).
3. Cuando JP apruebe el aviso, prender M3 en modo "Solo comprobar" ([release.md](release.md) §3.10.1).
4. Apple Developer: confirmar si la cuenta ya está activa. Sin eso no hay build para el iPhone de JP.
5. Redesplegar los jobs de Blaxel.
6. En enero: razón social y nombre de la app, y los términos revisados por el lado legal de JP.
