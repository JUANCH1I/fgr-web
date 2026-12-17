// Comportamiento del diálogo «Unir las hojas» (marcado en components/UnirArchivos.astro): lista, orden y confirmación.

import { abrirFoto, miniatura } from './unir-foto.ts';
import { MOTIVO_FOTO_ILEGIBLE, clasificarArchivo, moverElemento, nombrePdfUnido, textoMegas, type TipoPieza } from './unir-pure.ts';

export type ResultadoSubida = { ok: true; nombre: string } | { ok: false; motivo: string };
export type MostrarEstado = (texto: string, cargando?: boolean) => void;

export interface OpcionesUnion {
  archivos: File[];
  /** Nombre del documento para el postulante; también nombra el PDF. */
  documento: string;
  subir: (archivo: File, estado: MostrarEstado) => Promise<ResultadoSubida>;
  alRecibir: (nombre: string) => void;
  /** La subida falló y el diálogo ya no está a la vista. */
  alFallarCerrado: (motivo: string) => void;
}

interface Item {
  archivo: File;
  tipo: TipoPieza | null;
  error: string | null;
  fila: HTMLLIElement;
}

export function abrirUnion({ archivos, documento, subir, alRecibir, alFallarCerrado }: OpcionesUnion): void {
  const dialogo = document.getElementById('dialogoUnir') as HTMLDialogElement;
  const pieza = <T extends HTMLElement>(nombre: string, raiz: ParentNode = dialogo) => raiz.querySelector<T>(`[data-unir="${nombre}"]`)!;
  const plantilla = document.getElementById('filaUnir') as HTMLTemplateElement;
  const lista = pieza<HTMLOListElement>('lista');
  const btnConfirmar = pieza<HTMLButtonElement>('confirmar');
  const btnCancelar = pieza<HTMLButtonElement>('cancelar');
  const btnAgregar = pieza<HTMLButtonElement>('agregar');
  const inputAgregar = pieza<HTMLInputElement>('archivos');
  const lineaEstado = pieza('estado');
  const anuncio = pieza('anuncio');

  // Cada apertura tiene su propia lista y sus propios escuchas: al cerrar se sueltan todos juntos.
  const apertura = new AbortController();
  const { signal } = apertura;
  let items: Item[] = [];
  let fase: 'lista' | 'preparando' | 'subiendo' = 'lista';
  let revisiones = Promise.resolve();

  const estado: MostrarEstado = (texto, cargando = false) => {
    if (signal.aborted) return;
    lineaEstado.textContent = texto;
    lineaEstado.dataset.cargando = String(cargando);
  };

  function cambiarFase(nueva: typeof fase) {
    fase = nueva;
    if (signal.aborted) return;
    const ocupado = fase !== 'lista';
    lista.inert = ocupado;
    btnAgregar.disabled = ocupado;
    btnCancelar.setAttribute('aria-disabled', String(fase === 'subiendo'));
    actualizar();
  }

  /** Números, extremos, avisos por archivo y texto del botón según cómo quedó la lista. */
  function actualizar() {
    items.forEach((item, i) => {
      const nombre = item.archivo.name;
      pieza('numero', item.fila).textContent = `${i + 1}.`;
      // aria-disabled y no disabled: el foco no se pierde al llegar a un extremo.
      const subirLugar = pieza('subir', item.fila);
      const bajarLugar = pieza('bajar', item.fila);
      subirLugar.setAttribute('aria-disabled', String(i === 0));
      bajarLugar.setAttribute('aria-disabled', String(i === items.length - 1));
      subirLugar.setAttribute('aria-label', `Subir un lugar: ${nombre}`);
      bajarLugar.setAttribute('aria-label', `Bajar un lugar: ${nombre}`);
      pieza('quitar', item.fila).setAttribute('aria-label', `Quitar: ${nombre}`);
      // Solo en la lista no hay nada que unir: el archivo se sube tal cual y los avisos sobre la unión no aplican.
      const error = items.length > 1 ? item.error : null;
      const aviso = pieza('error', item.fila);
      aviso.textContent = error ?? '';
      aviso.hidden = !error;
    });
    pieza('texto-confirmar').textContent = items.length === 1 ? 'Subir archivo' : 'Unir y subir';
    btnConfirmar.setAttribute('aria-disabled', String(fase !== 'lista' || items.length === 0));
  }

  // De a una por vez: decodificar varias fotos juntas agota la memoria de un teléfono modesto.
  function revisar(item: Item) {
    revisiones = revisiones.then(async () => {
      if (signal.aborted || !items.includes(item)) return;
      if (item.tipo === 'foto') {
        try {
          pieza<HTMLImageElement>('miniatura', item.fila).src = await miniatura(item.archivo);
        } catch {
          item.error = MOTIVO_FOTO_ILEGIBLE;
        }
      } else if (item.tipo === 'pdf') {
        try {
          const { revisarPdf } = await import('./unir-pdf.ts');
          item.error = await revisarPdf(item.archivo);
        } catch {
          // Sin conexión para cargar el armador: se vuelve a intentar, y se avisa, al confirmar.
        }
      }
      if (!signal.aborted) actualizar();
    });
  }

  function agregar(nuevos: File[]) {
    for (const archivo of nuevos) {
      const tipo = clasificarArchivo(archivo);
      const fila = (plantilla.content.firstElementChild as HTMLLIElement).cloneNode(true) as HTMLLIElement;
      const item: Item = { archivo, tipo, fila, error: tipo ? null : 'Formato no admitido. Quítalo: solo se pueden unir PDF, JPG y PNG.' };
      pieza('nombre', fila).textContent = archivo.name;
      pieza('detalle', fila).textContent = `${tipo === 'foto' ? 'Foto' : tipo === 'pdf' ? 'PDF' : 'Archivo'} · ${textoMegas(archivo.size)}`;
      pieza('miniatura', fila).hidden = tipo !== 'foto';
      pieza('icono', fila).hidden = tipo === 'foto';
      pieza('subir', fila).addEventListener('click', () => mover(item, -1));
      pieza('bajar', fila).addEventListener('click', () => mover(item, 1));
      pieza('quitar', fila).addEventListener('click', () => quitar(item));
      items.push(item);
      lista.append(fila);
      revisar(item);
    }
    estado('');
    actualizar();
  }

  function soltarMiniatura(fila: Element) {
    const { src } = pieza<HTMLImageElement>('miniatura', fila);
    if (src.startsWith('blob:')) URL.revokeObjectURL(src);
  }

  function mover(item: Item, paso: -1 | 1) {
    const desde = items.indexOf(item);
    items = moverElemento(items, desde, paso);
    const hasta = items.indexOf(item);
    if (hasta === desde) return;
    const boton = document.activeElement as HTMLElement | null;
    if (paso === -1) item.fila.previousElementSibling!.before(item.fila);
    else item.fila.nextElementSibling!.after(item.fila);
    boton?.focus(); // mover el nodo le saca el foco
    item.fila.scrollIntoView({ block: 'nearest' });
    actualizar();
    anuncio.textContent = `${item.archivo.name}: lugar ${hasta + 1} de ${items.length}.`;
  }

  function quitar(item: Item) {
    const lugar = items.indexOf(item);
    items = items.filter((otro) => otro !== item);
    soltarMiniatura(item.fila);
    item.fila.remove();
    estado('');
    actualizar();
    anuncio.textContent = `${item.archivo.name} quitado. ${items.length === 1 ? 'Queda 1 archivo' : `Quedan ${items.length} archivos`}.`;
    const vecino = items[Math.min(lugar, items.length - 1)];
    (vecino ? pieza('quitar', vecino.fila) : btnAgregar).focus();
  }

  async function unir(): Promise<File | null> {
    estado('Preparando los archivos…', true);
    await revisiones;
    if (signal.aborted) return null;
    if (items.some(({ error }) => error)) {
      estado('Quita los archivos señalados para continuar.');
      return null;
    }
    const { unirEnPdf } = await import('./unir-pdf.ts');
    const union = await unirEnPdf(items.map(({ tipo, archivo }) => ({ tipo: tipo!, archivo })), abrirFoto, {
      signal,
      avisar: (numero, total) => estado(`Preparando ${numero} de ${total}…`, true)
    });
    if (union.ok) return new File([union.pdf as BlobPart], nombrePdfUnido(documento), { type: 'application/pdf' });
    for (const { indice, motivo } of union.problemas ?? []) items[indice].error = motivo;
    estado(union.motivo);
    return null;
  }

  async function confirmar() {
    if (fase !== 'lista' || items.length === 0) return;
    cambiarFase('preparando');
    let archivo: File | null = null;
    try {
      archivo = items.length === 1 ? items[0].archivo : await unir();
    } catch {
      estado('No se pudo preparar el PDF. Revisa tu conexión y vuelve a intentarlo; si sigue igual, prueba con menos archivos.');
    }
    if (!archivo || signal.aborted) return cambiarFase('lista');

    cambiarFase('subiendo');
    const resultado = await subir(archivo, estado);
    if (resultado.ok) {
      dialogo.close();
      alRecibir(resultado.nombre);
    } else if (signal.aborted) {
      alFallarCerrado(resultado.motivo);
    } else {
      estado(resultado.motivo);
      cambiarFase('lista');
    }
  }

  btnConfirmar.addEventListener('click', confirmar, { signal });
  btnAgregar.addEventListener('click', () => inputAgregar.click(), { signal });
  inputAgregar.addEventListener('change', () => {
    agregar([...(inputAgregar.files ?? [])]);
    inputAgregar.value = '';
  }, { signal });
  // Cancelar y Escape hacen lo mismo. Con la subida en marcha ya no hay nada que deshacer: FGREC puede haberla recibido.
  btnCancelar.addEventListener('click', () => fase !== 'subiendo' && dialogo.close(), { signal });
  dialogo.addEventListener('cancel', (evento) => {
    // El selector de archivos también emite «cancel», y burbujea hasta aquí.
    if (evento.target === dialogo && fase === 'subiendo') evento.preventDefault();
  }, { signal });
  dialogo.addEventListener('close', () => {
    apertura.abort();
    lista.querySelectorAll('li').forEach(soltarMiniatura);
    lista.replaceChildren();
  }, { signal });

  pieza('documento').textContent = documento;
  anuncio.textContent = '';
  agregar(archivos);
  cambiarFase('lista');
  dialogo.showModal();
}
