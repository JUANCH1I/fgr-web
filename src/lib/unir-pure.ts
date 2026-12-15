// Reglas para unir varios archivos en un solo PDF antes de subirlo (sin DOM, sin red y sin pdf-lib).
// Lo carga la página siempre; el armado del PDF está en unir-pdf.ts, que se carga solo cuando hace falta.

import { deducirTipoMime, validarArchivoCliente } from './portal-pure.ts';

export interface NivelFoto {
  /** Lado mayor, en píxeles. */
  lado: number;
  calidad: number;
}

/**
 * De mejor a peor. El último es el piso: una hoja A4 que ocupa toda la foto queda a 188 puntos por pulgada, y la letra
 * chica de un analítico se sigue leyendo. Por debajo no se baja: se avisa que no entra.
 */
export const NIVELES_FOTO: readonly NivelFoto[] = [
  { lado: 3000, calidad: 0.85 },
  { lado: 2600, calidad: 0.8 },
  { lado: 2200, calidad: 0.75 }
];

/** Lo dicen la revisión al elegir la foto (unir-dialogo.ts) y el armado del PDF (unir-pdf.ts). */
export const MOTIVO_FOTO_ILEGIBLE = 'No se pudo leer esta foto. Quítala y vuelve a tomarla, o usa una en formato JPG.';

export type TipoPieza = 'pdf' | 'foto';

export function clasificarArchivo(archivo: { name: string; type: string }): TipoPieza | null {
  if (validarArchivoCliente({ name: archivo.name, type: archivo.type, size: 1 }).esHeic) return 'foto';
  const mime = deducirTipoMime(archivo);
  if (!mime) return null;
  return mime === 'application/pdf' ? 'pdf' : 'foto';
}

/** Copia de la lista con el elemento movido un lugar (`paso` -1 o 1); en los extremos queda igual. */
export function moverElemento<T>(lista: readonly T[], indice: number, paso: -1 | 1): T[] {
  const copia = [...lista];
  const destino = indice + paso;
  if (destino < 0 || destino >= copia.length) return copia;
  [copia[indice], copia[destino]] = [copia[destino], copia[indice]];
  return copia;
}

/** Medidas de la foto con el lado mayor limitado a `lado`; nunca se agranda. */
export function medidasFoto(ancho: number, alto: number, lado: number): { ancho: number; alto: number } {
  const escala = Math.min(1, lado / Math.max(ancho, alto));
  return { ancho: Math.max(1, Math.round(ancho * escala)), alto: Math.max(1, Math.round(alto * escala)) };
}

/** Si un JPEG o PNG llega hasta su final. El navegador dibuja uno cortado sin avisar, con el resto de la hoja en gris. */
export function fotoCompleta(bytes: Uint8Array): boolean {
  if (bytes[0] === 0x89 && bytes[1] === 0x50) {
    // PNG: el bloque IEND cierra el archivo.
    for (let i = bytes.lastIndexOf(0x49); i > 0; i = bytes.lastIndexOf(0x49, i - 1)) {
      if (bytes[i + 1] === 0x45 && bytes[i + 2] === 0x4e && bytes[i + 3] === 0x44) return true;
    }
    return false;
  }
  if (bytes[0] !== 0xff || bytes[1] !== 0xd8) return true;
  // JPEG: se saltean los bloques con largo (ahí va la miniatura EXIF, con su propio final) hasta los datos de la imagen.
  let i = 2;
  while (i < bytes.length && bytes[i + 1] !== 0xda) {
    i += bytes[i + 1] === 0xff ? 1 : 2 + ((bytes[i + 2] << 8) | bytes[i + 3]);
  }
  for (i = bytes.indexOf(0xff, i + 2); i !== -1; i = bytes.indexOf(0xff, i + 1)) {
    if (bytes[i + 1] === 0xd9) return true;
  }
  return false;
}

// Lo que termina un nombre en un PDF: espacios y delimitadores, los mismos que usa el control de FGREC (pdf-guard.js).
const FIN_DE_NOMBRE = new Set([0, 9, 10, 11, 12, 13, 32, 160, ...Array.from('/<>[](){}%', (c) => c.charCodeAt(0))]);

/** Si los bytes contienen el nombre PDF `/nombre` completo. */
export function contieneNombrePdf(bytes: Uint8Array, nombre: string): boolean {
  for (let i = bytes.indexOf(47); i !== -1; i = bytes.indexOf(47, i + 1)) {
    let j = 0;
    while (j < nombre.length && bytes[i + 1 + j] === nombre.charCodeAt(j)) j += 1;
    const siguiente = i + 1 + j;
    if (j === nombre.length && (siguiente >= bytes.length || FIN_DE_NOMBRE.has(bytes[siguiente]))) return true;
  }
  return false;
}

/** La asesora ve este nombre: el del documento dice más que el de la primera foto («IMG_2034.jpg»). FGREC guarda 120 caracteres. */
export function nombrePdfUnido(documento: string): string {
  const base = documento.replace(/[\\/]/g, '-').trim().slice(0, 116).trim();
  return `${base || 'Documento'}.pdf`;
}

/** Redondea hacia arriba: algo que se pasa por poco no debe leerse como «10 MB». */
export function textoMegas(bytes: number): string {
  return `${String(Math.ceil((bytes / (1024 * 1024)) * 10) / 10).replace('.', ',')} MB`;
}
