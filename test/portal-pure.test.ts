import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import {
  presentarEstadoDocumento,
  loQueSigue,
  mensajeResultadoPrecalificador,
  validarArchivoCliente,
  validarUrlSubida,
  normalizarContacto,
  deducirTipoMime,
  mensajeErrorSubida,
  cartaEnviadaEnPanel,
  resumirDocumentosPanel,
  armarCuerpoSubida,
  categoriaSubidaValida,
  reemplazaSubidaValido
} from '../src/lib/portal-pure.ts';

test('un documento opcional pendiente se presenta como opcional, no como requerido', () => {
  const opcional = presentarEstadoDocumento({ codigo: 'X', nombre: 'Otro', obligatorio: false, estado: 'PENDIENTE' });
  assert.match(opcional.detalle || '', /opcional/);
  assert.doesNotMatch(opcional.detalle || '', /requerido/);
  assert.match(presentarEstadoDocumento({ codigo: 'X', nombre: 'Otro', obligatorio: true, estado: 'PENDIENTE' }).detalle || '', /requerido/);
});

test('presentarEstadoDocumento maneja los 5 estados del Anexo §42', () => {
  assert.equal(presentarEstadoDocumento({
    codigo: 'TITULO',
    nombre: 'Título de bachiller',
    obligatorio: true,
    estado: 'PENDIENTE'
  }).textoBoton, 'Cargar');

  const recibido = presentarEstadoDocumento({
    codigo: 'TITULO',
    nombre: 'Título de bachiller',
    obligatorio: true,
    estado: 'RECIBIDO'
  });
  assert.equal(recibido.etiqueta, 'Recibido, en revisión');
  assert.equal(recibido.permiteSubida, false);
  assert.equal(recibido.textoBoton, null);

  const validado = presentarEstadoDocumento({
    codigo: 'TITULO',
    nombre: 'Título de bachiller',
    obligatorio: true,
    estado: 'VALIDADO'
  });
  assert.equal(validado.etiqueta, 'Validado');
  assert.equal(validado.permiteSubida, false);

  const observado = presentarEstadoDocumento({
    codigo: 'TITULO',
    nombre: 'Título de bachiller',
    obligatorio: true,
    estado: 'OBSERVADO',
    motivo: { texto: 'Falta sello del ministerio' }
  });
  assert.equal(observado.etiqueta, 'Observado');
  assert.match(observado.detalle || '', /Falta sello/);
  assert.equal(observado.textoBoton, 'Reemplazar');

  const reemplazo = presentarEstadoDocumento({
    codigo: 'TITULO',
    nombre: 'Título de bachiller',
    obligatorio: true,
    estado: 'REEMPLAZO_SOLICITADO',
    motivo: { texto: 'Documento ilegible' }
  });
  assert.equal(reemplazo.etiqueta, 'Reemplazo solicitado');
  assert.match(reemplazo.detalle || '', /ilegible/);
  assert.equal(reemplazo.textoBoton, 'Reemplazar');
});

test('mensajeResultadoPrecalificador adapta textos según vía y nombre', () => {
  const lic = mensajeResultadoPrecalificador('LICENCIATURA_COMPLETA', 'Martín');
  assert.match(lic.mensaje, /Martín/);
  assert.match(lic.mensaje, /licenciatura completa/);
  assert.match(lic.advertencia, /Universidad del Gran Rosario/);

  const ccc = mensajeResultadoPrecalificador('CCC', null);
  assert.match(ccc.mensaje, /evaluados por la Universidad/);
});

test('deducirTipoMime infiere MIME según extensión si type está vacío', () => {
  assert.equal(deducirTipoMime({ name: 'documento.pdf', type: '' }), 'application/pdf');
  assert.equal(deducirTipoMime({ name: 'foto.jpg', type: '' }), 'image/jpeg');
  assert.equal(deducirTipoMime({ name: 'foto.png', type: '' }), 'image/png');
  assert.equal(deducirTipoMime({ name: 'archivo.xyz', type: '' }), null);
});

test('validarArchivoCliente detecta tipos, límites y HEIC', () => {
  const pdfValido = validarArchivoCliente({ name: 'titulo.pdf', size: 1024 * 500, type: 'application/pdf' });
  assert.equal(pdfValido.valido, true);
  assert.equal(pdfValido.tipoMime, 'application/pdf');

  const pdfSinMime = validarArchivoCliente({ name: 'titulo.pdf', size: 1024 * 500, type: '' });
  assert.equal(pdfSinMime.valido, true);
  assert.equal(pdfSinMime.tipoMime, 'application/pdf');

  const heic = validarArchivoCliente({ name: 'foto.heic', size: 1024 * 500, type: 'image/heic' });
  assert.equal(heic.valido, false);
  assert.equal(heic.esHeic, true);

  const pesado = validarArchivoCliente({ name: 'scan.pdf', size: 11 * 1024 * 1024, type: 'application/pdf' });
  assert.equal(pesado.valido, false);
  assert.match(pesado.error || '', /supera el tamaño máximo/);

  const zip = validarArchivoCliente({ name: 'docs.zip', size: 1024, type: 'application/zip' });
  assert.equal(zip.valido, false);
  assert.match(zip.error || '', /Formato no admitido/);
});

test('mensajeErrorSubida explica causas de rechazo de FGREC', () => {
  const msg401 = mensajeErrorSubida(401);
  assert.match(msg401, /autorización de carga venció o ya fue utilizada/);
  assert.match(msg401, /volver a seleccionar el archivo/);

  const msg415 = mensajeErrorSubida(415);
  assert.match(msg415, /Formato no soportado/);

  const msg422 = mensajeErrorSubida(422, 'ACTIVE_CONTENT', 'PDF con scripts');
  assert.match(msg422, /PDF con scripts/);
});

test('validarUrlSubida verifica origen exacto', () => {
  assert.equal(validarUrlSubida('http://127.0.0.1:3410/subidas', 'http://127.0.0.1:3410'), true);
  assert.equal(validarUrlSubida('https://subidas.fgrec.org/subidas', 'https://subidas.fgrec.org'), true);
  assert.equal(validarUrlSubida('https://malicioso.com/subidas', 'https://subidas.fgrec.org'), false);
  assert.equal(validarUrlSubida('invalid-url', 'https://subidas.fgrec.org'), false);
});

test('normalizarContacto valida emails y telefonos E.164', () => {
  const email = normalizarContacto('  Postulante@ejemplo.org ');
  assert.equal(email.valido, true);
  assert.equal(email.normalizado, 'postulante@ejemplo.org');
  assert.equal(email.esEmail, true);

  const tel = normalizarContacto('+593 99 123-4567');
  assert.equal(tel.valido, true);
  assert.equal(tel.normalizado, '+593991234567');
  assert.equal(tel.esEmail, false);

  const telInvalido = normalizarContacto('0991234567');
  assert.equal(telInvalido.valido, false);
});

test('cartaEnviadaEnPanel usa expediente.cartaEnviada y, sin el campo (backend anterior), cae a la inferencia por revisión', () => {
  assert.equal(cartaEnviadaEnPanel({ expediente: { cartaEnviada: true } }, false), true);
  assert.equal(cartaEnviadaEnPanel({ expediente: { cartaEnviada: false } }, true), false);
  assert.equal(cartaEnviadaEnPanel({}, true), true);
  assert.equal(cartaEnviadaEnPanel({}, false), false);
  assert.equal(cartaEnviadaEnPanel({ expediente: {} }, false), false);
  assert.equal(cartaEnviadaEnPanel(null, true), true);
  assert.equal(cartaEnviadaEnPanel({ expediente: { cartaEnviada: 'true' } }, false), false);
});

test('resumirDocumentosPanel habla de obligatorios y no llama completos con un opcional pendiente', () => {
  // Caso del E2E: 3 obligatorios cargados, 1 opcional pendiente (total 4, pendientes 0).
  assert.deepEqual(
    resumirDocumentosPanel({ pendientes: 0, observados: 0, total: 4 }, { documentosCompletos: true }),
    { completos: true, etiqueta: 'Obligatorios completos' }
  );
  assert.equal(resumirDocumentosPanel({ pendientes: 2, observados: 0, total: 4 }, { documentosCompletos: false }).etiqueta, 'Faltan 2 obligatorios');
  assert.equal(resumirDocumentosPanel({ pendientes: 1, observados: 0, total: 4 }, null).etiqueta, 'Falta 1 obligatorio');
  assert.equal(resumirDocumentosPanel({ pendientes: 0, observados: 1, total: 3 }, { documentosCompletos: false }).etiqueta, '1 documento con observaciones');
  // Sin `expediente` (backend anterior) se infiere de los conteos.
  assert.equal(resumirDocumentosPanel({ pendientes: 0, observados: 0, total: 3 }).completos, true);
  assert.equal(resumirDocumentosPanel(undefined).completos, false);
});

describe('loQueSigue: una sola acción por etapa en el inicio del portal', () => {
  const base = { situacion: 'ACTIVA', paso: { codigo: 'ORIENTACION' }, proximoPaso: null, expediente: { estado: 'EN_PREPARACION' }, documentos: { pendientes: 0, observados: 0, total: 0 } };

  test('cada próximo paso lleva su acción a la página que lo resuelve', () => {
    const accion = (codigo, extra = {}) => loQueSigue({ ...base, ...extra, proximoPaso: { codigo } }).accion;
    assert.deepEqual(accion('COMPLETAR_PRECALIFICADOR'), { href: '/mi-postulacion/precalificador', etiqueta: 'Responder las preguntas' });
    assert.deepEqual(accion('CARGAR_DOCUMENTOS', { documentos: { pendientes: 3, observados: 0, total: 4 } }), { href: '/mi-postulacion/documentos', etiqueta: 'Cargar documentos' });
    assert.deepEqual(accion('SUBSANAR_DOCUMENTOS', { documentos: { pendientes: 0, observados: 1, total: 4 } }), { href: '/mi-postulacion/documentos', etiqueta: 'Ver observaciones' });
    assert.deepEqual(accion('ESCRIBIR_CARTA'), { href: '/mi-postulacion/documentos#carta', etiqueta: 'Escribir la carta' });
    assert.deepEqual(accion('ACEPTAR_CONVENIO'), { href: '/mi-postulacion/convenio', etiqueta: 'Leer el convenio' });
  });

  test('con el convenio aceptado, el próximo paso lleva directo a Pagos', () => {
    const pagar = loQueSigue({ ...base, proximoPaso: { codigo: 'INFORMAR_PAGO' } });
    assert.deepEqual([pagar.titulo, pagar.accion], ['Realiza tu primer pago', { href: '/mi-postulacion/pagos', etiqueta: 'Ir a Pagos' }]);
    assert.equal(pagar.texto, 'Paga tu primera cuota y adjunta el comprobante en Pagos.');
    const revision = loQueSigue({ ...base, proximoPaso: { codigo: 'PAGO_EN_REVISION' } });
    assert.deepEqual([revision.titulo, revision.accion, revision.enlace, revision.etiqueta],
      ['Tu pago está en revisión', null, { href: '/mi-postulacion/pagos', etiqueta: 'Ver mis pagos' }, 'En revisión']);
  });

  test('los textos cuentan lo que falta, en singular o plural', () => {
    assert.equal(loQueSigue({ ...base, proximoPaso: { codigo: 'CARGAR_DOCUMENTOS' }, documentos: { pendientes: 1, observados: 0, total: 4 } }).texto, 'Te falta 1 documento obligatorio.');
    assert.equal(loQueSigue({ ...base, proximoPaso: { codigo: 'CARGAR_DOCUMENTOS' }, documentos: { pendientes: 3, observados: 0, total: 4 } }).texto, 'Te faltan 3 documentos obligatorios.');
    assert.equal(loQueSigue({ ...base, proximoPaso: { codigo: 'SUBSANAR_DOCUMENTOS' }, documentos: { pendientes: 0, observados: 2, total: 4 } }).etiqueta, '2 documentos observados');
  });

  test('sin nada que hacer dice en qué está y ofrece hablar con la asesora', () => {
    const revision = loQueSigue({ ...base, paso: { codigo: 'DOCUMENTACION' }, proximoPaso: { codigo: 'ESPERAR_ASESORA' }, expediente: { estado: 'EN_REVISION' } });
    assert.deepEqual([revision.titulo, revision.accion, revision.enlace?.href, revision.etiqueta], ['Estamos revisando tu expediente', null, '/mi-postulacion/documentos', 'En revisión']);
    const evaluacion = loQueSigue({ ...base, paso: { codigo: 'EVALUACION_ACADEMICA' }, proximoPaso: { codigo: 'ESPERAR_ASESORA' }, expediente: { estado: 'REVISADO' } });
    assert.equal(evaluacion.titulo, 'La universidad está evaluando tus estudios');
    const espera = loQueSigue({ ...base, proximoPaso: { codigo: 'ESPERAR_ASESORA' } });
    assert.deepEqual([espera.titulo, espera.contacto], ['Tu asesora te va a contactar con el próximo paso', true]);
  });

  test('una postulación cerrada no ofrece acciones; una en pausa sigue su próximo paso, sin cartel', () => {
    const cerrada = loQueSigue({ ...base, situacion: 'CERRADA', proximoPaso: null });
    assert.deepEqual([cerrada.titulo, cerrada.accion, cerrada.contacto, cerrada.etiqueta], ['Tu postulación está cerrada', null, true, 'Cerrada']);
    const pausa = loQueSigue({ ...base, situacion: 'EN_PAUSA', proximoPaso: { codigo: 'COMPLETAR_PRECALIFICADOR' } });
    assert.deepEqual([pausa.titulo, pausa.etiqueta], ['Responde las preguntas sobre tus estudios', null]);
  });
});

test('cuerpo de autorización de subida: la categoría viaja solo cuando está presente', () => {
  const base = { requisito: 'TITULO', nombreArchivo: 'a.pdf', tipo: 'application/pdf', tamano: 10 };
  assert.deepEqual(armarCuerpoSubida(base), base);
  assert.deepEqual(armarCuerpoSubida({ ...base, categoria: undefined }), base);
  assert.deepEqual(armarCuerpoSubida({ ...base, categoria: '' }), base);
  assert.deepEqual(
    armarCuerpoSubida({ ...base, requisito: 'ADICIONAL', categoria: 'CV' }),
    { ...base, requisito: 'ADICIONAL', categoria: 'CV' }
  );
});

test('categoría de subida: ausente es válida; presente debe ser un texto corto', () => {
  assert.equal(categoriaSubidaValida(undefined), true);
  assert.equal(categoriaSubidaValida(null), true);
  assert.equal(categoriaSubidaValida('CV'), true);
  assert.equal(categoriaSubidaValida(''), false);
  assert.equal(categoriaSubidaValida(7), false);
  assert.equal(categoriaSubidaValida({}), false);
  assert.equal(categoriaSubidaValida('X'.repeat(65)), false);
});

test('reemplazo de un adicional observado (11/12/2026): reemplaza viaja solo cuando está presente', () => {
  const base = { requisito: 'ADICIONAL', nombreArchivo: 'a.pdf', tipo: 'application/pdf', tamano: 10, categoria: 'CURSOS' };
  assert.deepEqual(armarCuerpoSubida({ ...base, reemplaza: undefined }), base);
  assert.deepEqual(armarCuerpoSubida({ ...base, reemplaza: '' }), base);
  assert.deepEqual(armarCuerpoSubida({ ...base, reemplaza: 'd-1' }), { ...base, reemplaza: 'd-1' });
  assert.equal(reemplazaSubidaValido(undefined), true);
  assert.equal(reemplazaSubidaValido('9b2f6c1e-0d6a-4a39-9d43-2f0a3d1b7e55'), true);
  assert.equal(reemplazaSubidaValido(''), false);
  assert.equal(reemplazaSubidaValido(7), false);
  assert.equal(reemplazaSubidaValido('X'.repeat(65)), false);
});

test('subida: un reemplazo que perdió la carrera muestra el mensaje del servidor, no el genérico de 409', () => {
  assert.equal(
    mensajeErrorSubida(409, 'REPLACEMENT_NOT_ALLOWED', 'Este documento adicional ya no admite un reemplazo.'),
    'Este documento adicional ya no admite un reemplazo. Para intentarlo de nuevo, debes volver a seleccionar el archivo.'
  );
  assert.match(mensajeErrorSubida(409, 'UPLOAD_NOT_ALLOWED', 'x'), /^No está habilitada la carga/);
});

test('subida: desde la lista de hojas el reintento no pide volver a elegir el archivo', () => {
  const msg = mensajeErrorSubida(413, 'TOO_LARGE', undefined, 'Puedes volver a intentarlo.');
  assert.equal(msg, 'El archivo excede el tamaño máximo permitido (10 MB). Puedes volver a intentarlo.');
});
