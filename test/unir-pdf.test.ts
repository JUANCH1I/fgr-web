import { test } from 'node:test';
import assert from 'node:assert/strict';
import { PDFArray, PDFDocument, PDFName, StandardFonts, degrees } from 'pdf-lib';
import { revisarPdf, unirEnPdf, type AbrirFoto, type Pieza } from '../src/lib/unir-pdf.ts';
import { NIVELES_FOTO, type NivelFoto } from '../src/lib/unir-pure.ts';

const MB = 1024 * 1024;
// 1x1 JPEG: the real canvas is exercised in the browser; here only sizes, order and limits matter.
const JPEG = Buffer.from(
  '/9j/4AAQSkZJRgABAQEASABIAAD/2wBDAP//////////////////////////////////////////////////////////////////////////////////////wgALCAABAAEBAREA/8QAFBABAAAAAAAAAAAAAAAAAAAAAP/aAAgBAQABPxA=',
  'base64'
);
const jpegDe = (tamano: number) => new Uint8Array(Buffer.concat([JPEG, Buffer.alloc(Math.max(0, tamano - JPEG.length))]));

/** Fake camera: `peso` says how big the JPEG of each quality level is. */
function camara(peso: (nivel: NivelFoto, nombre: string) => number, registro: string[] = []): AbrirFoto {
  return async (archivo) => {
    const nombre = await archivo.text();
    if (nombre === 'rota') throw new Error('no decodifica');
    registro.push(`abrir ${nombre}`);
    return {
      codificar: async (nivel) => {
        registro.push(`${nombre} ${nivel.lado}`);
        return { bytes: jpegDe(peso(nivel, nombre)), ancho: 1500, alto: 2000 };
      },
      cerrar: () => registro.push(`cerrar ${nombre}`)
    };
  };
}

const foto = (nombre: string): Pieza => ({ tipo: 'foto', archivo: new Blob([nombre]) });
const pdf = (bytes: Uint8Array): Pieza => ({ tipo: 'pdf', archivo: new Blob([bytes as BlobPart]) });

async function crearPdf(anchos: number[], ajustar?: (doc: PDFDocument) => unknown | Promise<unknown>, opciones = {}) {
  const doc = await PDFDocument.create();
  const fuente = await doc.embedFont(StandardFonts.Helvetica);
  for (const ancho of anchos) doc.addPage([ancho, 800]).drawText(`Hoja ${ancho}`, { x: 40, y: 700, font: fuente });
  await ajustar?.(doc);
  return doc.save(opciones);
}
const abrir = (bytes: Uint8Array) => PDFDocument.load(bytes);
const sinFotos = camara(() => 0);

test('unir: respeta el orden elegido, mezcla PDF y fotos y conserva todas las páginas', async () => {
  const r = await unirEnPdf([pdf(await crearPdf([301, 302])), foto('a'), pdf(await crearPdf([303]))], camara(() => 1000));
  assert.ok(r.ok);
  const paginas = (await abrir(r.pdf)).getPages();
  assert.deepEqual(paginas.map((p) => Math.round(p.getWidth())), [301, 302, 631, 303]);
  assert.equal(Math.round(paginas[2].getHeight()), 842);
});

test('unir: la rotación de una página de PDF se conserva', async () => {
  const girado = await crearPdf([300], (d) => d.getPage(0).setRotation(degrees(90)));
  const r = await unirEnPdf([pdf(girado), pdf(await crearPdf([301]))], sinFotos);
  assert.ok(r.ok);
  assert.equal((await abrir(r.pdf)).getPage(0).getRotation().angle, 90);
});

test('fotos: si entran, quedan en la mejor calidad; se abren y cierran de a una', async () => {
  const registro: string[] = [];
  const r = await unirEnPdf([foto('a'), foto('b')], camara(() => MB, registro));
  assert.ok(r.ok);
  const mejor = NIVELES_FOTO[0].lado;
  assert.deepEqual(registro, ['abrir a', `a ${mejor}`, 'cerrar a', 'abrir b', `b ${mejor}`, 'cerrar b']);
});

test('fotos: bajan de calidad lo necesario para entrar en 10 MB', async () => {
  const pesos = [3 * MB, 2 * MB, 1 * MB];
  const r = await unirEnPdf(Array.from({ length: 8 }, (_, i) => foto(`f${i}`)), camara((n) => pesos[NIVELES_FOTO.indexOf(n)] ?? MB));
  assert.ok(r.ok);
  assert.ok(r.pdf.length <= 10 * MB);
  assert.equal((await abrir(r.pdf)).getPageCount(), 8);
});

test('fotos: si una difícil se come el lugar, las demás se vuelven a preparar en el piso antes de rendirse', async () => {
  const peso = (n: NivelFoto, nombre: string) => (nombre === 'dificil' ? 7 * MB : n === NIVELES_FOTO.at(-1) ? 2 * MB : 4.5 * MB);
  const r = await unirEnPdf([foto('facil'), foto('dificil')], camara(peso));
  assert.ok(r.ok);
});

test('fotos: nunca bajan del piso; si ni así entran, se avisa el tamaño y qué hacer', async () => {
  const usados = new Set<number>();
  const r = await unirEnPdf(Array.from({ length: 12 }, (_, i) => foto(`f${i}`)), camara((n) => (usados.add(n.lado), MB)));
  assert.ok(!r.ok);
  assert.match(r.motivo, /1[2-3](,\d)? MB.*10 MB/);
  assert.match(r.motivo, /[Qq]uita/);
  assert.equal(Math.min(...usados), NIVELES_FOTO.at(-1)!.lado);
});

test('fotos: se descarta un JPEG que por azar contiene «/JS», que FGREC tomaría por contenido activo', async () => {
  let intentos = 0;
  const abrirFoto: AbrirFoto = async () => ({
    codificar: async () => {
      intentos += 1;
      const bytes = jpegDe(5000);
      if (intentos === 1) bytes.set(Buffer.from('/JS '), 4000);
      return { bytes, ancho: 100, alto: 100 };
    },
    cerrar: () => {}
  });
  const r = await unirEnPdf([foto('a')], abrirFoto);
  assert.ok(r.ok);
  assert.equal(intentos, 2);
  assert.equal(Buffer.from(r.pdf).includes('/JS '), false);
});

test('PDF: si solos ya pasan los 10 MB se avisa antes de procesar nada y se sugiere usar fotos', async () => {
  const registro: string[] = [];
  const pesado = new Uint8Array(6 * MB);
  const r = await unirEnPdf([pdf(pesado), foto('a'), pdf(pesado)], camara(() => MB, registro));
  assert.ok(!r.ok);
  assert.match(r.motivo, /12 MB.*10 MB.*fotos/);
  assert.deepEqual(registro, []);
});

test('PDF firmado: no se une, ni por /ByteRange ni por un campo /Sig comprimido', async () => {
  const conByteRange = Buffer.concat([await crearPdf([300]), Buffer.from('\n9 0 obj\n<</Type/Sig/ByteRange[0 1 2 3]>>\nendobj\n')]);
  const conCampo = await crearPdf([300], (d) => {
    const campo = d.context.register(d.context.obj({ FT: 'Sig', T: 'x' }));
    d.catalog.set(PDFName.of('AcroForm'), d.context.obj({ Fields: [campo] }));
  });
  for (const firmado of [new Uint8Array(conByteRange), conCampo]) {
    assert.match((await revisarPdf(new Blob([firmado as BlobPart]))) ?? '', /firma electrónica/);
    const r = await unirEnPdf([pdf(await crearPdf([300])), pdf(firmado)], sinFotos);
    assert.ok(!r.ok);
    assert.deepEqual(r.problemas?.map((p) => p.indice), [1]);
    assert.match(r.problemas![0].motivo, /solo/);
  }
});

test('PDF cifrado: no se une y se dice que tiene contraseña', async () => {
  const cifrado = await crearPdf([300], (d) => {
    d.context.trailerInfo.Encrypt = d.context.register(d.context.obj({ Filter: 'Standard', V: 1, R: 2 }));
  });
  assert.match((await revisarPdf(new Blob([cifrado as BlobPart]))) ?? '', /contraseña/);
});

test('PDF dañado: cortado en cualquier punto, vacío o falso, no se une', async () => {
  const entero = await crearPdf([300, 301, 302], undefined, { useObjectStreams: false });
  assert.equal(await revisarPdf(new Blob([entero as BlobPart])), null);
  // Up to the last object of the body: after it only the index is missing, and readers rebuild it.
  const cuerpo = Buffer.from(entero).lastIndexOf('endobj');
  for (let corte = 0; corte < cuerpo; corte += 37) {
    assert.match((await revisarPdf(new Blob([entero.slice(0, corte) as BlobPart]))) ?? `corte ${corte} aceptado`, /dañado/);
  }
  assert.match((await revisarPdf(new Blob(['esto no es un PDF']))) ?? '', /dañado/);
});

test('PDF dañado: una página cuyo contenido no está no se convierte en hoja en blanco', async () => {
  const roto = await crearPdf([300], (d) => {
    d.flush();
    const contenido = d.getPage(0).node.get(PDFName.of('Contents'));
    const ref = contenido instanceof PDFArray ? contenido.get(0) : contenido;
    d.context.delete(ref as any);
  });
  assert.match((await revisarPdf(new Blob([roto as BlobPart]))) ?? '', /dañado/);
});

test('problemas: se informan todos los PDF que no se pueden unir, cada uno con su posición', async () => {
  const malo = new TextEncoder().encode('nada');
  const r = await unirEnPdf([pdf(malo), pdf(await crearPdf([300])), pdf(malo)], sinFotos);
  assert.ok(!r.ok);
  assert.deepEqual(r.problemas?.map((p) => p.indice), [0, 2]);
});

test('foto ilegible: se dice cuál es y no se arma el PDF sin ella', async () => {
  const r = await unirEnPdf([foto('a'), foto('rota')], camara(() => 1000));
  assert.ok(!r.ok);
  assert.deepEqual(r.problemas?.map((p) => p.indice), [1]);
});

test('formulario: lo que el postulante completó queda impreso en la página', async () => {
  const conFormulario = await crearPdf([300], (d) => {
    const campo = d.getForm().createTextField('nombre');
    campo.setText('Persona Ficticia');
    campo.addToPage(d.getPage(0), { x: 20, y: 600, width: 200, height: 20 });
  });
  const r = await unirEnPdf([pdf(conFormulario), pdf(await crearPdf([301]))], sinFotos);
  assert.ok(r.ok);
  const doc = await abrir(r.pdf);
  const xobjects = doc.getPage(0).node.Resources()?.lookup(PDFName.of('XObject'));
  assert.ok(xobjects, 'el valor del campo se dibuja como contenido de la página');
  const anotaciones = doc.getPage(0).node.Annots()?.asArray() ?? [];
  assert.deepEqual(anotaciones.filter((ref) => doc.context.lookup(ref)), [], 'no queda un campo suelto');
});

test('cancelar: se corta sin devolver un PDF', async () => {
  const control = new AbortController();
  control.abort();
  const r = await unirEnPdf([foto('a'), foto('b')], camara(() => 1000), { signal: control.signal });
  assert.ok(!r.ok && r.cancelado);
});

test('avance: avisa qué archivo está preparando', async () => {
  const avisos: string[] = [];
  await unirEnPdf([pdf(await crearPdf([300])), foto('a')], camara(() => 1000), { avisar: (hechos, total) => avisos.push(`${hechos}/${total}`) });
  assert.deepEqual(avisos, ['1/2', '2/2']);
});
