import { useEffect, useRef, useState, type DragEvent } from 'react';
import { inspectImageBytes, MAX_IMAGE_BYTES, type SupportedImageMime } from '../utils/imageValidation';

export interface UploadedImageInfo {
  fileName: string;
  mimeType: SupportedImageMime;
  encodedBytes: number;
  width: number;
  height: number;
  selectedAt: string;
}
export interface ValidatedLocalImage extends UploadedImageInfo {
  dataUrl: string;
}

export async function validateLocalImage(file: File): Promise<ValidatedLocalImage> {
  if (file.size < 16 || file.size > MAX_IMAGE_BYTES) {
    throw new Error('Choose a non-empty JPEG, PNG or WebP image up to 10 MiB.');
  }
  const buffer = await file.arrayBuffer();
  const header = inspectImageBytes(new Uint8Array(buffer));
  const declared = file.type.toLowerCase();
  const normalizedType = declared === 'image/jpg' ? 'image/jpeg' : declared;
  if (normalizedType && normalizedType !== 'application/octet-stream' && normalizedType !== header.mimeType) {
    throw new Error('The file type does not match its image content.');
  }

  // Decode locally before accepting the file. A temporary object URL is
  // released even if decoding fails; the original bytes remain intact.
  const blob = new Blob([buffer], { type: header.mimeType });
  const url = URL.createObjectURL(blob);
  let width = 0, height = 0;
  try {
    const image = new Image();
    if (typeof image.decode === 'function') {
      image.src = url;
      await image.decode();
    } else {
      await new Promise<void>((resolve, reject) => {
        image.onload = () => resolve();
        image.onerror = () => reject(new Error('Image decode failed.'));
        image.src = url;
      });
    }
    width = image.naturalWidth;
    height = image.naturalHeight;
    // Browser EXIF orientation can swap the displayed dimensions.
    const matches = (width === header.width && height === header.height) ||
      (width === header.height && height === header.width);
    if (!width || !height || !matches) throw new Error('Decoded size differs from the image header.');
  } catch {
    throw new Error('The image could not be decoded at its declared dimensions. It may be damaged or unsupported by this browser.');
  } finally {
    URL.revokeObjectURL(url);
  }

  const dataUrl = await new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => typeof reader.result === 'string' && reader.result.startsWith('data:' + header.mimeType + ';base64,')
      ? resolve(reader.result) : reject(new Error('Could not prepare image bytes.'));
    reader.onerror = () => reject(new Error('Could not read image bytes.'));
    reader.onabort = () => reject(new Error('Image reading was cancelled.'));
    reader.readAsDataURL(blob);
  });
  return { dataUrl, fileName: file.name, mimeType: header.mimeType, encodedBytes: file.size,
    width, height, selectedAt: new Date().toISOString() };
}

export function LocalImageUpload({ label, onImage, onBusyChange, currentFile, hasExistingImage = false, disabled = false }: {
  label: string;
  onImage: (image: ValidatedLocalImage) => void;
  onBusyChange?: (busy: boolean) => void;
  currentFile?: UploadedImageInfo | null;
  hasExistingImage?: boolean;
  disabled?: boolean;
}) {
  const inputRef = useRef<HTMLInputElement>(null);
  const generation = useRef(0);
  const mounted = useRef(false);
  const busyRef = useRef(false);
  const busyCallback = useRef(onBusyChange);
  busyCallback.current = onBusyChange;
  const imageCallback = useRef(onImage);
  imageCallback.current = onImage;
  const [busy, setBusy] = useState(false);
  const [dragging, setDragging] = useState(false);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
      generation.current++;
      if (busyRef.current) {
        busyRef.current = false;
        busyCallback.current?.(false);
      }
    };
  }, []);
  const accept = async (files: FileList | null) => {
    if (disabled || busyRef.current || !files || !files.length) return;
    if (files.length !== 1) {
      setError('Select one image at a time. The previous image has been retained.');
      return;
    }
    const ticket = ++generation.current;
    busyRef.current = true;
    setBusy(true);
    busyCallback.current?.(true);
    setError(null);
    try {
      const validated = await validateLocalImage(files[0]);
      if (mounted.current && ticket === generation.current) imageCallback.current(validated);
    } catch (err) {
      if (mounted.current && ticket === generation.current) {
        setError((err instanceof Error ? err.message : 'Unable to import image.') + (hasExistingImage ? ' The previous image has been retained.' : ''));
      }
    } finally {
      if (mounted.current && ticket === generation.current) {
        busyRef.current = false;
        setBusy(false);
        busyCallback.current?.(false);
      }
    }
  };
  const drop = (event: DragEvent<HTMLDivElement>) => {
    event.preventDefault();
    event.stopPropagation();
    setDragging(false);
    if (!disabled) void accept(event.dataTransfer.files);
  };
  return (
    <div className="space-y-2 text-xs">
      <div className={`space-y-2 border border-dashed p-4 text-center ${dragging && !disabled && !busy ? 'border-sky-400 bg-sky-500/10' : 'border-[#354663] bg-[#080d16]'}`}
        onDragOver={(event) => { event.preventDefault(); event.dataTransfer.dropEffect = disabled || busy ? 'none' : 'copy'; if (!disabled && !busy) setDragging(true); }}
        onDragLeave={(event) => { if (!(event.relatedTarget instanceof Node) || !event.currentTarget.contains(event.relatedTarget)) setDragging(false); }}
        onDrop={drop}>
        <p className="font-medium text-slate-100">{label}</p>
        <p className="text-slate-400">Drop one still image here, or choose a local file.</p>
        <button type="button" disabled={disabled || busy} onClick={() => inputRef.current?.click()} className="border border-sky-500 bg-sky-600 px-3 py-2 font-medium text-white disabled:opacity-50">
          {busy ? 'Validating image…' : hasExistingImage ? 'Replace image' : 'Choose image'}
        </button>
        <input ref={inputRef} type="file" accept=".jpg,.jpeg,.png,.webp,image/jpeg,image/png,image/webp" disabled={disabled || busy} className="sr-only" aria-label={label} onChange={(event) => { void accept(event.currentTarget.files); event.currentTarget.value = ''; }} />
        <p className="text-[11px] text-slate-500">JPEG, PNG, WebP · up to 10 MiB · 8192 px per side / 32 MP</p>
      </div>
      {busy && <p role="status" className="text-sky-300">Checking image structure and decoding locally…</p>}
      {error && <p role="alert" className="break-words text-amber-300">{error}</p>}
      {currentFile && <div className="space-y-1 border border-[#223047] bg-[#0b1220] p-2.5 text-xs">
        <p className="break-words font-medium text-slate-100">{currentFile.fileName}</p>
        <p className="font-mono text-slate-300">{currentFile.mimeType} · {currentFile.width} × {currentFile.height} px · {(currentFile.encodedBytes / 1024).toFixed(1)} KiB</p>
        <p className="text-emerald-400">Container checks and browser decode passed. Original file bytes retained.</p>
      </div>}
    </div>
  );
}
