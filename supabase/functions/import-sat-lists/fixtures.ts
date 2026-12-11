// Small CSVs with the shape of the files the SAT publishes (headers copied
// from them; companies, RFCs and document numbers made up).

const OFFICE = '500-05-2025-00001 de fecha 01 de junio de 2025';

export const CSV_69B = [
  '"Información actualizada al 31 de diciembre de 2025; los listados a que se hace mención, son de carácter público, y ""pueden"" ser consultados",,,,,,,,,,,,,,,,,,,',
  'Listado completo de contribuyentes (Artículo 69-B del CFF),,,,,,,,,,,,,,,,,,,',
  'No,RFC,Nombre del Contribuyente,Situación del contribuyente,Número y fecha de oficio global de presunción SAT,Publicación página SAT presuntos,Número y fecha de oficio global de presunción DOF,Publicación DOF presuntos,Número y fecha de oficio global de contribuyentes que desvirtuaron SAT,Publicación página SAT desvirtuados,Número y fecha de oficio global de contribuyentes que desvirtuaron DOF,Publicación DOF desvirtuados,Número y fecha de oficio global de definitivos SAT,Publicación página SAT definitivos,Número y fecha de oficio global de definitivos DOF,Publicación DOF definitivos,Número y fecha de oficio global de sentencia favorable SAT,Publicación página SAT sentencia favorable,Número y fecha de oficio global de sentencia favorable DOF,Publicación DOF sentencia favorable',
  `1,AAA010101AA1,"EJEMPLO UNO, S.A. DE C.V.",Sentencia Favorable,${OFFICE},01/06/2018,${OFFICE},25/06/2018,,,,,${OFFICE},28/09/2018,${OFFICE},23/10/2018,${OFFICE},05/03/2019,${OFFICE},16/04/2019`,
  `2,BBB020202BB2,"EJEMPLO ""DOS"", S.C.",Desvirtuado,${OFFICE},01/01/2017,${OFFICE},19/01/2017,${OFFICE},13/10/2017,${OFFICE},02/11/2017,,,,,,,,`,
  `3,ÑCC030303CC3,EJEMPLO TRES SA,Definitivo,${OFFICE},01/12/2017,${OFFICE},26/12/2017,,,,,${OFFICE},27/09/2018,${OFFICE},23/10/2018,,,,`,
  `4,ddd040404dd4,"EJEMPLO\nCUATRO",Presunto,${OFFICE},15/08/2025,${OFFICE},,,,,,,,,,,,,`,
  `5,EEE050505EE5,EJEMPLO CINCO,Algo Nuevo,${OFFICE},15/08/2025,,,,,,,,,,,,,,`,
  '6,FFF060606FF6,EJEMPLO SEIS,Definitivo,,fecha rara,,,,,,,,31/02/2025,,,,,,',
  ...Array.from(
    { length: 12 },
    (_, i) =>
      `${i + 7},GGG0707${String(i + 1).padStart(2, '0')}GG7,EJEMPLO,Presunto,,15/08/2025,,,,,,,,,,,,,,`,
  ),
  '19,XXXXXXXXXXXX,NOMBRE RESERVADO,Presunto,,15/08/2025,,,,,,,,,,,,,,',
  '',
].join('\r\n');

export const CSV_NOT_LOCATED = [
  'RFC,RAZON SOCIAL,TIPO PERSONA,SUPUESTO,FECHA DE PRIMERA PUBLICACION,ENTIDAD FEDERATIVA',
  'HHH080808HH8,EJEMPLO OCHO SA DE CV,M,NO LOCALIZADOS,01/01/2014,CIUDAD DE MEXICO',
  '&II090909II9,A & A EJEMPLO SA DE CV,M,NO LOCALIZADOS,16/08/2024,JALISCO',
].join('\r\n');

/** The bytes the SAT serves: windows-1252, which for these texts is Latin-1. */
export function windows1252(text: string): Uint8Array<ArrayBuffer> {
  return Uint8Array.from(text, (char) => {
    const code = char.charCodeAt(0);
    if (code > 0xff) throw new RangeError('not Latin-1');
    return code;
  });
}
