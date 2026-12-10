# Ejemplos de documentos oficiales: fuentes y reglas derivadas

Este documento registra las fuentes oficiales con las que se construyeron las validaciones de autenticidad de documentos (`packages/shared/src/document-authenticity.ts`). Esas validaciones ayudan a quien revisa los documentos del onboarding de transportistas (`/transportista`) a detectar INE y Constancias de Situación Fiscal (CSF) falsas.

> Las señales son **orientativas**. Nunca aprueban ni rechazan un documento por sí solas. La decisión sigue siendo manual, mediante las RPC existentes.

## Fuentes

| # | Documento | Fuente oficial | Qué se tomó |
| - | --------- | -------------- | ----------- |
| 1 | Constancia de Situación Fiscal (CSF) | SAT, _Anexo 1 de la Resolución Miscelánea Fiscal (RMF)_, página 18 (formato de la Constancia de Situación Fiscal). Sitio: https://www.sat.gob.mx/ | Campos de la CSF (RFC, idCIF, fecha de emisión) y el código QR de validación |
| 2 | Credencial para votar (INE) | INE, página de la credencial para votar: https://www.ine.mx/credencial/ | Elementos visibles de la credencial (clave de elector, CURP, CIC, OCR, vigencia, sección, entidad) |

Notas sobre las fuentes:

- Los enlaces se registran **sin el parámetro de rastreo `utm_source`** (ni otros `utm_*`). Si se copia un enlace nuevo, hay que quitarlos antes de guardarlo aquí.
- El enlace directo exacto al Anexo 1 vigente cambia con cada publicación de la RMF. Al revisar la fuente, hay que anotar aquí la URL final, el año de la RMF y la fecha de consulta (ver "Cuándo volver a revisar").
- Los ejemplos de prueba (`document-authenticity.test.ts`) son **sintéticos**. Imitan el formato de las muestras oficiales, pero no contienen datos de personas reales.

## Reglas derivadas

### INE (fuente 2)

| Señal | Regla | Origen |
| ----- | ----- | ------ |
| Clave de elector | 18 caracteres: 6 letras (iniciales de apellidos y nombre), 6 dígitos de fecha de nacimiento `AAMMDD`, 2 dígitos de entidad de nacimiento, 1 letra de sexo (`H` o `M`) y 3 dígitos de homoclave | Credencial de muestra del INE |
| CURP | 18 caracteres con la estructura oficial y dígito verificador correcto | Credencial de muestra del INE (campo CURP) |
| Consistencia CURP ↔ clave de elector | La fecha de nacimiento, el sexo y la entidad deben coincidir entre ambas | Derivada de las dos reglas anteriores |
| CIC | 9 dígitos | Credencial de muestra del INE |
| OCR | 13 dígitos | Credencial de muestra del INE |
| Vigencia | La fecha de vigencia no debe estar vencida | Credencial de muestra del INE (campo Vigencia) |

### Constancia de Situación Fiscal (fuente 1)

| Señal | Regla | Origen |
| ----- | ----- | ------ |
| RFC | Formato válido de persona física (13 caracteres) o moral (12), con fecha y homoclave coherentes (se reutiliza `rfc.ts`) | Anexo 1 RMF, p. 18 |
| idCIF | 11 dígitos | Anexo 1 RMF, p. 18 |
| Fecha de emisión | No puede estar en el futuro y debe ser reciente | Anexo 1 RMF, p. 18 |
| Host del QR | La URL del QR debe apuntar al host oficial del SAT (`siat.sat.gob.mx`) y usar HTTPS. Cualquier otro host se marca como sospechoso (posible suplantación) | Anexo 1 RMF, p. 18 (QR de validación) |
| Parámetros del QR | La URL debe traer los parámetros de validación esperados (idCIF y RFC) | Anexo 1 RMF, p. 18 (QR de validación) |
| RFC e idCIF del QR vs. declarados | El RFC y el idCIF contenidos en la URL del QR deben coincidir con los declarados o extraídos del documento | Derivada de las reglas anteriores |

## Fuera de alcance (seguimiento)

Estas validaciones **no** sustituyen la verificación en línea. Quedan como seguimiento:

- Consulta en vivo de la lista nominal del INE.
- Consulta en vivo del QR del SAT.
- Análisis forense de imagen y OCR.

## Cuándo volver a revisar

Revisar las fuentes y las reglas derivadas, y actualizar este documento junto con el módulo y sus pruebas, cuando ocurra cualquiera de estos casos:

1. **Cada año**, al publicarse la RMF y su Anexo 1 (o ante cualquier modificación que toque la CSF).
2. El SAT cambie el formato de la CSF, el dominio o la estructura de la URL del QR, o el formato del idCIF.
3. El INE publique un nuevo modelo de credencial o cambie la longitud o el formato de la clave de elector, el CIC o el OCR.
4. Aparezca un falso positivo o falso negativo en producción atribuible a una regla de este documento.

Al revisar, anotar: fecha de consulta, URL final sin `utm_*`, año de la RMF y la persona que revisó.

| Fecha de revisión | Revisó | Cambios |
| ----------------- | ------ | ------- |
| _(pendiente: primera revisión al fusionar el bloque)_ | | |