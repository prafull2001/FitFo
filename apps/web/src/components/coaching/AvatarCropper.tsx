"use client";

import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type PointerEvent as ReactPointerEvent,
  type WheelEvent as ReactWheelEvent,
} from "react";

/** Crop viewport size in CSS px (the visible square the user adjusts within). */
const FRAME = 280;
/** Exported image size in px (square). */
const OUTPUT = 512;
const MAX_ZOOM = 4;

type Offset = { x: number; y: number };

interface Props {
  /** The image the coach picked. */
  file: File;
  /** Whether the parent is currently uploading the cropped result. */
  busy?: boolean;
  onCancel: () => void;
  /** Receives the cropped image as a new File ready to upload. */
  onConfirm: (cropped: File) => void;
}

/**
 * Lightweight, dependency-free avatar cropper. The coach can drag to reposition
 * and zoom to choose exactly which part of their photo is shown, then we render
 * the visible circle to a square canvas and hand back a cropped File.
 */
export function AvatarCropper({ file, busy = false, onCancel, onConfirm }: Props) {
  const [imgUrl, setImgUrl] = useState<string | null>(null);
  const [natural, setNatural] = useState<{ w: number; h: number } | null>(null);
  const [zoom, setZoom] = useState(1);
  const [offset, setOffset] = useState<Offset>({ x: 0, y: 0 });
  const [loadError, setLoadError] = useState<string | null>(null);
  const [exportError, setExportError] = useState<string | null>(null);
  const [dragging, setDragging] = useState(false);
  const imgRef = useRef<HTMLImageElement | null>(null);
  const dragRef = useRef<{ px: number; py: number; ox: number; oy: number } | null>(
    null,
  );

  useEffect(() => {
    const url = URL.createObjectURL(file);
    setImgUrl(url);
    setNatural(null);
    setLoadError(null);
    setExportError(null);
    setZoom(1);
    setOffset({ x: 0, y: 0 });
    return () => URL.revokeObjectURL(url);
  }, [file]);

  // Smallest scale that still fully covers the square frame.
  const baseScale = natural ? Math.max(FRAME / natural.w, FRAME / natural.h) : 1;

  const clampOffset = useCallback(
    (next: Offset, z: number): Offset => {
      if (!natural) return next;
      const dispW = natural.w * baseScale * z;
      const dispH = natural.h * baseScale * z;
      const minX = FRAME - dispW;
      const minY = FRAME - dispH;
      return {
        x: Math.min(0, Math.max(minX, next.x)),
        y: Math.min(0, Math.max(minY, next.y)),
      };
    },
    [natural, baseScale],
  );

  const initFromImage = useCallback(
    (el: HTMLImageElement) => {
      const w = el.naturalWidth;
      const h = el.naturalHeight;
      if (!w || !h) {
        setLoadError("Could not read this photo. Try a JPEG or PNG.");
        return;
      }
      setLoadError(null);
      setNatural({ w, h });
      const bScale = Math.max(FRAME / w, FRAME / h);
      const dispW = w * bScale;
      const dispH = h * bScale;
      setZoom(1);
      setOffset({ x: (FRAME - dispW) / 2, y: (FRAME - dispH) / 2 });
    },
    [],
  );

  const onImgLoad = useCallback(() => {
    const el = imgRef.current;
    if (!el) return;
    initFromImage(el);
  }, [initFromImage]);

  // Blob URLs can finish loading before React attaches onLoad.
  useEffect(() => {
    const el = imgRef.current;
    if (!el || !imgUrl) return;
    if (el.complete && el.naturalWidth > 0) {
      initFromImage(el);
    }
  }, [imgUrl, initFromImage]);

  const handleZoom = useCallback(
    (nextZoom: number) => {
      if (!natural) return;
      const z = Math.min(MAX_ZOOM, Math.max(1, nextZoom));
      setOffset((prev) => {
        const scaleOld = baseScale * zoom;
        const scaleNew = baseScale * z;
        const imgCx = (FRAME / 2 - prev.x) / scaleOld;
        const imgCy = (FRAME / 2 - prev.y) / scaleOld;
        const nextOffset = {
          x: FRAME / 2 - imgCx * scaleNew,
          y: FRAME / 2 - imgCy * scaleNew,
        };
        return clampOffset(nextOffset, z);
      });
      setZoom(z);
    },
    [natural, baseScale, zoom, clampOffset],
  );

  const onPointerDown = (e: ReactPointerEvent<HTMLDivElement>) => {
    if (!natural) return;
    e.currentTarget.setPointerCapture(e.pointerId);
    setDragging(true);
    dragRef.current = { px: e.clientX, py: e.clientY, ox: offset.x, oy: offset.y };
  };

  const onPointerMove = (e: ReactPointerEvent<HTMLDivElement>) => {
    const drag = dragRef.current;
    if (!drag) return;
    const next = {
      x: drag.ox + (e.clientX - drag.px),
      y: drag.oy + (e.clientY - drag.py),
    };
    setOffset(clampOffset(next, zoom));
  };

  const endDrag = (e: ReactPointerEvent<HTMLDivElement>) => {
    dragRef.current = null;
    setDragging(false);
    if (e.currentTarget.hasPointerCapture(e.pointerId)) {
      e.currentTarget.releasePointerCapture(e.pointerId);
    }
  };

  const onWheel = (e: ReactWheelEvent<HTMLDivElement>) => {
    e.preventDefault();
    handleZoom(zoom - e.deltaY * 0.002);
  };

  const handleConfirm = useCallback(() => {
    const el = imgRef.current;
    if (!el || !natural) return;
    setExportError(null);
    const canvas = document.createElement("canvas");
    canvas.width = OUTPUT;
    canvas.height = OUTPUT;
    const ctx = canvas.getContext("2d");
    if (!ctx) {
      setExportError("Could not process photo.");
      return;
    }
    const sourceScale = baseScale * zoom;
    const srcX = -offset.x / sourceScale;
    const srcY = -offset.y / sourceScale;
    const srcSize = FRAME / sourceScale;
    ctx.drawImage(el, srcX, srcY, srcSize, srcSize, 0, 0, OUTPUT, OUTPUT);
    canvas.toBlob(
      (blob) => {
        if (!blob) {
          setExportError("Could not save crop. Try a different photo.");
          return;
        }
        const base = file.name.replace(/\.[^.]+$/, "");
        const cropped = new File([blob], `${base || "avatar"}.jpg`, {
          type: "image/jpeg",
        });
        onConfirm(cropped);
      },
      "image/jpeg",
      0.92,
    );
  }, [natural, baseScale, zoom, offset, file.name, onConfirm]);

  const frameError = loadError ?? exportError;

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4 backdrop-blur-sm"
      role="dialog"
      aria-modal="true"
      aria-label="Adjust profile photo"
    >
      <div className="w-full max-w-sm rounded-2xl border border-border-soft bg-surface-muted p-5 shadow-2xl">
        <h2 className="text-base font-semibold text-text-primary">Adjust your photo</h2>
        <p className="mt-1 text-[13px] text-text-muted">
          Drag to reposition and zoom to frame the part you want to show.
        </p>

        <div className="mt-4 flex justify-center">
          <div
            className="relative touch-none overflow-hidden rounded-full border border-border-soft bg-black/40 select-none"
            style={{
              width: FRAME,
              height: FRAME,
              cursor: dragging ? "grabbing" : natural ? "grab" : "default",
            }}
            onPointerDown={onPointerDown}
            onPointerMove={onPointerMove}
            onPointerUp={endDrag}
            onPointerCancel={endDrag}
            onWheel={onWheel}
          >
            {imgUrl ? (
              // eslint-disable-next-line @next/next/no-img-element
              <img
                ref={imgRef}
                src={imgUrl}
                alt=""
                onLoad={onImgLoad}
                onError={() =>
                  setLoadError("Could not load this photo. Try a JPEG or PNG.")
                }
                draggable={false}
                referrerPolicy="no-referrer"
                style={{
                  position: "absolute",
                  left: 0,
                  top: 0,
                  width: natural ? natural.w * baseScale * zoom : "auto",
                  height: natural ? natural.h * baseScale * zoom : "auto",
                  transform: `translate(${offset.x}px, ${offset.y}px)`,
                  maxWidth: "none",
                }}
              />
            ) : null}
          </div>
        </div>

        {frameError ? (
          <p className="mt-3 text-center text-[13px] text-red-300">{frameError}</p>
        ) : null}

        <div className="mt-4 flex items-center gap-3">
          <span className="text-xs text-text-muted">Zoom</span>
          <input
            type="range"
            min={1}
            max={MAX_ZOOM}
            step={0.01}
            value={zoom}
            disabled={!natural}
            onChange={(e) => handleZoom(Number(e.target.value))}
            className="h-1 flex-1 cursor-pointer appearance-none rounded-full bg-border-soft accent-primary disabled:opacity-40"
            aria-label="Zoom"
          />
        </div>

        <div className="mt-5 flex justify-end gap-2">
          <button
            type="button"
            onClick={onCancel}
            disabled={busy}
            className="rounded-xl border border-border-soft px-4 py-2.5 text-sm font-medium text-text-secondary transition hover:bg-white/5 disabled:opacity-50"
          >
            Cancel
          </button>
          <button
            type="button"
            onClick={handleConfirm}
            disabled={busy || !natural || Boolean(loadError)}
            className="rounded-xl bg-primary px-4 py-2.5 text-sm font-semibold text-black shadow-lg transition hover:opacity-90 disabled:opacity-50"
          >
            {busy ? "Saving..." : "Save photo"}
          </button>
        </div>
      </div>
    </div>
  );
}
