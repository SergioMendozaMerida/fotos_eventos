import { useRef, useState } from 'react';

const API_URL =
  'https://script.google.com/macros/s/AKfycbx0xEupwnjHYMcwv0apUCRiDlvwbCKRRF9Bd7UcDF_cXjD5D_VFJVDagVI2OsRdTmCsQQ/exec';

// Ajustes de redimensionado y calidad para eventos
const MAX_DIMENSION = 1920; // Máximo en ancho o alto (px)
const JPEG_QUALITY = 0.82; // 0.0 a 1.0 (0.82 reduce peso manteniendo buena nitidez)

function generateUuid() {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, (c) => {
    const r = (Math.random() * 16) | 0;
    const v = c === 'x' ? r : (r & 0x3) | 0x8;
    return v.toString(16);
  });
}

function formatBytes(bytes) {
  if (!bytes && bytes !== 0) return '';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

function renameToJpeg(originalName) {
  const dotIndex = originalName.lastIndexOf('.');
  const baseName = dotIndex > 0 ? originalName.slice(0, dotIndex) : originalName;
  return `${baseName}.jpg`;
}

/**
 * Redimensiona y comprime levemente la imagen usando Canvas.
 * Devuelve { base64, mimeType, filename, outputSize, previewUrl }.
 */
async function processImageFile(file) {
  const objectUrl = URL.createObjectURL(file);

  try {
    const img = await new Promise((resolve, reject) => {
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
function checkUploadStatusJsonp(requestId, timeoutMs = 4000) {
  return new Promise((resolve) => {
    const callbackName = `cb_status_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
    const script = document.createElement('script');

    let settled = false;
    const finish = (value) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      if (script.parentNode) {
        script.parentNode.removeChild(script);
      }
      delete window[callbackName];
      resolve(value);
    };

    const timer = setTimeout(() => {
      finish(null);
    }, timeoutMs);

    window[callbackName] = (payload) => {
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
  eventTitle = 'Comparte tus fotos del evento',
}) {
  const fileInputRef = useRef(null);
  const [items, setItems] = useState([]);
  const [isUploading, setIsUploading] = useState(false);

  const handleSelectFiles = async (event) => {
    const selectedFiles = Array.from(event.target.files || []);
    if (!selectedFiles.length) return;

    const prepared = [];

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
          message: err.message || 'Error al procesar imagen.',
        });
      }
    }

    setItems((prev) => [...prev, ...prepared]);
    event.target.value = '';
  };

  const updateItem = (id, patch) => {
    setItems((prev) =>
      prev.map((item) => (item.id === id ? { ...item, ...patch } : item))
    );
  };

  const removeItem = (id) => {
    setItems((prev) => prev.filter((item) => item.id !== id));
  };

  const uploadSingleItem = async (item) => {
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
      await new Promise((r) => setTimeout(r, 1200));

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
        await new Promise((r) => setTimeout(r, 1200));
      }

      // Si el sondeo no confirmó en ese lapso pero el POST salió sin error de red
      updateItem(item.id, {
        status: 'success',
        message: 'Enviada (procesando en Drive)',
      });
    } catch (err) {
      updateItem(item.id, {
        status: 'error',
        message: 'Error de conexión al enviar.',
      });
    }
  };

  const handleUploadAll = async () => {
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
    <div className="max-w-xl mx-auto p-4 font-sans text-slate-800">
      <div className="bg-white border border-slate-200 rounded-2xl p-5 shadow-sm">
        <h2 className="text-xl font-bold text-slate-900">{eventTitle}</h2>
        <p className="text-sm text-slate-500 mt-1">
          Las fotos se optimizan automáticamente (máx. {MAX_DIMENSION}px, calidad{' '}
          {Math.round(JPEG_QUALITY * 100)}%) para subir rápido sin perder detalle.
        </p>

        <input
          ref={fileInputRef}
          type="file"
          accept="image/*"
          multiple
          onChange={handleSelectFiles}
          disabled={isUploading}
          className="hidden"
        />

        <div className="mt-4 flex flex-wrap gap-3">
          <button
            type="button"
            onClick={() => fileInputRef.current?.click()}
            disabled={isUploading}
            className="px-4 py-2.5 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-800 font-medium text-sm transition disabled:opacity-50 cursor-pointer"
          >
            Seleccionar fotos
          </button>

          <button
            type="button"
            onClick={handleUploadAll}
            disabled={isUploading || readyCount === 0}
            className="px-4 py-2.5 rounded-xl bg-blue-600 hover:bg-blue-700 text-white font-medium text-sm transition disabled:opacity-50 cursor-pointer"
          >
            {isUploading
              ? 'Subiendo...'
              : readyCount > 0
              ? `Subir ${readyCount} ${readyCount === 1 ? 'foto' : 'fotos'}`
              : 'Nada por subir'}
          </button>
        </div>

        {items.length > 0 && (
          <div className="mt-3 text-xs text-slate-500 flex justify-between">
            <span>Seleccionadas: {items.length}</span>
            <span>Subidas: {successCount}</span>
          </div>
        )}

        {items.length > 0 && (
          <ul className="mt-4 space-y-3">
            {items.map((item) => (
              <li
                key={item.id}
                className="flex items-center gap-3 p-2.5 rounded-xl border border-slate-100 bg-slate-50"
              >
                {item.previewUrl ? (
                  <img
                    src={item.previewUrl}
                    alt={item.filename}
                    className="w-14 h-14 object-cover rounded-lg shrink-0 bg-slate-200"
                  />
                ) : (
                  <div className="w-14 h-14 rounded-lg shrink-0 bg-slate-200 flex items-center justify-center text-xs text-slate-500">
                    IMG
                  </div>
                )}

                <div className="min-w-0 flex-1">
                  <p className="text-sm font-medium text-slate-900 truncate">
                    {item.filename}
                  </p>
                  <p className="text-xs text-slate-500">
                    {formatBytes(item.originalSize)}
                    {item.outputSize > 0 && ` → ~${formatBytes(item.outputSize)}`}
                  </p>
                  <p
                    className={`text-xs mt-0.5 font-medium ${
                      item.status === 'success'
                        ? 'text-emerald-600'
                        : item.status === 'error'
                        ? 'text-rose-600'
                        : item.status === 'uploading'
                        ? 'text-blue-600'
                        : 'text-slate-600'
                    }`}
                  >
                    {item.message}
                  </p>
                </div>

                {!isUploading && item.status !== 'uploading' && (
                  <button
                    type="button"
                    onClick={() => removeItem(item.id)}
                    className="text-xs text-slate-400 hover:text-rose-600 px-2 py-1 cursor-pointer"
                    title="Quitar"
                  >
                    ✕
                  </button>
                )}
              </li>
            ))}
          </ul>
        )}
      </div>
    </div>
  );
}