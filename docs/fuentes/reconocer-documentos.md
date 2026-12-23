# Cómo reconocer una INE o una Constancia de Situación Fiscal falsa

Guía corta para quien revisa documentos en Admin → Verificación. Salió de una solicitud de JP del 2026-12-10 (X1). Resume dos fuentes oficiales; no sustituye leerlas:

- INE, "Conoce tu credencial para votar": https://www.ine.mx/conoce-tu-credencial-para-votar/
- SAT, Anexo 1 de la RMF 2026, primera modificación (DOF 17-07-2026), apartado B.1 "Constancia de Situación Fiscal", página 18: https://sat.gob.mx/minisitio/NormatividadRMFyRGCE/documentos2026/rmf/anexos/Primera-Modificacion-Anexo-1-DOF-17072026.pdf

La revisión es manual (D10-E1), con una excepción que se prende aparte: la constancia que el servidor comprueba con el SAT puede aprobarse sola (M3, M-D3; [release.md](../release.md) §3.10.1). El panel muestra "Señales de autenticidad" junto a cada INE y cada constancia pendiente: revisa la forma y la coherencia de los datos que copias del archivo. No consulta al INE ni al SAT y no aprueba ni rechaza nada. Un documento falso bien hecho puede pasar todas las señales; uno con una señal roja casi siempre merece pedir otro.

## INE

### Lo que se ve en la credencial

Según la página del INE, la credencial actual trae, entre otras cosas:

- Al frente: microtexto (se lee con una lupa de 10x o más), las siglas INE de fondo en varios tamaños, una foto fantasma (una copia más chica y tenue de la foto), una imagen latente que aparece al inclinarla, un relieve con las siglas y la urna que se siente al tacto, y un elemento holográfico que cambia de color al girarlo 90°.
- Al reverso: el logo del INE cambia de color al frotarlo, otra copia chica de la foto, líneas en relieve con los escudos de los estados y la zona de lectura mecánica (los renglones de letras, números y `<`).
- Bajo luz ultravioleta: datos del titular y la foto del reverso en tinta que brilla en rojo.
- Códigos: QR de alta densidad que solo lee la app "Valida INE-QR" del INE y, en el reverso, el QR chico que abre una página del INE. Ese es el que se escanea al subir la INE (D16-E4) y el que el panel abre con "Abrir en el INE".

En una foto o un PDF no se pueden revisar el relieve, el holograma ni la tinta UV. Lo que sí se nota en una imagen: tipografía distinta entre campos, texto que no está alineado con el resto, una foto pegada con bordes marcados, la foto fantasma distinta de la principal y datos del frente que no cuadran con los del reverso.

### Lo que revisa el panel

Copias los datos de la credencial en el panel. No se guardan.

- Clave de elector: 18 caracteres. 6 letras del nombre, la fecha de nacimiento (AAMMDD), 2 dígitos del estado de nacimiento, el sexo (H o M) y 3 dígitos.
- CURP: 18 caracteres con la fecha de nacimiento, el sexo y el estado, y un último dígito verificador que se calcula con los demás. Si no cuadra, la CURP está mal copiada o inventada.
- CIC: 9 dígitos (en el reverso, después de IDMEX, en las credenciales recientes).
- OCR o identificador del ciudadano: 13 dígitos el OCR de las credenciales anteriores, 9 el identificador de las recientes.
- Vigencia: el año en que vence, o el rango impreso (por ejemplo 2024-2034). Una credencial vencida no sirve como identificación.
- Coherencia entre la CURP y la clave de elector: deben tener la misma fecha de nacimiento, el mismo sexo y el mismo estado de nacimiento. Que no coincidan es la señal más clara de una credencial armada con datos de dos personas.

## Constancia de Situación Fiscal

### Cómo es la oficial

El formato del Anexo 1 (personas morales en la página 18, personas físicas en la siguiente) tiene:

- Arriba, la franja de gob.mx con "Secretaría de Hacienda y Crédito Público / Servicio de Administración Tributaria".
- A la izquierda, el recuadro "Cédula de Identificación Fiscal" con los logos de Hacienda y del SAT, el QR, el RFC, el nombre o razón social y el idCIF.
- A la derecha, "Constancia de Situación Fiscal", el lugar y la fecha de emisión y un código de barras.
- "Datos de Identificación del Contribuyente": RFC, denominación o razón social, régimen capital, nombre comercial, fecha de inicio de operaciones, estatus en el padrón y fecha del último cambio de estado (en personas físicas, CURP, nombre y apellidos).
- "Datos del domicilio registrado": código postal, vialidad, números, colonia, localidad, municipio, entidad y entre qué calles.
- Al pie, los logos de Gobierno de México, Hacienda y SAT y "Página 1 de 2". La segunda página trae actividades económicas, regímenes y obligaciones.

### Lo que revisa el panel

- RFC: forma, fecha y dígito verificador del SAT (el mismo cálculo con el que el admin ve "RFC por revisar", D58-E1). El panel pone el RFC de la empresa; si la constancia trae otro, escríbelo.
- idCIF: 11 dígitos, debajo del QR.
- Fecha de emisión: no puede estar en el futuro. Si tiene más de 3 meses, pide una reciente.
- QR: quien sube la constancia puede escanearlo (en la app con la cámara, en la web desde una foto). Solo se guarda si abre una página `https` de `sat.gob.mx` o de un subdominio; el validador del SAT está en `siat.sat.gob.mx` (revisado el 2026-12-13). Una dirección como `sat.gob.mx.otro.com` o `sat.gob.mx@otro.com` se rechaza. El panel muestra "Abrir en el SAT" y compara el idCIF y el RFC que trae el QR con los de la constancia. Que no coincidan es señal de una constancia alterada.

"Abrir en el SAT" muestra los datos como el SAT los tiene hoy. Compara ahí el nombre, el régimen, el estatus en el padrón y el domicilio con los del PDF.

## Lo que no se revisa

Análisis de la imagen, lectura automática del documento (OCR), consulta a la lista nominal del INE o a servicios del SAT y proveedores de pago. Si un día se necesitan, son decisión de Mateo.
