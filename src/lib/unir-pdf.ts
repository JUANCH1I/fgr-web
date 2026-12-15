// Arma un único PDF con varios PDF y fotos, en el orden recibido. Se carga con import() dinámico: trae pdf-lib.
// No toca el DOM: quien llama entrega cómo abrir una foto (en el navegador, unir-foto.ts).

import { PDFArray, PDFDict, PDFDocument, PDFInvalidObject, PDFName, PDFRef, PDFStream, type PDFObject } from 'pdf-lib';
import { LIMITE_MAX_BYTES_ARCHIVO } from './portal-pure.ts';
import { MOTIVO_FOTO_ILEGIBLE, NIVELES_FOTO, contieneNombrePdf, textoMegas, type NivelFoto, type TipoPieza } from './unir-pure.ts';

export interface Pieza {
  tipo: TipoPieza;
  archivo: Blob;
}

export interface FotoJpeg {
  bytes: Uint8Array;
  ancho: number;
  alto: number;
}

export interface FotoAbierta {
  codificar(nivel: NivelFoto): Promise<FotoJpeg>;
  /** Libera la imagen decodificada: en un teléfono modesto no entran varias a la vez. */
  cerrar(): void;
}

/** Falla si el navegador no puede leer la foto. */
export type AbrirFoto = (archivo: Blob) => Promise<FotoAbierta>;

export type ResultadoUnion =
  | { ok: true; pdf: Uint8Array }
  | { ok: false; motivo: string; problemas?: { indice: number; motivo: string }[]; cancelado?: boolean };

const MOTIVO_FIRMA = 'Este PDF tiene firma electrónica y al unirlo la perdería. Quítalo de la lista y súbelo solo.';
const MOTIVO_CIFRADO = 'Este PDF está protegido con contraseña y no se puede unir. Quítalo y agrega fotos de sus hojas.';
const MOTIVO_DANADO = 'Este PDF está dañado o incompleto. Quítalo y agrega otra copia o fotos de sus hojas.';
const MOTIVO_FORMULARIO = 'Este PDF tiene campos que no se pueden conservar al unirlo. Quítalo y agrega una versión impresa como PDF o fotos de sus hojas.';

const LADO_A4 = 841.89;
/** Lo que agrega el PDF alrededor de las fotos. */
const MARGEN_BYTES = 64 * 1024;

type Lectura = { doc: PDFDocument } | { motivo: string };

async function leerPdf(archivo: Blob): Promise<Lectura> {
  const bytes = new Uint8Array(await archivo.arrayBuffer());
  const firmado = contieneNombrePdf(bytes, 'ByteRange');
  let doc: PDFDocument;
  try {
    doc = await PDFDocument.load(bytes, { updateMetadata: false });
    if (doc.getPageCount() === 0 || faltanPaginas(doc, doc.catalog.Pages()) || doc.getPages().some(({ node }) => faltaContenido(doc, node))) {
      return { motivo: MOTIVO_DANADO };
    }
  } catch (error) {
    // pdf-lib compila sus errores a ES5 y pierden la clase: solo queda el texto.
    if (/is encrypted/.test(String(error))) return { motivo: MOTIVO_CIFRADO };
    return { motivo: firmado ? MOTIVO_FIRMA : MOTIVO_DANADO };
  }
  if (firmado || tieneCampoDeFirma(doc)) return { motivo: MOTIVO_FIRMA };
  return { doc };
}

/** El motivo por el que un PDF no se puede unir, o null si se puede. */
export async function revisarPdf(archivo: Blob): Promise<string | null> {
  const lectura = await leerPdf(archivo);
  return 'motivo' in lectura ? lectura.motivo : null;
}

function tieneCampoDeFirma(doc: PDFDocument): boolean {
  const firma = PDFName.of('Sig');
  return doc.context.enumerateIndirectObjects().some(([, objeto]) => objeto instanceof PDFDict && objeto.get(PDFName.of('FT')) === firma);
}

/** pdf-lib lee un archivo cortado sin quejarse y saltea las páginas que el índice nombra pero no están. */
function faltanPaginas(doc: PDFDocument, nodo: PDFDict): boolean {
  const hijos = nodo.lookupMaybe(PDFName.of('Kids'), PDFArray);
  return hijos?.asArray().some((hijo) => {
    const destino = doc.context.lookup(hijo);
    return !(destino instanceof PDFDict) || faltanPaginas(doc, destino);
  }) ?? false;
}

/** Una página a la que le falta su contenido o un recurso saldría en blanco o incompleta. */
function faltaContenido(doc: PDFDocument, pagina: PDFDict & { Resources(): PDFDict | undefined }): boolean {
  const vistos = new Set<PDFObject>();
  const falta = (objeto: PDFObject | undefined): boolean => {
    if (objeto instanceof PDFRef) {
      if (vistos.has(objeto)) return false;
      vistos.add(objeto);
      const destino = doc.context.lookup(objeto);
      return destino === undefined || falta(destino);
    }
    if (objeto instanceof PDFInvalidObject) return true;
    if (objeto instanceof PDFArray) return objeto.asArray().some(falta);
    if (objeto instanceof PDFStream) return falta(objeto.dict);
    if (objeto instanceof PDFDict) return objeto.values().some(falta);
    return false;
  };
  return falta(pagina.get(PDFName.of('Contents'))) || falta(pagina.Resources());
}

/** Los campos de un formulario no viajan con la página: se imprimen en ella. */
function imprimirFormulario(doc: PDFDocument): void {
  if (!doc.catalog.has(PDFName.of('AcroForm'))) return;
  const formulario = doc.getForm();
  if (formulario.getFields().length > 0) formulario.flatten();
}

async function codificarFoto(foto: FotoAbierta, nivel: NivelFoto): Promise<FotoJpeg> {
  let jpeg = await foto.codificar(nivel);
  // Unos pocos bytes al azar pueden formar «/JS» y FGREC rechazaría el PDF por contenido activo: otra calidad, otros bytes.
  for (let intento = 1; intento <= 5 && contieneNombrePdf(jpeg.bytes, 'JS'); intento += 1) {
    jpeg = await foto.codificar({ ...nivel, calidad: nivel.calidad + intento / 100 });
  }
  return jpeg;
}

const CANCELADO: ResultadoUnion = { ok: false, motivo: '', cancelado: true };

export async function unirEnPdf(
  piezas: readonly Pieza[],
  abrirFoto: AbrirFoto,
  { avisar, signal }: { avisar?: (numero: number, total: number) => void; signal?: AbortSignal } = {}
): Promise<ResultadoUnion> {
  const pesoPdf = piezas.reduce((suma, { tipo, archivo }) => suma + (tipo === 'pdf' ? archivo.size : 0), 0);
  if (pesoPdf > LIMITE_MAX_BYTES_ARCHIVO) {
    return {
      ok: false,
      motivo: `Los PDF elegidos pesan ${textoMegas(pesoPdf)} y el máximo es 10 MB. Quítalos y agrega fotos de las hojas: las fotos se ajustan solas para entrar.`
    };
  }

  const problemas: { indice: number; motivo: string }[] = [];
  const conProblemas = (): ResultadoUnion => ({ ok: false, motivo: 'Quita los archivos señalados para continuar.', problemas });
  let numero = 0;

  const documentos = new Map<number, PDFDocument>();
  for (const [indice, { tipo, archivo }] of piezas.entries()) {
    if (tipo !== 'pdf') continue;
    if (signal?.aborted) return CANCELADO;
    avisar?.(++numero, piezas.length);
    const lectura = await leerPdf(archivo);
    if ('motivo' in lectura) {
      problemas.push({ indice, motivo: lectura.motivo });
      continue;
    }
    try {
      imprimirFormulario(lectura.doc);
      documentos.set(indice, lectura.doc);
    } catch {
      problemas.push({ indice, motivo: MOTIVO_FORMULARIO });
    }
  }
  if (problemas.length > 0) return conProblemas();

  const cupo = LIMITE_MAX_BYTES_ARCHIVO - MARGEN_BYTES - pesoPdf;
  const indicesFoto = [...piezas.keys()].filter((i) => piezas[i].tipo === 'foto');
  const piso = NIVELES_FOTO[NIVELES_FOTO.length - 1];
  let fotos = new Map<number, FotoJpeg>();
  let pesoFotos = 0;

  // Primero, cada foto en la mejor calidad que entra en su parte del lugar que queda. Si el total se pasa, todas en el piso.
  for (const niveles of [NIVELES_FOTO, [piso]]) {
    fotos = new Map();
    pesoFotos = 0;
    numero = documentos.size;
    for (const [vuelta, indice] of indicesFoto.entries()) {
      if (signal?.aborted) return CANCELADO;
      avisar?.(++numero, piezas.length);
      const parte = (cupo - pesoFotos) / (indicesFoto.length - vuelta);
      let abierta: FotoAbierta | undefined;
      try {
        abierta = await abrirFoto(piezas[indice].archivo);
        for (const nivel of niveles) {
          const jpeg = await codificarFoto(abierta, nivel);
          fotos.set(indice, jpeg);
          if (jpeg.bytes.length <= parte) break;
        }
        pesoFotos += fotos.get(indice)!.bytes.length;
      } catch {
        problemas.push({ indice, motivo: MOTIVO_FOTO_ILEGIBLE });
      } finally {
        abierta?.cerrar();
      }
    }
    if (problemas.length > 0) return conProblemas();
    if (pesoFotos <= cupo) break;
  }

  const noEntra = (peso: number): ResultadoUnion => ({
    ok: false,
    motivo: `Todo junto pesa ${textoMegas(peso)} y el máximo es 10 MB. ${
      documentos.size > 0
        ? 'Quita los PDF y agrega fotos de sus hojas, que pesan menos.'
        : 'Quita alguna foto; si necesitas enviarlas todas, escríbele a tu asesora.'
    }`
  });
  if (pesoFotos > cupo) return noEntra(pesoFotos + pesoPdf + MARGEN_BYTES);

  const unido = await PDFDocument.create();
  for (const indice of piezas.keys()) {
    if (signal?.aborted) return CANCELADO;
    const origen = documentos.get(indice);
    if (origen) {
      for (const pagina of await unido.copyPages(origen, origen.getPageIndices())) unido.addPage(pagina);
      continue;
    }
    const { bytes, ancho, alto } = fotos.get(indice)!;
    const escala = LADO_A4 / Math.max(ancho, alto);
    const pagina = unido.addPage([ancho * escala, alto * escala]);
    pagina.drawImage(await unido.embedJpg(bytes), { x: 0, y: 0, width: ancho * escala, height: alto * escala });
  }
  const pdf = await unido.save();
  if (signal?.aborted) return CANCELADO;
  return pdf.length > LIMITE_MAX_BYTES_ARCHIVO ? noEntra(pdf.length) : { ok: true, pdf };
}
