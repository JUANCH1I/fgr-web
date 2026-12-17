// Lectura y achicado de fotos en el navegador, de a una y liberando la memoria en cada paso.
// La imagen se dibuja como la muestra el navegador, que ya aplica la orientación EXIF.

import { fotoCompleta, medidasFoto } from './unir-pure.ts';
import type { AbrirFoto } from './unir-pdf.ts';

async function decodificar(archivo: Blob): Promise<{ imagen: HTMLImageElement; liberar: () => void }> {
  if (!fotoCompleta(new Uint8Array(await archivo.arrayBuffer()))) throw new Error('foto cortada');
  const url = URL.createObjectURL(archivo);
  const imagen = new Image();
  const liberar = () => {
    imagen.src = '';
    URL.revokeObjectURL(url);
  };
  try {
    imagen.src = url;
    await imagen.decode();
    return { imagen, liberar };
  } catch (error) {
    liberar();
    throw error;
  }
}

function dibujar(lienzo: HTMLCanvasElement, imagen: HTMLImageElement, lado: number): void {
  const { ancho, alto } = medidasFoto(imagen.naturalWidth, imagen.naturalHeight, lado);
  lienzo.width = ancho;
  lienzo.height = alto;
  const contexto = lienzo.getContext('2d');
  if (!contexto) throw new Error('canvas 2d no disponible');
  contexto.fillStyle = '#FFFFFF'; // un PNG con transparencia saldría sobre negro
  contexto.fillRect(0, 0, ancho, alto);
  contexto.imageSmoothingQuality = 'high';
  contexto.drawImage(imagen, 0, 0, ancho, alto);
}

export const abrirFoto: AbrirFoto = async (archivo) => {
  const { imagen, liberar } = await decodificar(archivo);
  return {
    async codificar({ lado, calidad }) {
      const lienzo = document.createElement('canvas');
      try {
        dibujar(lienzo, imagen, lado);
        const jpeg = await new Promise<Blob | null>((resolve) => lienzo.toBlob(resolve, 'image/jpeg', calidad));
        if (!jpeg) throw new Error('no se pudo codificar la foto');
        return { bytes: new Uint8Array(await jpeg.arrayBuffer()), ancho: lienzo.width, alto: lienzo.height };
      } finally {
        lienzo.width = lienzo.height = 0; // Safari no devuelve la memoria del canvas hasta vaciarlo
      }
    },
    cerrar: liberar
  };
};

/**
 * La foto chica, como URL para un <img> (revocarla al sacarla). Falla si el navegador no puede leerla. No se dibuja en
 * un canvas de la página: en el Chrome 113 de Android ese canvas queda transparente al copiarle una imagen.
 */
export async function miniatura(archivo: Blob): Promise<string> {
  const foto = await abrirFoto(archivo);
  try {
    const { bytes } = await foto.codificar({ lado: 168, calidad: 0.8 });
    return URL.createObjectURL(new Blob([bytes as BlobPart], { type: 'image/jpeg' }));
  } finally {
    foto.cerrar();
  }
}
