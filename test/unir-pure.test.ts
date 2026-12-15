import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  NIVELES_FOTO,
  clasificarArchivo,
  contieneNombrePdf,
  fotoCompleta,
  medidasFoto,
  moverElemento,
  nombrePdfUnido,
  textoMegas
} from '../src/lib/unir-pure.ts';

const bytes = (texto: string) => new TextEncoder().encode(texto);

test('orden: mover un archivo cambia solo su lugar y no toca la lista original', () => {
  const lista = ['a', 'b', 'c'];
  assert.deepEqual(moverElemento(lista, 2, -1), ['a', 'c', 'b']);
  assert.deepEqual(moverElemento(lista, 0, 1), ['b', 'a', 'c']);
  assert.deepEqual(lista, ['a', 'b', 'c']);
});

test('orden: en los extremos la lista queda igual', () => {
  assert.deepEqual(moverElemento(['a', 'b'], 0, -1), ['a', 'b']);
  assert.deepEqual(moverElemento(['a', 'b'], 1, 1), ['a', 'b']);
});

test('clasificar: PDF, fotos (también HEIC, por tipo o por extensión) y lo que no se admite', () => {
  assert.equal(clasificarArchivo({ name: 'a.pdf', type: 'application/pdf' }), 'pdf');
  assert.equal(clasificarArchivo({ name: 'a.PDF', type: '' }), 'pdf');
  assert.equal(clasificarArchivo({ name: 'a.jpg', type: 'image/jpeg' }), 'foto');
  assert.equal(clasificarArchivo({ name: 'a.png', type: 'image/png' }), 'foto');
  assert.equal(clasificarArchivo({ name: 'IMG_1.HEIC', type: '' }), 'foto');
  assert.equal(clasificarArchivo({ name: 'a', type: 'image/heif' }), 'foto');
  assert.equal(clasificarArchivo({ name: 'a.docx', type: 'application/msword' }), null);
  // Un File de verdad: sus propiedades no son propias y un spread las pierde.
  assert.equal(clasificarArchivo(new File(['x'], 'a.jpg', { type: 'image/jpeg' })), 'foto');
});

test('foto: se achica al lado mayor del nivel, conserva la proporción y nunca se agranda', () => {
  assert.deepEqual(medidasFoto(4000, 3000, 2000), { ancho: 2000, alto: 1500 });
  assert.deepEqual(medidasFoto(3000, 4000, 2000), { ancho: 1500, alto: 2000 });
  assert.deepEqual(medidasFoto(800, 600, 2000), { ancho: 800, alto: 600 });
  assert.deepEqual(medidasFoto(9000, 1, 2000), { ancho: 2000, alto: 1 });
});

test('foto: el piso de calidad deja una hoja A4 por encima de 180 puntos por pulgada', () => {
  const piso = NIVELES_FOTO.at(-1)!;
  assert.ok(piso.lado / 11.69 >= 180);
  assert.ok(piso.calidad >= 0.75);
  for (let i = 1; i < NIVELES_FOTO.length; i++) {
    assert.ok(NIVELES_FOTO[i].lado < NIVELES_FOTO[i - 1].lado);
    assert.ok(NIVELES_FOTO[i].calidad < NIVELES_FOTO[i - 1].calidad);
  }
});

test('nombres PDF: encuentra el nombre exacto y no uno que solo empieza igual', () => {
  assert.equal(contieneNombrePdf(bytes('<< /ByteRange [0 1 2 3] >>'), 'ByteRange'), true);
  assert.equal(contieneNombrePdf(bytes('<</ByteRange[0 1 2 3]>>'), 'ByteRange'), true);
  assert.equal(contieneNombrePdf(bytes('<< /ByteRangeX 1 >>'), 'ByteRange'), false);
  assert.equal(contieneNombrePdf(bytes('xx/JS(y)'), 'JS'), true);
  assert.equal(contieneNombrePdf(bytes('xx/JSON y'), 'JS'), false);
  assert.equal(contieneNombrePdf(bytes('/J /S /JSx /JS'), 'JS'), true);
  assert.equal(contieneNombrePdf(bytes(''), 'JS'), false);
});

test('nombre del PDF: el del documento, sin barras y dentro del largo que guarda FGREC', () => {
  assert.equal(nombrePdfUnido('Analítico'), 'Analítico.pdf');
  assert.equal(nombrePdfUnido('Cédula / pasaporte '), 'Cédula - pasaporte.pdf');
  assert.equal(nombrePdfUnido(''), 'Documento.pdf');
  const largo = nombrePdfUnido('x'.repeat(300));
  assert.ok(largo.length <= 120 && largo.endsWith('.pdf'));
});

test('tamaño: en MB con coma decimal y redondeado hacia arriba, para no decir «10 MB» de algo que se pasa', () => {
  assert.equal(textoMegas(30 * 1024 * 1024), '30 MB');
  assert.equal(textoMegas(1.5 * 1024 * 1024), '1,5 MB');
  assert.equal(textoMegas(10 * 1024 * 1024 + 1), '10,1 MB');
  assert.equal(textoMegas(20 * 1024), '0,1 MB');
});

test('foto cortada: el navegador la mostraría con media hoja gris; se detecta aunque traiga una miniatura entera', () => {
  const app1 = [0xff, 0xe1, 0x00, 0x08, 0xff, 0xda, 0x01, 0x02, 0xff, 0xd9]; // la miniatura EXIF tiene su propio final
  const datos = [0xff, 0xda, 0x00, 0x04, 0x01, 0x02, 0x11, 0xff, 0x00, 0x22];
  const entera = [0xff, 0xd8, ...app1, ...datos, 0xff, 0xd9];
  assert.equal(fotoCompleta(Uint8Array.from(entera)), true);
  assert.equal(fotoCompleta(Uint8Array.from([...entera, 1, 2, 3])), true, 'algunos teléfonos agregan datos al final');
  assert.equal(fotoCompleta(Uint8Array.from(entera.slice(0, -2))), false);
  assert.equal(fotoCompleta(Uint8Array.from(entera.slice(0, 8))), false);

  const png = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3];
  assert.equal(fotoCompleta(Uint8Array.from([...png, ...bytes('IEND'), 0xae, 0x42, 0x60, 0x82])), true);
  assert.equal(fotoCompleta(Uint8Array.from(png)), false);
  assert.equal(fotoCompleta(bytes('....ftypheic')), true, 'otros formatos los juzga el navegador');
});
