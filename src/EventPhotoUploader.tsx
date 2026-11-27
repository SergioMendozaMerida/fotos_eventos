import { useRef, useState, type ChangeEvent } from 'react';

const API_URL =
  import.meta.env.VITE_PHOTO_UPLOAD_API_URL;

// Ajustes de redimensionado y calidad para eventos
const MAX_DIMENSION = 1920; // Máximo en ancho o alto (px)
const JPEG_QUALITY = 0.82; // 0.0 a 1.0 (0.82 reduce peso manteniendo buena nitidez)

type UploadStatus = 'ready' | 'uploading' | 'success' | 'error';

interface UploadItem {
  id: string;
  originalName: string;
  originalSize: number;
  outputSize: number;
  filename: string;
  mimeType: string;
  base64: string;
  previewUrl: string;
  status: UploadStatus;
  message: string;
}

interface ProcessedImage {
  base64: string;
  mimeType: string;
  filename: string;
  outputSize: number;
  previewUrl: string;
}

interface UploadStatusPayload {
  status?: 'success' | 'error';
  message?: string;
}

interface EventPhotoUploaderProps {
  eventTitle?: string;
}

function generateUuid(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, (c) => {
    const r = (Math.random() * 16) | 0;
    const v = c === 'x' ? r : (r & 0x3) | 0x8;
    return v.toString(16);
  });
}

function formatBytes(bytes: number): string {
  if (!bytes && bytes !== 0) return '';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

function renameToJpeg(originalName: string): string {
  const dotIndex = originalName.lastIndexOf('.');
  const baseName = dotIndex > 0 ? originalName.slice(0, dotIndex) : originalName;
  return `${baseName}.jpg`;
}

/**
 * Redimensiona y comprime levemente la imagen usando Canvas.
 * Devuelve { base64, mimeType, filename, outputSize, previewUrl }.
 */
async function processImageFile(file: File): Promise<ProcessedImage> {
  const objectUrl = URL.createObjectURL(file);

  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const image = new Image();
      image.onload = () => resolve(image);
      image.onerror = () =>
        reject(
          new Error(
            'No se pudo procesar esta imagen en el navegador (si es HEIC de iPhone, prueba cambiar la cámara a "Más compatible").'
          )
        );
      image.src = objectUrl;
    });

    let { width, height } = img;

    if (width > MAX_DIMENSION || height > MAX_DIMENSION) {
      if (width >= height) {
        height = Math.round((height * MAX_DIMENSION) / width);
        width = MAX_DIMENSION;
      } else {
        width = Math.round((width * MAX_DIMENSION) / height);
        height = MAX_DIMENSION;
      }
    }

    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;

    const ctx = canvas.getContext('2d');
    if (!ctx) {
      throw new Error('No se pudo inicializar el lienzo para redimensionar.');
    }

    ctx.drawImage(img, 0, 0, width, height);

    const mimeType = 'image/jpeg';
    const dataUrl = canvas.toDataURL(mimeType, JPEG_QUALITY);
    const base64 = dataUrl.split(',')[1] || '';

    // Estimación aproximada del peso en bytes del Base64 resultante
    const padding = base64.endsWith('==') ? 2 : base64.endsWith('=') ? 1 : 0;
    const outputSize = Math.max(0, Math.floor((base64.length * 3) / 4) - padding);

    return {
      base64,
      mimeType,
      filename: renameToJpeg(file.name),
      outputSize,
      previewUrl: dataUrl,
    };
  } finally {
    URL.revokeObjectURL(objectUrl);
  }
}

/**
 * Consulta el estado en Apps Script vía JSONP.
 */
function checkUploadStatusJsonp(
  requestId: string,
  timeoutMs = 4000
): Promise<UploadStatusPayload | null> {
  return new Promise<UploadStatusPayload | null>((resolve) => {
    const callbackName = `cb_status_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
    const script = document.createElement('script');
    const statusWindow = window as unknown as Record<string, unknown>;

    let settled = false;
    const finish = (value: UploadStatusPayload | null) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      if (script.parentNode) {
        script.parentNode.removeChild(script);
      }
      delete statusWindow[callbackName];
      resolve(value);
    };

    const timer = setTimeout(() => {
      finish(null);
    }, timeoutMs);

    statusWindow[callbackName] = (payload: UploadStatusPayload) => {
      finish(payload);
    };

    const url = `${API_URL}?action=status&requestId=${encodeURIComponent(
      requestId
    )}&callback=${encodeURIComponent(callbackName)}`;

    script.src = url;
    script.onerror = () => finish(null);
    document.body.appendChild(script);
  });
}

export default function EventPhotoUploader({
  eventTitle = 'Mis XV años',
}: EventPhotoUploaderProps) {
  const fileInputRef = useRef<HTMLInputElement>(null);
  const [items, setItems] = useState<UploadItem[]>([]);
  const [isUploading, setIsUploading] = useState<boolean>(false);

  const handleSelectFiles = async (event: ChangeEvent<HTMLInputElement>) => {
    const selectedFiles = Array.from(event.target.files || []);
    if (!selectedFiles.length) return;

    const prepared: UploadItem[] = [];

    for (const file of selectedFiles) {
      const id = generateUuid();
      if (!file.type.startsWith('image/')) {
        prepared.push({
          id,
          originalName: file.name,
          originalSize: file.size,
          outputSize: 0,
          filename: file.name,
          mimeType: file.type,
          base64: '',
          previewUrl: '',
          status: 'error',
          message: 'El archivo seleccionado no es una imagen válida.',
        });
        continue;
      }

      try {
        const processed = await processImageFile(file);
        prepared.push({
          id,
          originalName: file.name,
          originalSize: file.size,
          outputSize: processed.outputSize,
          filename: processed.filename,
          mimeType: processed.mimeType,
          base64: processed.base64,
          previewUrl: processed.previewUrl,
          status: 'ready',
          message: 'Lista para subir',
        });
      } catch (err) {
        const message =
          err instanceof Error ? err.message : 'Error al procesar imagen.';
        prepared.push({
          id,
          originalName: file.name,
          originalSize: file.size,
          outputSize: 0,
          filename: file.name,
          mimeType: file.type,
          base64: '',
          previewUrl: '',
          status: 'error',
          message,
        });
      }
    }

    setItems((prev) => [...prev, ...prepared]);
    event.target.value = '';
  };

  const updateItem = (id: string, patch: Partial<UploadItem>): void => {
    setItems((prev) =>
      prev.map((item) => (item.id === id ? { ...item, ...patch } : item))
    );
  };

  const removeItem = (id: string): void => {
    setItems((prev) => prev.filter((item) => item.id !== id));
  };

  const uploadSingleItem = async (item: UploadItem): Promise<void> => {
    updateItem(item.id, { status: 'uploading', message: 'Subiendo...' });

    const formData = new URLSearchParams();
    formData.append('requestId', item.id);
    formData.append('filename', item.filename);
    formData.append('mimeType', item.mimeType);
    formData.append('base64', item.base64);

    try {
      await fetch(API_URL, {
        method: 'POST',
        mode: 'no-cors',
        body: formData,
      });

      // Pequeña espera y verificación de estado vía JSONP
      await new Promise<void>((resolve) => setTimeout(resolve, 1200));

      for (let attempt = 0; attempt < 4; attempt++) {
        const statusResp = await checkUploadStatusJsonp(item.id);
        if (statusResp?.status === 'success') {
          updateItem(item.id, {
            status: 'success',
            message: '¡Subida al álbum!',
          });
          return;
        }
        if (statusResp?.status === 'error') {
          updateItem(item.id, {
            status: 'error',
            message: statusResp.message || 'Error al guardar en Drive.',
          });
          return;
        }
        await new Promise<void>((resolve) => setTimeout(resolve, 1200));
      }

      // Si el sondeo no confirmó en ese lapso pero el POST salió sin error de red
      updateItem(item.id, {
        status: 'success',
        message: 'Enviada (procesando en Drive)',
      });
    } catch {
      updateItem(item.id, {
        status: 'error',
        message: 'Error de conexión al enviar.',
      });
    }
  };

  const handleUploadAll = async (): Promise<void> => {
    if (isUploading) return;

    const pendingItems = items.filter(
      (item) => item.status === 'ready' || item.status === 'error'
    ).filter((item) => Boolean(item.base64));

    if (!pendingItems.length) return;

    setIsUploading(true);
    try {
      for (const item of pendingItems) {
        await uploadSingleItem(item);
      }
    } finally {
      setIsUploading(false);
    }
  };

  const readyCount = items.filter(
    (i) => (i.status === 'ready' || i.status === 'error') && Boolean(i.base64)
  ).length;
  const successCount = items.filter((i) => i.status === 'success').length;

  return (
    <main className="relative min-h-screen overflow-hidden bg-[#fbf7f5] px-4 py-10 text-[#392a34] sm:px-6 sm:py-16">
      <div aria-hidden="true" className="pointer-events-none absolute inset-0 overflow-hidden">
        <div className="absolute -left-36 -top-40 h-96 w-96 rounded-full bg-[#f5e5e9] opacity-70 blur-3xl" />
        <div className="absolute -right-36 top-1/3 h-96 w-96 rounded-full bg-[#f4eadb] opacity-70 blur-3xl" />
      </div>
      <div className="relative mx-auto max-w-3xl">
        <header className="mb-9 text-center sm:mb-12">
          <div className="mb-5 inline-flex items-center gap-3 text-[11px] font-semibold uppercase tracking-[0.3em] text-[#a46a7d]">
            <span className="h-px w-8 bg-[#d5a9b5]" />
            Una noche para recordar
            <span className="h-px w-8 bg-[#d5a9b5]" />
          </div>
          <h1 className="font-serif text-5xl font-normal leading-[1.05] tracking-tight text-[#432d3a] sm:text-6xl">
            {eventTitle}
            <span className="mt-2 block text-3xl italic text-[#a46a7d] sm:text-4xl">
              desde tus ojos
            </span>
          </h1>
          <p className="mx-auto mt-5 max-w-xl text-sm leading-7 text-[#786973] sm:text-base">
            Cada foto cuenta una forma distinta de vivir esta noche. Comparte tus
            recuerdos y hagamos juntos un álbum inolvidable.
          </p>
        </header>

        <section className="rounded-[2rem] border border-white/80 bg-white/90 p-5 shadow-[0_24px_80px_-32px_rgba(101,57,76,0.28)] backdrop-blur sm:p-9">
          <div className="mb-6 flex items-start gap-4">
            <div className="flex h-12 w-12 shrink-0 items-center justify-center rounded-2xl bg-[#f8edf0] text-[#a46a7d]">
              <svg aria-hidden="true" viewBox="0 0 24 24" fill="none" className="h-6 w-6">
                <path d="M4 7.5h3l1.5-2h7l1.5 2h3v11H4v-11Z" stroke="currentColor" strokeWidth="1.5" strokeLinejoin="round" />
                <circle cx="12" cy="13" r="3.5" stroke="currentColor" strokeWidth="1.5" />
                <path d="M18 10h.01" stroke="currentColor" strokeWidth="2" strokeLinecap="round" />
              </svg>
            </div>
            <div>
              <h2 className="font-serif text-xl text-[#432d3a] sm:text-2xl">
                Un recuerdo desde tu mirada
              </h2>
              <p className="mt-1 text-sm leading-6 text-[#887982]">
                Elige tus fotos favoritas; nosotros las guardamos en el álbum de
                esta celebración.
              </p>
            </div>
          </div>

          <input
            ref={fileInputRef}
            type="file"
            accept="image/*"
            multiple
            onChange={handleSelectFiles}
            disabled={isUploading}
            className="hidden"
          />

          <div className="rounded-2xl border border-dashed border-[#dfc4cd] bg-[#fdf9fa] px-5 py-8 text-center sm:py-10">
            <div className="mx-auto mb-4 flex h-14 w-14 items-center justify-center rounded-full bg-white text-[#a46a7d] shadow-sm ring-1 ring-[#f0e2e6]">
              <svg aria-hidden="true" viewBox="0 0 24 24" fill="none" className="h-6 w-6">
                <path d="M12 16V4m0 0L7.5 8.5M12 4l4.5 4.5M5 14.5v4A1.5 1.5 0 0 0 6.5 20h11a1.5 1.5 0 0 0 1.5-1.5v-4" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" />
              </svg>
            </div>
            <p className="font-medium text-[#513b48]">Tus fotos hacen especial este recuerdo</p>
            <p className="mt-1 text-xs text-[#9a8b93] sm:text-sm">
              Puedes seleccionar varias imágenes a la vez
            </p>
            <button
              type="button"
              onClick={() => fileInputRef.current?.click()}
              disabled={isUploading}
              className="mt-5 inline-flex min-h-11 items-center justify-center rounded-full border border-[#d9b8c2] bg-white px-6 py-2.5 text-sm font-semibold text-[#855367] transition hover:border-[#a46a7d] hover:bg-[#fcf4f6] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#a46a7d] disabled:cursor-not-allowed disabled:opacity-50"
            >
              Elegir fotos
            </button>
            <p className="mt-3 text-[11px] text-[#a99da3]">
              JPG, PNG y otros formatos de imagen
            </p>
          </div>

          {items.length > 0 && (
            <div className="mt-6">
              <div className="flex items-center justify-between gap-3">
                <div>
                  <h3 className="text-sm font-semibold text-[#513b48]">
                    Tus recuerdos
                  </h3>
                  <p className="mt-0.5 text-xs text-[#9a8b93]">
                    {items.length} {items.length === 1 ? 'foto seleccionada' : 'fotos seleccionadas'}
                  </p>
                </div>
                <span className="rounded-full bg-[#f8edf0] px-3 py-1 text-xs font-medium text-[#855367]">
                  {successCount} subidas
                </span>
              </div>

              <ul className="mt-3 space-y-2.5" aria-live="polite">
                {items.map((item) => (
                  <li
                    key={item.id}
                    className="flex min-w-0 items-center gap-3 rounded-2xl border border-[#f0e8eb] bg-white p-2.5 sm:gap-4 sm:p-3"
                  >
                    {item.previewUrl ? (
                      <img
                        src={item.previewUrl}
                        alt={item.filename}
                        className="h-14 w-14 shrink-0 rounded-xl bg-[#f5edef] object-cover"
                      />
                    ) : (
                      <div className="flex h-14 w-14 shrink-0 items-center justify-center rounded-xl bg-[#f8edf0] text-[10px] font-semibold tracking-wider text-[#a46a7d]">
                        FOTO
                      </div>
                    )}
                    <div className="min-w-0 flex-1">
                      <p className="truncate text-sm font-medium text-[#513b48]">
                        {item.filename}
                      </p>
                      <p className="mt-0.5 text-xs text-[#9a8b93]">
                        {formatBytes(item.originalSize)}
                        {item.outputSize > 0 && ` · optimizada a ${formatBytes(item.outputSize)}`}
                      </p>
                      <p
                        className={`mt-1 text-xs font-medium ${
                          item.status === 'success'
                            ? 'text-emerald-700'
                            : item.status === 'error'
                              ? 'text-rose-700'
                              : item.status === 'uploading'
                                ? 'text-[#855367]'
                                : 'text-[#8b7b84]'
                        }`}
                      >
                        {item.message}
                      </p>
                    </div>
                    {!isUploading && item.status !== 'uploading' && (
                      <button
                        type="button"
                        onClick={() => removeItem(item.id)}
                        aria-label={`Quitar ${item.filename}`}
                        className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full text-lg text-[#ad9ca4] transition hover:bg-[#fbf0f3] hover:text-[#855367] focus-visible:outline-2 focus-visible:outline-[#a46a7d]"
                      >
                        ×
                      </button>
                    )}
                  </li>
                ))}
              </ul>
            </div>
          )}

          <button
            type="button"
            onClick={handleUploadAll}
            disabled={isUploading || readyCount === 0}
            className="mt-6 inline-flex min-h-12 w-full items-center justify-center gap-2 rounded-full bg-[#855367] px-6 py-3 text-sm font-semibold text-white shadow-[0_8px_20px_-8px_rgba(133,83,103,0.7)] transition hover:bg-[#704356] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#855367] disabled:cursor-not-allowed disabled:bg-[#d8c8ce] disabled:shadow-none"
          >
            {isUploading ? (
              <>
                <span className="h-4 w-4 animate-spin rounded-full border-2 border-white/40 border-t-white" />
                Guardando tus recuerdos...
              </>
            ) : readyCount > 0 ? (
              `Compartir ${readyCount} ${readyCount === 1 ? 'foto' : 'fotos'}`
            ) : (
              'Elige tus fotos para compartir'
            )}
          </button>
          <p className="mt-3 text-center text-[11px] leading-5 text-[#a99da3]">
            Las imágenes se optimizan automáticamente para que subirlas sea más rápido.
          </p>
        </section>

        <p className="mt-7 text-center font-serif text-sm italic text-[#a18490]">
          Gracias por ser parte de una noche inolvidable
        </p>
      </div>
    </main>
  );
}