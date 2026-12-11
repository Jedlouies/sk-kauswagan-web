import { useMemo, useRef, useState, type PointerEvent } from 'react';
import { Check, Minus, Plus, RotateCcw, X } from 'lucide-react';

interface AvatarCropDialogProps {
  imageUrl: string;
  onCancel: () => void;
  onConfirm: (croppedFile: File) => void | Promise<void>;
  busy?: boolean;
}

const VIEWPORT_SIZE = 280;

/** Square avatar cropper with draggable positioning and adjustable zoom. */
export function AvatarCropDialog({ imageUrl, onCancel, onConfirm, busy = false }: AvatarCropDialogProps) {
  const imageRef = useRef<HTMLImageElement | null>(null);
  const dragRef = useRef<{ pointerId: number; x: number; y: number; offsetX: number; offsetY: number } | null>(null);
  const [naturalSize, setNaturalSize] = useState({ width: 0, height: 0 });
  const [zoom, setZoom] = useState(1);
  const [offset, setOffset] = useState({ x: 0, y: 0 });
  const [isDragging, setIsDragging] = useState(false);
  const [error, setError] = useState('');

  const baseScale = useMemo(() => {
    if (!naturalSize.width || !naturalSize.height) return 1;
    return Math.max(VIEWPORT_SIZE / naturalSize.width, VIEWPORT_SIZE / naturalSize.height);
  }, [naturalSize]);
  const renderedWidth = naturalSize.width * baseScale * zoom;
  const renderedHeight = naturalSize.height * baseScale * zoom;
  const maxOffsetX = Math.max(0, (renderedWidth - VIEWPORT_SIZE) / 2);
  const maxOffsetY = Math.max(0, (renderedHeight - VIEWPORT_SIZE) / 2);

  const clampOffset = (next: { x: number; y: number }) => ({
    x: Math.min(maxOffsetX, Math.max(-maxOffsetX, next.x)),
    y: Math.min(maxOffsetY, Math.max(-maxOffsetY, next.y)),
  });

  const handlePointerDown = (event: PointerEvent<HTMLDivElement>) => {
    if (busy || !naturalSize.width) return;
    dragRef.current = { pointerId: event.pointerId, x: event.clientX, y: event.clientY, offsetX: offset.x, offsetY: offset.y };
    event.currentTarget.setPointerCapture(event.pointerId);
    setIsDragging(true);
  };

  const handlePointerMove = (event: PointerEvent<HTMLDivElement>) => {
    const drag = dragRef.current;
    if (!drag || drag.pointerId !== event.pointerId) return;
    setOffset(clampOffset({ x: drag.offsetX + event.clientX - drag.x, y: drag.offsetY + event.clientY - drag.y }));
  };

  const finishPointer = (event: PointerEvent<HTMLDivElement>) => {
    if (dragRef.current?.pointerId !== event.pointerId) return;
    dragRef.current = null;
    setIsDragging(false);
  };

  const handleZoom = (next: number) => {
    const bounded = Math.min(3, Math.max(1, next));
    const nextWidth = naturalSize.width * baseScale * bounded;
    const nextHeight = naturalSize.height * baseScale * bounded;
    const nextMaxX = Math.max(0, (nextWidth - VIEWPORT_SIZE) / 2);
    const nextMaxY = Math.max(0, (nextHeight - VIEWPORT_SIZE) / 2);
    setOffset((current) => ({
      x: Math.min(nextMaxX, Math.max(-nextMaxX, current.x)),
      y: Math.min(nextMaxY, Math.max(-nextMaxY, current.y)),
    }));
    setZoom(bounded);
  };

  const handleConfirm = async () => {
    const image = imageRef.current;
    if (!image || !naturalSize.width || !naturalSize.height) return;
    setError('');
    try {
      const scale = baseScale * zoom;
      const imageLeft = (VIEWPORT_SIZE - renderedWidth) / 2 + offset.x;
      const imageTop = (VIEWPORT_SIZE - renderedHeight) / 2 + offset.y;
      const sourceX = Math.max(0, -imageLeft / scale);
      const sourceY = Math.max(0, -imageTop / scale);
      const sourceSide = VIEWPORT_SIZE / scale;
      const canvas = document.createElement('canvas');
      canvas.width = 512;
      canvas.height = 512;
      const context = canvas.getContext('2d');
      if (!context) throw new Error('Your browser could not prepare the cropped image.');
      context.imageSmoothingEnabled = true;
      context.imageSmoothingQuality = 'high';
      context.drawImage(image, sourceX, sourceY, sourceSide, sourceSide, 0, 0, 512, 512);
      const blob = await new Promise<Blob>((resolve, reject) => {
        canvas.toBlob((result) => result ? resolve(result) : reject(new Error('Could not export the cropped photo.')), 'image/jpeg', 0.92);
      });
      const croppedFile = new File([blob], `profile-photo-${Date.now()}.jpg`, { type: 'image/jpeg' });
      await onConfirm(croppedFile);
    } catch (cropError) {
      setError(cropError instanceof Error ? cropError.message : 'Could not crop this profile picture.');
    }
  };

  return (
    <div className="fixed inset-0 z-[180] flex items-center justify-center bg-slate-950/60 p-3 sm:p-5" role="dialog" aria-modal="true" aria-label="Crop profile picture" onMouseDown={(event) => { if (event.target === event.currentTarget && !busy) onCancel(); }}>
      <div className="w-full max-w-md overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-2xl">
        <div className="flex items-center justify-between border-b border-slate-100 px-5 py-4">
          <div><h3 className="text-sm font-bold text-slate-900">Crop profile picture</h3><p className="mt-0.5 text-[11px] text-slate-500">Drag the photo to position it, then adjust the zoom.</p></div>
          <button type="button" onClick={onCancel} disabled={busy} aria-label="Close crop dialog" className="rounded-lg p-2 text-slate-500 hover:bg-slate-100 disabled:opacity-50"><X className="h-4 w-4" /></button>
        </div>
        <div className="flex flex-col items-center gap-4 p-5">
          <div
            className={`relative h-[280px] w-[280px] overflow-hidden rounded-full border-2 border-sky-500 bg-slate-100 touch-none ${isDragging ? 'cursor-grabbing' : 'cursor-grab'}`}
            onPointerDown={handlePointerDown}
            onPointerMove={handlePointerMove}
            onPointerUp={finishPointer}
            onPointerCancel={finishPointer}
          >
            <img
              ref={imageRef}
              src={imageUrl}
              alt="Crop preview"
              draggable={false}
              onLoad={(event) => { setNaturalSize({ width: event.currentTarget.naturalWidth, height: event.currentTarget.naturalHeight }); setZoom(1); setOffset({ x: 0, y: 0 }); }}
              className="pointer-events-none absolute max-w-none select-none"
              style={{ width: renderedWidth || VIEWPORT_SIZE, height: renderedHeight || VIEWPORT_SIZE, left: `calc(50% + ${offset.x}px)`, top: `calc(50% + ${offset.y}px)`, transform: 'translate(-50%, -50%)' }}
            />
          </div>
          <div className="w-full max-w-xs space-y-2">
            <div className="flex items-center justify-between text-xs font-medium text-slate-600"><span>Zoom</span><span>{Math.round(zoom * 100)}%</span></div>
            <div className="flex items-center gap-3">
              <button type="button" aria-label="Zoom out" disabled={busy || zoom <= 1} onClick={() => handleZoom(Math.max(1, zoom - 0.1))} className="rounded-lg border border-slate-300 bg-white p-2 text-slate-600 disabled:opacity-40"><Minus className="h-4 w-4" /></button>
              <input type="range" min="1" max="3" step="0.01" value={zoom} disabled={busy} onChange={(event) => handleZoom(Number(event.target.value))} className="min-w-0 flex-1 accent-sky-700" aria-label="Profile photo zoom" />
              <button type="button" aria-label="Zoom in" disabled={busy || zoom >= 3} onClick={() => handleZoom(Math.min(3, zoom + 0.1))} className="rounded-lg border border-slate-300 bg-white p-2 text-slate-600 disabled:opacity-40"><Plus className="h-4 w-4" /></button>
              <button type="button" aria-label="Reset crop" disabled={busy} onClick={() => { setZoom(1); setOffset({ x: 0, y: 0 }); }} className="rounded-lg border border-slate-300 bg-white p-2 text-slate-600 disabled:opacity-40"><RotateCcw className="h-4 w-4" /></button>
            </div>
          </div>
          {error && <p className="w-full rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-xs text-rose-700" role="alert">{error}</p>}
        </div>
        <div className="flex justify-end gap-2 border-t border-slate-100 bg-slate-50 px-5 py-3">
          <button type="button" onClick={onCancel} disabled={busy} className="rounded-lg border border-slate-300 bg-white px-4 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-50">Cancel</button>
          <button type="button" onClick={() => void handleConfirm()} disabled={busy || !naturalSize.width} className="inline-flex items-center gap-1.5 rounded-lg bg-sky-700 px-4 py-2 text-xs font-semibold text-white hover:bg-sky-800 disabled:opacity-50"><Check className="h-3.5 w-3.5" />{busy ? 'Saving...' : 'Use this photo'}</button>
        </div>
      </div>
    </div>
  );
}
