# Especificación de producto: V1

> Consolida el deck de JP, la reunión del 14 oct 2026, las respuestas de JP y Mateo del 16 oct 2026, los ajustes de la reunión del 3 dic 2026 (olas T y W, [plan-ajustes.md](plan-ajustes.md) y [plan-ola-w.md](plan-ola-w.md)) y las decisiones en [decisiones.md](decisiones.md). Las fuentes originales están en [fuentes/](fuentes/). Cómo se construye lo nuevo del 16 oct: [plan-v1.md §G](plan-v1.md).

## 1. Visión y problema

**Visión:** que cada camión tenga el mayor número posible de kilómetros productivos, con menos viajes vacíos.

**Promesa de la V1:** *conseguir el siguiente viaje antes de que el camión termine el actual.*

**Problemas que atacamos** (del deck y de la experiencia de la empresa de JP):

1. Los camiones regresan vacíos (kilómetros improductivos).
2. No se sabe cuándo termina la descarga (puede tardar de 3 a 10 días), y eso bloquea la planeación del siguiente viaje.
3. Las tarifas buscadas de último minuto no cubren los costos.
4. Hay incompatibilidad entre el camión y la mercancía.
5. Falta confianza y seguridad: no se sabe con quién se trata.
6. Las altas de proveedores son tediosas.
7. Falta coordinación logística.

**Competidor directo:** BeGo, que tiene 3 apps separadas. Nos diferenciamos con viajes de regreso, anticipación de disponibilidad, mejor UX y altas simples.

**Lanzamiento:** una sola ruta, **Monterrey ↔ Guadalajara**. El primer transportista es la empresa familiar de JP. **No hay suscripción** para ningún perfil (D24-E2) y el flete se paga fuera de la plataforma (D08-E1).

## 2. Perfiles

| Perfil | Quién es | Plataforma V1 |
|---|---|---|
| **Cliente** | Empresa que necesita mover carga | Web |
| **Gerente** (transportista) | Dueño o director de la empresa transportista: lo legal, la flota, las unidades de negocio, los coordinadores y la cobranza (D53) | App móvil y web (D06-E1) |
| **Coordinador** (transportista) | Opera una o varias unidades de negocio: busca cargas, negocia, asigna y supervisa | App móvil y web (D06-E1) |
| **Operador** | Conductor que ejecuta el viaje | App móvil (vista de operador) |
| **Hombre-camión** | Transportista independiente: una sola cuenta con los perfiles de Gerente y Operador (D13) | App móvil y web |
| **Logística** (JP, D39-E1) | Recibe las cargas de los clientes, les pone precio y negocia con los transportistas en nombre de la plataforma | Web |
| **Admin** | Equipo interno: verifica, supervisa y resuelve | Web |

- **Unidad de negocio** (grupo): conjunto de camiones y operadores de una empresa transportista, con uno o varios coordinadores asignados (D19). **Cada empresa registra las suyas** (D19-E1): el Gerente puede agregarlas al capturar los datos fiscales (opcional) y las administra en Mi Empresa. La empresa que no registra ninguna trabaja igual: la plataforma usa una unidad interna que ninguna pantalla nombra, y al registrar la primera, todo lo que tenía pasa a ella. Un camión y un operador pertenecen a una sola; un coordinador puede tener varias. "Unidad de negocio" solo aparece en **Flota** y en **Mi Empresa** (D19-E2): no hay selector en la barra ni columnas, filtros o campos de unidad de negocio en el inicio, las cargas, el historial, los viajes, la oferta, la asignación o la cobranza. Cada quien ve junto todo lo que opera (el Gerente, toda la empresa; el Coordinador, solo sus unidades) y la unidad de una oferta o de un viaje sale del camión.
- Cada empresa (cliente o transportista) pasa por **verificación** antes de operar. Mientras está "en revisión" puede completar su perfil, pero no enviar cargas ni ofertar.
- **Cómo entra cada quien:** Cliente, Gerente, Coordinador y hombre-camión, con correo y contraseña. El Operador, con **teléfono y contraseña** (D15-E1). La web y la app tienen un solo campo "Correo o teléfono". Logística no se registra: el admin le da el rol a una cuenta sin empresa, que entra con segundo factor.
- **Teléfono confirmado por SMS (D15-E4):** cuando el admin prende el ajuste, cada cuenta escribe un código que le llega por SMS antes de entrar a su panel; las que ya existen, en su siguiente ingreso. Al admin no se le pide. Mientras no haya proveedor de SMS, se confirma el correo.
- **RFC (D58, D58-E1):** solo empresas mexicanas. Al registrarse se acepta el RFC en cualquier formato y el equipo lo revisa: el admin ve "RFC por revisar" cuando no tiene el formato del SAT, no cuadra su dígito verificador o no corresponde a la persona (moral o física) que se eligió. Cada día se cargan las listas públicas del SAT (69-B y no localizados) y el admin ve si la empresa aparece; no la bloquea. Nada comprueba todavía que el RFC exista con ese nombre.
- **Dirección de la empresa (D57):** además del domicilio fiscal, dónde opera. El registro la pide, con "Igual que el domicilio fiscal"; las empresas anteriores la agregan en "Empresa" o "Mi empresa".
- **QR de la INE (D16-E4):** al subir la INE del titular o del operador se puede escanear el QR chico del reverso (con la cámara en la app, desde una foto en la web). Es opcional y le da al admin el enlace a la página del INE.
- **Alta por pasos y acceso (2026-11-12):** el registro pasa a cinco pasos con progreso, se entra por invitación desde el login y el registro, el operador suma una selfie, ningún camión ni operador viaja sin sus documentos obligatorios aprobados y vigentes, y los admins entran con segundo factor (D42–D47, D10-E1, D15-E2, D16-E3). Se construye con [plan-registro.md](plan-registro.md); lo demás de esta especificación describe lo que ya está en `main`.

## 3. Funcionalidades V1 por perfil

### Cliente (web)
- Registro de empresa: RFC y razón social, domicilio fiscal, dirección de la empresa, representante legal (cuando se requiera) y documentos (D16). Usuario con nombre, correo, **teléfono** y contraseña. La cuenta queda en revisión.
- **Enviar una carga a Logística** con un solo botón, "Enviar carga a Logística" (D39-E1, N-D4: el cliente no publica a los transportistas ni negocia con ellos), con:
  - origen y destino (autocompletado de Google)
  - ventana de recolección y ventana de entrega
  - mercancía, tipo de carga, peso y volumen
  - tipo de unidad requerida y requisitos especiales
  - precio objetivo (MXN, opcional)
- **Datos de la carga** (N2): tipo de camión, tipo de unidad, tamaño en pies, sencillo o full y ejes, con las mismas opciones que Flota (cada una deja ver solo las que le corresponden); tiempos aproximados de carga y descarga; requisitos escritos; "Notas para el gerente del transportista"; precio opcional sin IVA, con las casetas incluidas y desglosadas si las anota; valor declarado de la mercancía y requisitos del seguro. Quién lee cada dato está en N-D9 a N-D13.
- Guardar un borrador, editarlo y enviarlo después. Cancelar una carga enviada mientras no esté contratada.
- Aceptar o rechazar el precio que le manda Logística. La lista de cargas filtra por los estados del cliente y el inicio muestra los precios por aceptar.
- En las cargas que publicó directo antes de N-D4: sigue leyendo sus ofertas y termina la negociación que tenía, con chat con el coordinador. Ya no hay forma de publicar otra así.
- Cuando la carga tiene transportista: ver los **documentos compartidos** del transportista, de la unidad y del operador (solo lectura) y **dar de alta al transportista como proveedor** si lo necesita (D21).
- **Camión asignado** (N-D2, N5): cuando el transportista elige camión y operador, la carga y el viaje muestran tipo, tamaño, placas, empresa, operador, cámara y GPS. Lo que el transportista no ha registrado dice "Sin registrar". Cámara y GPS son lo que él declara. De los empleados del cliente, la ve quien tiene "Revisar viajes".
- **Evaluación del transportista** (N-D7, N7): cuando el viaje queda entregado, la carga y el viaje piden de 1 a 5 estrellas y un comentario opcional sobre la empresa, una sola vez. Los clientes ven el promedio y el número de evaluaciones de cada transportista en su viaje y en las ofertas. El formulario avisa que el Gerente del transportista lee las estrellas y el comentario, sin saber de quién son (N-D23-E1).
- Viajes activos e historial:
  - mapa en vivo
  - línea de tiempo de eventos
  - fotos de evidencia
  - documentos del viaje (D22): subir la orden de servicio y ver el CFDI con Carta Porte y la factura que sube el coordinador
  - confirmación de entrega
  - **fin estimado de descarga** y en qué se basa (estimado del operador, viajes medidos en el sitio o 4 h por defecto) (D32)
- **Tiempo típico en tu sitio** (D32): en cada carga y viaje, cuánto tardan los camiones en cargar y descargar en sus propios sitios (espera + maniobra), medido con sus viajes anteriores.
- **Compartir** una carga o el seguimiento de un viaje con un enlace público de solo lectura (D23). El seguimiento público muestra el mismo fin estimado de descarga que ve el cliente, solo la hora: sin decir en cuántos viajes se basa.
- **Documentos de la empresa:** uno que pasó su vigencia se ve como **Vencido**, nunca como rechazado, con el botón "Subir documento nuevo". Uno aprobado se puede renovar desde 30 días antes. Los vencidos, regresados o por vencer salen también en "Requiere tu atención" del inicio.
- Reportar incidencias.
- **Equipo** (N-D8, N8): el administrador principal de la empresa invita empleados con un enlace que vence en 7 días y sirve una vez, y elige qué puede hacer cada uno. El empleado solo escribe su correo y una contraseña. Cada quien ve en el menú lo que sus permisos abren. El principal puede cambiar los permisos, desactivar y reactivar, y lee un historial con los cambios del equipo y con quién envió, aceptó, rechazó o canceló cargas. La lista de permisos está en [decisiones.md](decisiones.md) y falta que JP la confirme.
- **Transferir la administración** (N-D8, N9): el administrador principal la pasa a un empleado activo desde Equipo, con su contraseña, y se queda como empleado. Si se fue o perdió su acceso, el principal de Logística (en Directorio) o el administrador de la plataforma (en Empresas) nombra al nuevo responsable después de comprobar quién es y que representa a la empresa, y escribe el motivo. En ese caso el anterior pierde el acceso. La empresa conserva sus cargas, viajes y documentos.
- **Cómo avanza una carga** (D39, D39-E1, N-D4): toda carga del cliente se envía a Logística (la atiende Logística o el administrador), con un precio objetivo opcional ("Por cotizar" si se deja vacío). Logística le envía **su precio**; cuando el cliente lo acepta, la carga se publica a los transportistas y Logística negocia con ellos. El cliente no ve las ofertas: ve su precio, cuando hay transportista asignado y el viaje como cualquier otro. Nunca ve la tarifa del transportista.
- **Corregir una carga** (N10, N-D26 a N-D33): el cliente la edita mientras no tenga transportista asignado. Si ya tenía precio y cambia la ruta, las fechas, la mercancía, el peso, la unidad, los requisitos o el seguro, ese precio deja de valer, las ofertas pendientes se cierran y Logística la cotiza de nuevo. La pantalla le pregunta antes de guardar. Las casetas y las notas para el gerente no cambian el precio. Logística lee qué cambió, de qué valor a cuál, quién y cuándo.
- **Estados que ve el cliente** en sus cargas y viajes (N-D5), en este orden. Los estados internos, y lo que leen los transportistas y Logística, no cambian:

  | Estado | Cuándo |
  | --- | --- |
  | Borrador | La guardó y no la ha enviado |
  | Enviada a Logística | Espera su precio |
  | Esperando aprobación de cotización | Tiene precio y falta que el cliente lo acepte |
  | Buscando transportista | Aceptó el precio (o es una carga directa anterior, publicada o en negociación) |
  | Transportista asignado | Hay viaje y la unidad no ha salido |
  | En viaje | Desde que la unidad sale a recolección hasta que termina la descarga |
  | Entregada | El operador entregó, aunque falte la confirmación del cliente |
  | Cancelada | Se canceló la carga o su viaje |

  Dos casos no caben en los ocho y conservan su nombre: **Precio rechazado** (Logística la vuelve a cotizar) y **Vencida** (pasó su recolección sin transportista).

### Gerente (app y web)
- Registro de la empresa: RFC y razón social, Constancia de Situación Fiscal, representante legal (nombre e identificación), domicilio fiscal y dirección de la empresa; en el mismo formulario puede agregar sus **unidades de negocio** (opcional, D19-E1: "Puedes hacerlo después en Mi Empresa"). Usuario con nombre, correo, teléfono y contraseña.
- **Flota** (D52), en la web y en la app: los **camiones** ("Unidades"), los **operadores** y los **coordinadores** de la empresa, con un filtro por unidad de negocio cuando la empresa registró alguna. Desde ahí invita operadores y coordinadores (para invitar a un coordinador hace falta una unidad de negocio registrada).
- **Mi empresa**:
  - unidades de negocio: crear, renombrar y archivar
  - coordinadores: invitar por enlace, asignarlos a una o varias unidades de negocio, moverlos o darlos de baja
  - camiones: alta con placas, tipo de camión (quinta rueda, tórton, rabón, camioneta 3.5 t u otro), tipo de unidad (caja seca, plataforma, pipa, tolva…), tamaño en pies, capacidad máxima en toneladas, sencillo o full, ejes totales por configuración de la NOM-012 (deciden la tarifa de casetas, D31), año, si cuenta con cámara y con GPS (dos casillas que marca el transportista; Logística no lo comprueba, N-D2-E1), medidas reales opcionales (alto, ancho, largo, peso vacío y peso bruto máximo; la ruta para camión las usa y lo que falte sale de lo típico del tipo) y documentos (tarjeta de circulación, permisos, seguro vigente); editarlos, moverlos de unidad de negocio o darlos de baja
  - operadores: invitar por enlace, moverlos de unidad de negocio, restablecerles el acceso o darlos de baja
  - las bajas nunca rompen un viaje activo (se bloquean mientras haya uno)
- Supervisar **todos** los viajes de la empresa, juntos (sin filtro por unidad de negocio, D19-E2).
- Todo lo que hace un coordinador, en cualquier unidad de negocio.
- **Cobranza** (D53): lo que Fulmis le debe y le ha pagado por cada viaje, su CFDI a Fulmis y el pago rápido. Solo el Gerente (y el hombre-camión): el Coordinador no la ve en el menú ni en el inicio, y Postgres tampoco se la entrega.
- "**Historial**" (D54) es el nombre de la lista de las ofertas de la empresa (antes "Negociaciones"), en la web y en la app.

### Coordinador (app y web)
- Registro por enlace del Gerente: nombre, correo, teléfono y contraseña. No vuelve a registrar la empresa.
- Ve y opera solo **sus unidades de negocio**: sus camiones, operadores, negociaciones y viajes, todos juntos y sin selector (D19-E2). En Flota ve los camiones y los operadores de sus unidades; no ve la lista de coordinadores ni **Cobranza** (D53).
- Disponibilidad de sus unidades (dónde y desde cuándo queda libre cada una) y rutas habituales de la empresa.
- **Cargas recomendadas**, incluido el modo **viaje de regreso**, y notificaciones de cargas nuevas cercanas a sus camiones disponibles y compatibles.
- Búsqueda y filtro de cargas, con detalle de la carga (mapa y distancia en vacío).
- **"Ruta sugerida por Logística"** (N5, petición e0661df0): leyenda en los mapas que muestran la ruta de la plataforma al Gerente, al Coordinador y al Operador, en la web y en la app, con el aviso de que no garantiza que todas las carreteras sean aptas para el camión. No aparece si todavía no hay ruta. La confirmación del operador y la alerta de desvío siguen igual (D31-E1, D31-E2).
- **Evaluaciones** (N-D7, N7): al entregar, el Gerente evalúa al coordinador del viaje y el coordinador al operador, en la web y en la app. En "Evaluaciones" el Gerente ve primero la calificación de su empresa: el promedio y lo que escribieron los clientes, con el mes y sin decir qué cliente ni qué viaje (N-D23-E1). Debajo ve las de todo su equipo, y el Coordinador las suyas y las de sus operadores. Cada operador ve solo las suyas en "Mis evaluaciones" de la app. Si nadie coordinó el viaje, el Gerente evalúa al operador.
- **Ruta asignada** de cada carga (D31, D31-E1): la ruta es **obligatoria**, no una sugerencia. El detalle de la carga y el del viaje muestran un **mapa real** (Google Maps en la web; en Android, Amazon Location; en iOS, Google Maps o Apple Maps) con el trazo de esa ruta, sus tramos ("Cuota" o "Libre") y kilómetros, y la etiqueta "Ruta obligatoria". El trazo lo pide el servidor: a HERE en modo camión, con las medidas, el peso y los ejes de la unidad (D31-E3); sin esa llave, a Google Routes; y sin ninguna, el mapa con calles solo marca los puntos (D31-E5) y el dibujo sin calles los une con líneas rectas ("Trazo aproximado"). Solo el de HERE dice "Ruta para camión", con las medidas registradas en Flota o, si faltan, las típicas del tipo de unidad, y trae sus casetas por ejes junto a las del catálogo; los otros dos avisan que no consideran restricciones para camión. Sin llave de mapas, cada pantalla muestra su alternativa (diagrama o vista esquemática). Al asignar el viaje, la ruta queda **guardada en el viaje**. Si ningún corredor del catálogo cubre el recorrido (D31-E4), la ruta es la carretera de la recolección a la entrega que dibuja el proveedor, con sus kilómetros y casetas; antes de asignar, el detalle de la carga muestra la ruta por carretera estimada para el tipo de unidad y el peso que pide la carga (D31-E5), y mientras no hay trazo, el viaje dice que todavía no está disponible. Con corredor, es el camino del catálogo por donde hay que ir, con las **casetas estimadas** para la clase del camión (por número de ejes) con su fuente y fecha, y los **avisos de tramos inseguros** a la hora en que pasaría el camión. Las recomendaciones muestran "Casetas ~$X" y el aviso, y puntúan el precio sin casetas. Lo que no tiene fuente dice "Sin dato".
- En sus rutas habituales, **tramos preferidos y tramos a evitar**: la ruta asignada los respeta.
- **Tiempos de espera** (D32), medidos con los eventos de los viajes: "Espera típica en descarga" en los viajes de regreso (y la hora en que la unidad queda libre los usa), "Espera típica al cargar" en la ruta asignada de la carga y el **fin estimado de descarga** de cada viaje. Con menos de 5 viajes medidos se usan 4 h y se dice; las estadísticas con viajes de otras empresas solo se muestran si vienen de al menos 2.
- **Carga de regreso** (D40): cuando el operador marca la llegada a descarga, o su ubicación queda a 50 km o menos del destino (lo que pase primero, una vez por viaje), la plataforma busca las cargas compatibles a 150 km o menos del destino para cuando la unidad queda libre (fin estimado de descarga). Si hay al menos una, avisa al Gerente y a los coordinadores de la unidad de negocio ("3 cargas cerca de Guadalajara para cuando la unidad CS53-01 quede libre"); nunca al operador. El viaje en curso muestra "Para el regreso" con las 3 mejores. Si la unidad ya tiene su siguiente viaje, no se avisa. Son las mismas recomendaciones por reglas (B08), no IA.
- Ofertar y contraofertar (precio y disponibilidad). Al elegir la unidad solo aparecen las suyas que pueden llevar la carga; una a la que le falta un dato sí aparece (N-D34).
- Confirmar camión y operador del viaje ganado (la unidad de negocio del viaje es la del camión: nadie la elige). Una unidad que no cumple con lo que pidió la carga aparece con el motivo y no se puede asignar (Y4-D1); ver si el cliente ya lo dio de alta como proveedor y si el operador ya **confirmó la ruta**.
- **Enlace para el operador** (D29): cuando el viaje ya tiene operador asignado, y mientras esté en curso, le manda un enlace que abre ese viaje en la app de su teléfono. En la app, con la hoja de compartir del sistema; en la web, "Enviar por WhatsApp" (al teléfono del operador), "Enviar por SMS", "Copiar enlace" y "Revocar". El enlace solo abre con la sesión del operador asignado y vence al cambiar de operador, al cerrar o cancelar el viaje, o a los 30 días. La notificación de viaje asignado sigue.
- Subir los documentos del viaje (D22): orden de servicio, CFDI con Carta Porte y factura.
- **Compartir** una carga por enlace con operadores u otros coordinadores de la empresa (D23).
- Monitorear viajes activos en el mapa y consultar el historial.
- **Chat interno del viaje** con el operador (D28): en el detalle del viaje, el chat tiene dos pestañas, "Cliente" e "Interno". El cliente nunca ve el interno. En el inicio de la app, la tarjeta "Mensajes de operadores (n)" con los viajes que tienen mensajes sin leer; en la web, un distintivo de no leídos en la lista de viajes.
- Cuando un viaje que ya salió se cancela: confirmar dónde quedó el camión y **liberarlo** (D20).
- Invitar operadores a sus unidades de negocio y restablecerles el acceso.

### Operador (app móvil)
- Registro por enlace: nombre, teléfono y contraseña; correo opcional; identificación oficial y licencia de conducir vigente y adecuada al vehículo.
- Notificación de viaje asignado y pantalla del viaje: origen, destino, ruta, instrucciones, contactos y documentos del viaje.
- **Ruta obligatoria** (D31-E1): ve la "Ruta asignada" en el mapa, con sus tramos, y antes de salir la revisa y confirma ("Seguiré la ruta asignada"); sin esa confirmación no puede registrar la salida. "Abrir en Google Maps" abre la navegación con los puntos intermedios del corredor y "Abrir en Waze", solo con el destino; ninguno considera restricciones para camión, y la pantalla lo dice. En un viaje sin corredor en el catálogo la ruta es la carretera que dibuja el proveedor, y Google Maps pasa por puntos de ese trazo (D31-E4). Si el trazo todavía no está, la pantalla lo dice y puede salir sin confirmar.
- **Alerta de desvío** (D31-E2): si el camión sale de la ruta asignada, y cuando vuelve, se avisa al operador, al Gerente y a los coordinadores de la unidad; al cliente no. No bloquea el viaje.
- **Viaje por enlace** (D29): el enlace que le manda su coordinador (`https://<sitio>/viaje/<token>` o `transport://viaje/<token>`) abre la app en su viaje; sin sesión, le pide entrar con su teléfono y contraseña y después lo abre. Si no es el viaje en curso, lo ve como "Siguiente viaje" en solo lectura. Un enlace vencido, revocado o de otro operador dice "Este enlace ya no está disponible. Pide uno nuevo a tu coordinador." La página web del enlace no muestra datos del viaje: solo "Abrir en la app" y, si están configuradas, las tiendas.
- Botones de estado:
  - salida
  - llegada a recolección
  - inicio y fin de carga
  - en tránsito
  - llegada a destino
  - inicio de descarga, con **hora estimada de fin de descarga** (la sugerida sale de la descarga típica del sitio, D32; si no hay suficientes viajes medidos, 4 h)
  - fin de descarga
- **Ubicación compartida en segundo plano**, con consentimiento explícito y solo durante viajes activos. La app le pide activar la **ubicación precisa** y el permiso **"Siempre"** (D17).
- **Foto de la carga** (D59): la primera foto de la recolección la toma con la cámara al recibir la carga, con hora y ubicación; sin ubicación, la app no abre la cámara.
- Evidencia de recolección y evidencia firmada de entrega (fotos con hora y ubicación, y quién recibe). Funciona sin señal y sube después.
- Reportar incidencias (con fotos).
- **"Reportar al coordinador"** (D28): el botón principal de su viaje abre el chat interno con su coordinador (y el Gerente), con mensajes rápidos ("Ya llegué a cargar", "Ya llegué a descargar", "Voy con retraso", "Estoy esperando turno", "Tengo un problema en carretera", "Todo en orden"), "Enviar foto" y "Enviar mi ubicación". Avisa por push. Sigue abierto si el viaje se cancela o termina (D20-E1).
- **Barra en tránsito** (Y3): desde que sale con la carga hasta que la entrega, una barra fija al pie de su viaje reúne "Documentos", "Chat" (con su coordinador) y "Finalizar viaje". Si todavía no puede finalizar, le dice qué falta y lo lleva ahí.
- El operador **no ve el chat con el cliente** (D28): habla con su coordinador y el coordinador con el cliente.

### Hombre-camión (app y web)
- En el registro elige "Hombre camión": una sola cuenta crea la empresa, su perfil de Gerente y su perfil de Operador (D13).
- Mientras trabaje solo, la app y la web le ocultan el chat interno del viaje, que sería consigo mismo; sigue en el chat con el cliente (D13-E1, D28).
- Sube sus documentos fiscales, personales (identificación y licencia) y del camión.
- Hace todo lo del Gerente y del Operador: buscar cargas, ofertar, aceptar viajes, compartir ubicación y subir evidencias. Como Gerente, lleva su propia Cobranza (D53). No paga suscripción (D24-E2).

### Logística (web)
Logística es el centro de operaciones de la plataforma: siete pestañas en `/logistica` (ver [plan-logistica.md](plan-logistica.md); lo que falta confirmar con JP está en [preguntas-jp.md](preguntas-jp.md)). Entra con segundo factor.
- **Inicio:** el tablero con lo que espera acción (por cotizar, ofertas por responder, cargas urgentes, viajes en curso y con retraso, incidencias abiertas) y, solo para el principal, los pagos por autorizar y los mosaicos de ingresos y margen del mes.
- **Cobertura del seguro** (N-D14): en el detalle del viaje, el valor declarado, los requisitos del cliente y la póliza vigente. El principal, o un empleado con "Confirmar la cobertura del seguro", la confirma antes de la salida. Mientras no lo haga, el operador no puede marcar la salida.
- **Cargas:** las cargas que envían los clientes, por etapa y con filtros (cliente, ruta, fecha, responsable). Les pone el **precio al cliente** y la **tarifa al transportista**; cuando el cliente acepta su precio, la carga se publica con la tarifa. Responde las ofertas en nombre de Transport (aceptar, rechazar o contraofertar, nunca por encima del precio al cliente), sin chat, con un margen mínimo: por debajo, la oferta espera la aprobación del principal. Puede asignar un responsable, cancelar con motivo y ver los camiones disponibles.
- **Viajes:** lista, mapa general y detalle de cada viaje (transportista, unidad y operador, línea de tiempo, evidencias, documentos, incidencias y lista de cierre), el seguimiento de incidencias, la lectura del chat del viaje contratado (con aviso a los participantes), escribir mientras hay una incidencia abierta y cancelar antes de "en tránsito".
- **Directorio:** clientes y transportistas con su ficha, flota y cumplimiento; verificación manual de documentos y empresas; invitaciones por enlace.
- **Evaluaciones y publicación** (N-D7, N-D21, N7): el Directorio muestra las estrellas de cada transportista y su ficha, los comentarios de los clientes. Junto a ellas, Logística detiene o reanuda la publicación de cargas a ese transportista, con un motivo que queda en el historial. También se detiene sola cuando el promedio baja del mínimo que JP pone en Equipo (N-D21-E1). Sus viajes y negociaciones abiertas no cambian.
- **Finanzas (el principal y los empleados a los que se la abra):** panel, **cobros y pagos** (lo que falta por cobrar a clientes y por pagar a transportistas, con el formulario para registrar cada SPEI, y la lista de lo registrado con quién lo registró), **pagos por autorizar** (las solicitudes de pago rápido de los transportistas, con lo que recibe cada uno, la tarifa, el vencimiento y la exposición contra su tope: aprueba, o rechaza con un motivo que el transportista lee; una solicitud con el CFDI sin validar no se aprueba; abajo, lo ya autorizado que falta enviar), gastos y costos fijos, presupuesto, rentabilidad por viaje (ingreso, costo del transportista, gastos del viaje y margen), reportes, Excel y las mismas tablas en CSV para Google Sheets. El panel dice cuánto debe cada cliente y cuánto se le debe a cada transportista, con lo vencido y lo retenido (Y1). Cuando un transportista pide pago rápido, el aviso y el mosaico de Inicio le llegan a quien los autoriza. El principal da por separado ver, registrar cobros y pagos, editar gastos y presupuesto, y autorizar pagos rápidos. El admin también puede registrar pagos.
- **Equipo (solo el principal):** invita a sus empleados, elige qué pestañas ve cada uno y qué puede hacer en cada una (Equipo nunca se comparte), fija sus límites y su margen mínimo, ve su historial y los desactiva (pierden el acceso al instante).
- **Notificaciones:** cada quien recibe y ve solo los avisos de lo que puede ver.
- **Un empleado ve solo las pestañas de sus permisos.** El margen (precio al cliente menos tarifa) es una cifra de la plataforma: solo el principal la ve, y un empleado únicamente si el principal le da `margin.view` (apagado por defecto). La matriz completa de qué ve cada quien está en [plan-logistica.md](plan-logistica.md) §1.2 y se prueba en `supabase/seed-tests/security_matrix.test.sql` y en `e2e/tests/logistics-demo.spec.ts`.
- No ve cargas directas, documentos de empresas fuera del Directorio, usuarios, ajustes ni la bitácora del admin.

### Admin (web)
- Cola de verificación de empresas, documentos, unidades y operadores: aprobar o rechazar con motivo. En una INE, "Abrir en el INE" si trae su QR; en una empresa, lo que dicen de su RFC las listas del SAT.
- Usuarios: buscar, suspender, reactivar y dar o quitar el rol de Logística.
- Ajustes: prender o apagar la confirmación del teléfono por SMS.
- Supervisión de cargas y viajes, con asignación manual.
- Incidencias: seguimiento y resolución.
- Estadísticas básicas: cargas publicadas, ofertas, viajes, viajes de regreso logrados y km en vacío.
- Bitácora de auditoría de acciones administrativas.
- **Cargas intermediadas** (D39, `/admin/intermediadas`), igual que Logística: fija el **precio al cliente** y la **tarifa al transportista** (menor o igual); una vez que el cliente acepta su precio, solo cambia la tarifa. Responde las ofertas de los transportistas **en nombre de Transport** (aceptar, rechazar o contraofertar, nunca por encima del precio al cliente). En el libro del flete, la carga intermediada no cobra comisión y su **margen** (precio al cliente − precio acordado con el transportista) solo lo ve el admin. No puede abrir una negociación nueva con un transportista al que Logística le detuvo la publicación (N-D35).
- **Carreteras** (D31): tramos, casetas por clase de camión, inseguridad por tramo y franja horaria, y corredores; cada dato con su fuente y fecha, y la marca "estimado" o "verificado". "Casetas por revisar" lista las rutas cuyo total del catálogo difiere mucho del de HERE (D31-E3). Los cambios quedan en la bitácora.

### Transversal
- Notificaciones push (móvil) y por email (web) cuando hay:
  - una carga nueva compatible (al coordinador de la unidad de negocio con el camión compatible, y al Gerente)
  - una oferta o contraoferta
  - una aceptación
  - una asignación (al operador)
  - un cambio de estado del viaje
  - un documento del viaje nuevo, o documentos compartidos
  - una unidad pendiente de liberar
  - un documento aprobado, rechazado o por vencer
  - un mensaje del chat interno del viaje (solo push y bandeja, nunca correo; los mensajes seguidos se agrupan en un aviso, D28)
  - un mensaje del chat del viaje o de la negociación entre cliente y transportista (al Gerente y a los coordinadores de la unidad de negocio, nunca al operador; solo push y bandeja, nunca correo; agrupados como los del chat interno)
- **El cliente recibe menos avisos** (N-D6), en la bandeja y por correo: su cotización nueva o modificada, el transportista asignado, la asignación, la salida, la entrega y la cancelación de su viaje, los retrasos e incidencias (lo que escribe Logística sobre una llega solo a la bandeja, como todo mensaje de chat), y los documentos por corregir o renovar, incluido el seguro que le falta a un viaje. También la decisión sobre su cuenta. No se le avisa de pagos, de documentos aprobados o compartidos, de los demás pasos del viaje ni de los mensajes del transportista.
- Alertas de **documentos por vencer** (licencias, seguros y demás documentos con vigencia).
- Aviso de privacidad (LFPDPPP) y términos, con consentimiento de ubicación registrado.

### Flujo principal (D19–D22)

1. El **cliente** registra una carga (origen, destino, fecha y mercancía) y la envía a Logística, que le pone precio; al aceptarlo, la carga se publica a los transportistas (D39-E1, N-D4).
2. El **coordinador** ve las cargas, o recibe una notificación de una carga cercana a un camión disponible y compatible de su unidad de negocio.
3. El coordinador **oferta** precio y disponibilidad (con el camión que propone).
4. Transport (Logística) responde las ofertas y **elige** una, nunca por encima del precio del cliente. Se crea el viaje y el cliente recibe el aviso.
5. La plataforma **comparte automáticamente** al cliente los documentos aprobados de la empresa transportista; al asignar, también los de la unidad y el operador (D21).
6. Si el cliente lo necesita, **da de alta** al transportista como proveedor (D21).
7. El coordinador **confirma camión y operador**.
8. El coordinador **sube la documentación del viaje** (orden de servicio y CFDI con Carta Porte; D22). El cliente también puede subir la orden de servicio.
9. El **operador** recibe la notificación, ejecuta el viaje, comparte ubicación y sube la evidencia de recolección y la evidencia firmada de entrega.
10. El cliente confirma la entrega y el coordinador **sube la factura** para cobrar (el cobro del flete es fuera de la plataforma, D08-E1).

**Cancelación de un viaje que ya salió (D20):** se registra con motivo; la unidad queda "No disponible: pendiente de liberar"; el coordinador confirma la ubicación actual y la libera; la unidad vuelve a tener disponibilidad ahí y la app le recomienda cargas cercanas.

## 4. Fuera de la V1

Hardware propio, pago del flete dentro de la plataforma y comisiones, emisión o validación de Carta Porte, predicción de disponibilidad con IA, comparación de fotos con IA, inglés e integración con GPS de terceros o de flotas (D17). Tampoco hay convenio con el INE (leer los QR cifrados o consultar datos), consulta de existencia del RFC con un servicio de pago ni navegación paso a paso para camión dentro de la app. **No hay suscripción** (D24-E2): nadie paga por usar la plataforma y nada se bloquea por eso; las tablas y las funciones de Stripe de D30 siguen en el backend, apagadas ([release.md §3.8](release.md)). Los datos de la V1 (eventos con hora y fotos con metadatos) se guardan pensando en las funciones de IA.

## 5. Indicadores de éxito del piloto (MTY ↔ GDL)

- Viajes de regreso conseguidos por la plataforma (la meta del deck son los primeros 5)
- Km en vacío evitados por viaje
- Tiempo desde que se publica una carga hasta la primera oferta
- Tiempo desde que se publica hasta que se contrata
- Tiempo de alta de un transportista (registro → aprobado)
- Precisión del fin estimado de descarga frente al real (sirve de base para la futura predicción)

## 6. Permisos por perfil

✅ puede · 🔸 solo en sus unidades de negocio · 👁 solo lectura · — no

La columna Cliente es la del administrador principal de la empresa; sus empleados hacen solo lo que él les permite (N8).

Logística no está en la tabla: solo cotiza y negocia las cargas que envían los clientes y ve el estado de sus viajes (§3).

| Acción | Cliente | Gerente | Coordinador | Operador | Admin |
|---|---|---|---|---|---|
| Registrar y editar la empresa y sus documentos | ✅ (la suya) | ✅ (la suya) | 👁 | — | ✅ |
| Crear, renombrar y archivar unidades de negocio | — | ✅ | — | — | — |
| Invitar coordinadores, verlos en Flota y asignarlos a unidades de negocio (D52) | — | ✅ | — | — | — |
| Alta, edición, cambio de unidad de negocio y baja de camiones | — | ✅ | 🔸 editar datos operativos y documentos | — | — |
| Invitar operadores, restablecerles el acceso | — | ✅ | 🔸 | — | — |
| Cambiar de unidad de negocio o dar de baja operadores | — | ✅ | — | — | — |
| Disponibilidad de camiones | — | ✅ | 🔸 | — | — |
| Ver cargas publicadas, recomendaciones | — | ✅ | 🔸 (con sus camiones) | — | ✅ |
| Enviar cargas a Logística y aceptar su precio (D39-E1) | ✅ | — | — | — | — |
| Cotizar las cargas enviadas y responder sus ofertas (D39-E1) | — | — | — | — | ✅ |
| Ofertar, contraofertar y chatear en negociaciones (sin chat en las intermediadas) | 🔸 (solo cargas directas anteriores a N-D4) | ✅ | 🔸 | — | 👁 |
| Chat del viaje con el cliente | ✅ | ✅ | 🔸 | — | 👁 |
| Chat interno del viaje (D28) | — | ✅ | 🔸 | ✅ (su viaje actual) | 👁 |
| Asignar camión y operador | — | ✅ | 🔸 | — | ✅ |
| Ver viajes | ✅ (los suyos) | ✅ (todos) | 🔸 | ✅ (el asignado) | ✅ |
| Subir documentos del viaje | ✅ orden de servicio | ✅ | 🔸 | 👁 | 👁 |
| Registrar estados, ubicación y evidencia | — | — (sí como hombre-camión) | — | ✅ (su viaje) | — |
| Cancelar un viaje | ✅ (hasta la recolección) | ✅ | 🔸 | — | ✅ |
| Liberar una unidad pendiente | — | ✅ | 🔸 | — | ✅ |
| Ver documentos compartidos del transportista | ✅ (de sus viajes) | — | — | — | ✅ |
| Dar de alta a un transportista como proveedor | ✅ | — | — | — | 👁 |
| Compartir por enlace | ✅ carga y seguimiento (público) | ✅ carga (interno) | 🔸 carga (interno) | — | — |
| Enviar el viaje al operador por enlace (D29) | — | ✅ | 🔸 | ✅ abrirlo (su viaje) | — |
| Marcar tramos preferidos o a evitar en las rutas habituales (D31) | — | ✅ | ✅ (rutas de la empresa) | — | 👁 |
| Editar el catálogo de carreteras: tramos, casetas, inseguridad y corredores (D31) | — | — | — | — | ✅ |
| Ver Cobranza: lo que Fulmis debe y pagó, subir el CFDI a Fulmis y pedir pago rápido (D53) | — | ✅ | — | — | 👁 (en "Flete") |
| Ver la ruta asignada del viaje (D31-E1) | — | ✅ | 🔸 | ✅ (su viaje; la confirma antes de salir) | ✅ |
| Evaluar al terminar un viaje (N7) | ✅ al transportista | ✅ al coordinador (al operador si nadie coordinó) | 🔸 al operador | — | — |
| Constancia aprobada sola al coincidir con el SAT (M3, apagada) | 👁 aviso al subirla | 👁 aviso al subirla | — | — | ✅ el interruptor; Logística la puede regresar a revisión |
| Ver evaluaciones (N7) | 👁 estrellas de los transportistas | 👁 su empresa, coordinadores y operadores | 🔸 las suyas y las de sus operadores | 👁 las suyas | — |

## 7. Glosario

- **Carga:** necesidad de transporte de un cliente. Transport le pone precio y la publica a los transportistas.
- **Logística:** quien recibe y cotiza las cargas de los clientes y negocia con los transportistas en nombre de Transport (D39-E1).
- **Negociación:** conversación entre Transport (o el cliente, en una carga directa) y un transportista (una unidad de negocio) sobre una carga. Contiene ofertas y chat. La lista de las negociaciones de un transportista se llama "Historial" (D54).
- **Oferta:** propuesta de precio y condiciones de una de las partes.
- **Viaje:** carga contratada y en ejecución, con unidad y operador asignados.
- **Unidad** (o camión): tractocamión, camión unitario o remolque de la flota.
- **Unidad de negocio** (grupo): conjunto de camiones y operadores de una empresa transportista que opera uno o varios coordinadores. Las registra cada empresa (D19-E1).
- **Ruta asignada:** el corredor del catálogo de carreteras que la plataforma guarda en el viaje al asignarlo o, si no hay corredor, la carretera entre la recolección y la entrega (D31-E4). Es obligatoria: el operador la confirma antes de salir (D31-E1).
- **Cobranza:** lo que Fulmis le debe y le ha pagado a un transportista por sus viajes. Solo la ve el Gerente (D53).
- **Disponibilidad:** momento y lugar en que una unidad queda libre.
- **Pendiente de liberar:** estado de una unidad cuyo viaje se canceló después de salir; vuelve a estar disponible cuando el coordinador confirma dónde quedó.
- **Proveedor aprobado:** transportista que un cliente dio de alta como proveedor.
- **Enlace compartido:** enlace con token para ver una carga o un seguimiento sin ser parte del viaje.
- **Km en vacío:** distancia que recorre la unidad sin carga para llegar a la recolección.
- **Viaje de regreso:** carga que sale cerca del destino del viaje actual, en sentido de regreso.
