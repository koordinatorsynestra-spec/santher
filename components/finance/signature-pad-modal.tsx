'use client';

import React, { useCallback, useEffect, useRef, useState } from 'react';

export interface SignaturePadModalProps {
  open: boolean;
  personName: string;
  roleLabel?: string;
  currentSignatureUrl: string | null;
  onClose: () => void;
  onSave: (nextSignatureUrl: string | null) => void;
}

const MAX_SIGNATURE_DIMENSION = 500;
const CANVAS_WIDTH = 460;
const CANVAS_HEIGHT = 180;

/**
 * Auto-trims transparent padding around strokes/image and resizes cleanly
 * to <= 500px PNG data-URL so slip exports stay crisp and lightweight.
 */
function trimAndResizeCanvasToPng(source: HTMLCanvasElement): string | null {
  const ctx = source.getContext('2d');
  if (!ctx) return null;
  const { width, height } = source;
  const imgData = ctx.getImageData(0, 0, width, height);
  const data = imgData.data;

  let minX = width;
  let minY = height;
  let maxX = -1;
  let maxY = -1;

  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const alpha = data[(y * width + x) * 4 + 3];
      if (alpha > 12) {
        if (x < minX) minX = x;
        if (y < minY) minY = y;
        if (x > maxX) maxX = x;
        if (y > maxY) maxY = y;
      }
    }
  }

  if (maxX < minX || maxY < minY) return null;

  const pad = 8;
  const cropX = Math.max(0, minX - pad);
  const cropY = Math.max(0, minY - pad);
  const cropW = Math.min(width - cropX, maxX - minX + 1 + pad * 2);
  const cropH = Math.min(height - cropY, maxY - minY + 1 + pad * 2);

  const scale = Math.min(
    1,
    MAX_SIGNATURE_DIMENSION / Math.max(cropW, cropH, 1)
  );
  const outW = Math.max(1, Math.round(cropW * scale));
  const outH = Math.max(1, Math.round(cropH * scale));

  const outCanvas = document.createElement('canvas');
  outCanvas.width = outW;
  outCanvas.height = outH;
  const outCtx = outCanvas.getContext('2d');
  if (!outCtx) return null;
  outCtx.drawImage(source, cropX, cropY, cropW, cropH, 0, 0, outW, outH);
  return outCanvas.toDataURL('image/png');
}

export function SignaturePadModal({
  open,
  personName,
  roleLabel,
  currentSignatureUrl,
  onClose,
  onSave,
}: SignaturePadModalProps) {
  const [mode, setMode] = useState<'draw' | 'upload'>('draw');
  const [hasStroke, setHasStroke] = useState(false);
  const [uploadedPreview, setUploadedPreview] = useState<string | null>(null);
  const [uploadError, setUploadError] = useState<string | null>(null);

  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const drawingRef = useRef(false);
  const lastPointRef = useRef<{ x: number; y: number } | null>(null);

  useEffect(() => {
    if (!open) return;
    setMode('draw');
    setHasStroke(false);
    setUploadedPreview(null);
    setUploadError(null);
  }, [open, personName]);

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.stopPropagation();
        onClose();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open, onClose]);

  const getCanvasPoint = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const canvas = canvasRef.current;
    if (!canvas) return { x: 0, y: 0 };
    const rect = canvas.getBoundingClientRect();
    const scaleX = canvas.width / Math.max(rect.width, 1);
    const scaleY = canvas.height / Math.max(rect.height, 1);
    return {
      x: (e.clientX - rect.left) * scaleX,
      y: (e.clientY - rect.top) * scaleY,
    };
  };

  const handlePointerDown = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    canvas.setPointerCapture(e.pointerId);
    drawingRef.current = true;
    const pt = getCanvasPoint(e);
    lastPointRef.current = pt;

    const ctx = canvas.getContext('2d');
    if (ctx) {
      ctx.fillStyle = '#141217';
      ctx.beginPath();
      ctx.arc(pt.x, pt.y, 1.4, 0, Math.PI * 2);
      ctx.fill();
    }
    setHasStroke(true);
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (!drawingRef.current) return;
    const canvas = canvasRef.current;
    const ctx = canvas?.getContext('2d');
    if (!canvas || !ctx) return;

    const pt = getCanvasPoint(e);
    const prev = lastPointRef.current ?? pt;
    ctx.strokeStyle = '#141217';
    ctx.lineWidth = 2.6;
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    ctx.beginPath();
    ctx.moveTo(prev.x, prev.y);
    ctx.lineTo(pt.x, pt.y);
    ctx.stroke();
    lastPointRef.current = pt;
  };

  const handlePointerUp = () => {
    drawingRef.current = false;
    lastPointRef.current = null;
  };

  const handleClearCanvas = useCallback(() => {
    const canvas = canvasRef.current;
    const ctx = canvas?.getContext('2d');
    if (canvas && ctx) {
      ctx.clearRect(0, 0, canvas.width, canvas.height);
    }
    setHasStroke(false);
  }, []);

  const handleFileChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    setUploadError(null);
    if (!file) return;
    if (!file.type.startsWith('image/')) {
      setUploadError('Pilih file gambar PNG / WebP transparan.');
      return;
    }

    const reader = new FileReader();
    reader.onload = () => {
      const dataUrl = typeof reader.result === 'string' ? reader.result : '';
      if (!dataUrl) {
        setUploadError('Gagal membaca file gambar.');
        return;
      }
      const img = new Image();
      img.onload = () => {
        const tempCanvas = document.createElement('canvas');
        const scale = Math.min(
          1,
          MAX_SIGNATURE_DIMENSION / Math.max(img.width, img.height, 1)
        );
        tempCanvas.width = Math.max(1, Math.round(img.width * scale));
        tempCanvas.height = Math.max(1, Math.round(img.height * scale));
        const ctx = tempCanvas.getContext('2d');
        if (!ctx) return;
        ctx.drawImage(img, 0, 0, tempCanvas.width, tempCanvas.height);
        const trimmed = trimAndResizeCanvasToPng(tempCanvas);
        if (!trimmed) {
          setUploadError('Gambar kosong atau sepenuhnya transparan.');
          return;
        }
        setUploadedPreview(trimmed);
      };
      img.onerror = () => {
        setUploadError('File gambar tidak dapat diproses.');
      };
      img.src = dataUrl;
    };
    reader.readAsDataURL(file);
  };

  const handleSaveSignature = () => {
    if (mode === 'draw') {
      const canvas = canvasRef.current;
      if (!canvas || !hasStroke) return;
      const pngDataUrl = trimAndResizeCanvasToPng(canvas);
      if (!pngDataUrl) return;
      onSave(pngDataUrl);
      onClose();
      return;
    }

    if (uploadedPreview) {
      onSave(uploadedPreview);
      onClose();
    }
  };

  const handleRemoveSignature = () => {
    onSave(null);
    onClose();
  };

  if (!open) return null;

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/45 dark:bg-black/65 p-4 backdrop-blur-md"
      onClick={onClose}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label={`Atur Tanda Tangan ${personName}`}
        onClick={(e) => e.stopPropagation()}
        className="sw-modal-surface w-full max-w-lg rounded-[24px] border p-5 text-zinc-900 dark:text-[#F3EEF2] space-y-4"
      >
        <div className="flex items-start justify-between gap-3 border-b border-zinc-200/80 dark:border-white/[0.08] pb-3">
          <div>
            <h3 className="text-sm font-semibold text-zinc-900 dark:text-white">
              Tanda Tangan Digital — {personName || 'Personel'}
            </h3>
            <p className="text-[11px] text-zinc-500 dark:text-zinc-400">
              {roleLabel || 'Tersimpan sekali di Database Studio, dipakai otomatis di Slip Gaji'}
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Tutup modal tanda tangan"
            className="rounded-full px-2 py-0.5 text-sm text-zinc-500 hover:text-zinc-900 dark:hover:text-white"
          >
            &times;
          </button>
        </div>

        {/* Current Saved Signature Preview */}
        {currentSignatureUrl && (
          <div className="flex items-center justify-between gap-3 rounded-2xl border border-zinc-200/80 dark:border-white/10 bg-zinc-50/90 dark:bg-white/[0.04] px-3.5 py-2.5">
            <div className="flex items-center gap-3 min-w-0">
              <div className="flex h-12 w-24 shrink-0 items-center justify-center rounded-xl border border-zinc-200 bg-white p-1">
                <img
                  src={currentSignatureUrl}
                  alt={`TTD ${personName}`}
                  crossOrigin="anonymous"
                  className="max-h-10 max-w-full object-contain"
                />
              </div>
              <div className="min-w-0">
                <p className="text-xs font-semibold text-zinc-800 dark:text-zinc-100">
                  TTD Aktif Saat Ini
                </p>
                <p className="truncate text-[10.5px] text-zinc-500 dark:text-zinc-400">
                  {currentSignatureUrl.startsWith('data:')
                    ? 'Tanda tangan custom (tersimpan)'
                    : currentSignatureUrl}
                </p>
              </div>
            </div>
            <button
              type="button"
              onClick={handleRemoveSignature}
              className="shrink-0 rounded-full border border-rose-300/60 bg-rose-50 dark:bg-rose-500/15 px-3 py-1 text-[11px] font-semibold text-rose-700 dark:text-rose-300 hover:bg-rose-600 hover:text-white transition-colors"
            >
              Hapus TTD
            </button>
          </div>
        )}

        {/* Mode Switcher */}
        <div className="grid grid-cols-2 gap-1.5 rounded-xl border border-zinc-200/80 dark:border-white/10 bg-zinc-50 dark:bg-white/[0.04] p-1">
          <button
            type="button"
            onClick={() => setMode('draw')}
            className={`h-8 rounded-lg text-xs font-semibold transition-colors ${
              mode === 'draw'
                ? 'bg-[#845E7D] text-white shadow-sm'
                : 'text-zinc-600 dark:text-zinc-300 hover:bg-white/70 dark:hover:bg-white/5'
            }`}
          >
            Coret Tanda Tangan Langsung
          </button>
          <button
            type="button"
            onClick={() => setMode('upload')}
            className={`h-8 rounded-lg text-xs font-semibold transition-colors ${
              mode === 'upload'
                ? 'bg-[#845E7D] text-white shadow-sm'
                : 'text-zinc-600 dark:text-zinc-300 hover:bg-white/70 dark:hover:bg-white/5'
            }`}
          >
            Upload PNG Transparan
          </button>
        </div>

        {mode === 'draw' ? (
          <div className="space-y-2">
            <div className="overflow-hidden rounded-2xl border border-dashed border-zinc-300 bg-white">
              <canvas
                ref={canvasRef}
                width={CANVAS_WIDTH}
                height={CANVAS_HEIGHT}
                onPointerDown={handlePointerDown}
                onPointerMove={handlePointerMove}
                onPointerUp={handlePointerUp}
                onPointerCancel={handlePointerUp}
                className="h-44 w-full touch-none cursor-crosshair block bg-white"
              />
            </div>
            <div className="flex items-center justify-between text-[11px] text-zinc-500 dark:text-zinc-400">
              <span>Coret dengan mouse, stylus, atau jari pada kanvas putih.</span>
              <button
                type="button"
                onClick={handleClearCanvas}
                className="font-semibold text-zinc-700 dark:text-zinc-200 hover:underline"
              >
                Bersihkan
              </button>
            </div>
          </div>
        ) : (
          <div className="space-y-3">
            <label className="flex flex-col items-center justify-center gap-2 rounded-2xl border border-dashed border-zinc-300 dark:border-white/15 bg-zinc-50/70 dark:bg-white/[0.03] px-4 py-6 text-center cursor-pointer hover:border-[#845E7D]">
              <span className="text-xs font-semibold text-zinc-800 dark:text-zinc-100">
                Pilih file PNG tanda tangan transparan
              </span>
              <span className="text-[11px] text-zinc-500 dark:text-zinc-400">
                Otomatis di-crop rapi &amp; resize maksimal 500px
              </span>
              <input
                type="file"
                accept="image/png,image/webp,image/jpeg"
                onChange={handleFileChange}
                className="hidden"
              />
            </label>

            {uploadError && (
              <p className="text-xs font-medium text-rose-600 dark:text-rose-400">
                {uploadError}
              </p>
            )}

            {uploadedPreview && (
              <div className="flex flex-col items-center gap-2 rounded-2xl border border-zinc-200 bg-white p-3">
                <img
                  src={uploadedPreview}
                  alt="Preview TTD"
                  className="max-h-24 max-w-full object-contain"
                />
                <span className="text-[10.5px] font-medium text-emerald-700">
                  Siap disimpan (PNG transparan terkompresi)
                </span>
              </div>
            )}
          </div>
        )}

        <div className="flex items-center justify-end gap-2 border-t border-zinc-200/80 dark:border-white/[0.08] pt-3">
          <button
            type="button"
            onClick={onClose}
            className="rounded-full border border-zinc-200/80 dark:border-white/15 px-4 py-1.5 text-xs font-semibold text-zinc-600 dark:text-zinc-300 hover:bg-zinc-100 dark:hover:bg-white/10"
          >
            Batal
          </button>
          <button
            type="button"
            disabled={mode === 'draw' ? !hasStroke : !uploadedPreview}
            onClick={handleSaveSignature}
            className="rounded-full bg-[#845E7D] hover:bg-[#9B7093] px-5 py-1.5 text-xs font-semibold text-white shadow-sm transition-colors disabled:opacity-40 disabled:pointer-events-none"
          >
            Simpan TTD
          </button>
        </div>
      </div>
    </div>
  );
}
