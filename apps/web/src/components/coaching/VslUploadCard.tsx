"use client";

import { useCallback, useRef, useState, type DragEvent } from "react";
import { Check, Film, Loader2, Trash2, Upload } from "lucide-react";

import {
  clearCoachVsl,
  uploadCoachVsl,
  type CoachPublicProfileData,
} from "@/lib/coachingApi";

const ACCEPT = "video/mp4,video/quicktime,video/x-m4v,.mp4,.mov,.m4v";
const MAX_BYTES = 100 * 1024 * 1024;

function formatMb(bytes: number): string {
  return `${(bytes / (1024 * 1024)).toFixed(bytes >= 10 * 1024 * 1024 ? 0 : 1)} MB`;
}

type VslUploadCardProps = {
  vslUrl: string;
  onUploaded: (url: string, profile: CoachPublicProfileData) => void;
  onCleared: (profile: CoachPublicProfileData) => void;
};

/**
 * Dead-simple sales video upload — drop a file or tap once. Lives at the top
 * of the landing editor because the VSL is the page's main conversion asset.
 */
export function VslUploadCard({ vslUrl, onUploaded, onCleared }: VslUploadCardProps) {
  const inputRef = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState(false);
  const [progress, setProgress] = useState(0);
  const [error, setError] = useState<string | null>(null);
  const [dragOver, setDragOver] = useState(false);

  const runUpload = useCallback(
    async (file: File) => {
      const type = (file.type || "").toLowerCase();
      const name = file.name.toLowerCase();
      const okType =
        type.includes("mp4") ||
        type.includes("quicktime") ||
        type.includes("m4v") ||
        name.endsWith(".mp4") ||
        name.endsWith(".mov") ||
        name.endsWith(".m4v");
      if (!okType) {
        setError("Use an MP4 or MOV file.");
        return;
      }
      if (file.size > MAX_BYTES) {
        setError(`Keep it under 100 MB (yours is ${formatMb(file.size)}).`);
        return;
      }

      setBusy(true);
      setProgress(0);
      setError(null);
      try {
        const res = await uploadCoachVsl(file, {
          onProgress: (pct) => setProgress(pct),
        });
        setProgress(100);
        onUploaded(res.vsl_video_url, res.coach_public_profile);
      } catch (err) {
        setError(err instanceof Error ? err.message : "Could not upload video.");
      } finally {
        setBusy(false);
      }
    },
    [onUploaded],
  );

  const onPick = (file: File | undefined | null) => {
    if (!file || busy) return;
    void runUpload(file);
  };

  const onDrop = (e: DragEvent) => {
    e.preventDefault();
    setDragOver(false);
    onPick(e.dataTransfer.files?.[0]);
  };

  const remove = async () => {
    if (busy) return;
    setBusy(true);
    setError(null);
    try {
      const res = await clearCoachVsl();
      onCleared(res.coach_public_profile);
      setProgress(0);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not remove video.");
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="rounded-2xl border border-primary/25 bg-linear-to-b from-primary/12 to-transparent p-4 sm:p-5">
      <div className="flex items-start gap-3">
        <span className="mt-0.5 flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-primary text-black">
          <Film size={18} strokeWidth={2.25} />
        </span>
        <div className="min-w-0 flex-1">
          <p className="text-[15px] font-bold text-text-primary">Sales video</p>
          <p className="mt-0.5 text-[13px] leading-snug text-text-secondary">
            Drop a 2 to 4 min clip (MP4/MOV, under 100 MB). It goes live on your page
            instantly. No extra save.
          </p>
        </div>
      </div>

      <input
        ref={inputRef}
        type="file"
        accept={ACCEPT}
        className="hidden"
        onChange={(e) => {
          const file = e.target.files?.[0];
          e.target.value = "";
          onPick(file);
        }}
      />

      {vslUrl ? (
        <div className="mt-4 overflow-hidden rounded-xl border border-border-soft bg-black/40">
          <video
            key={vslUrl}
            src={vslUrl}
            controls
            playsInline
            preload="metadata"
            className="aspect-video w-full bg-black object-contain"
          />
          <div className="flex flex-wrap items-center gap-2 border-t border-border-soft bg-surface/80 px-3 py-2.5">
            <span className="inline-flex items-center gap-1.5 text-[12px] font-semibold text-emerald-400">
              <Check size={14} />
              Live on your page
            </span>
            <div className="flex-1" />
            <button
              type="button"
              disabled={busy}
              onClick={() => inputRef.current?.click()}
              className="inline-flex items-center gap-1.5 rounded-lg bg-primary px-3 py-1.5 text-[12px] font-bold text-black transition hover:bg-primary-bright disabled:opacity-60"
            >
              {busy ? <Loader2 size={14} className="animate-spin" /> : <Upload size={14} />}
              {busy ? "Uploading…" : "Replace"}
            </button>
            <button
              type="button"
              disabled={busy}
              onClick={() => void remove()}
              className="inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-[12px] font-medium text-text-muted transition hover:text-red-300 disabled:opacity-60"
            >
              <Trash2 size={14} />
              Remove
            </button>
          </div>
        </div>
      ) : (
        <button
          type="button"
          disabled={busy}
          onClick={() => inputRef.current?.click()}
          onDragEnter={(e) => {
            e.preventDefault();
            setDragOver(true);
          }}
          onDragOver={(e) => {
            e.preventDefault();
            setDragOver(true);
          }}
          onDragLeave={(e) => {
            e.preventDefault();
            setDragOver(false);
          }}
          onDrop={onDrop}
          className={`mt-4 flex w-full flex-col items-center justify-center gap-2 rounded-xl border-2 border-dashed px-4 py-10 text-center transition disabled:opacity-70 ${
            dragOver
              ? "border-primary bg-primary/15"
              : "border-primary/40 bg-black/25 hover:border-primary hover:bg-primary/10"
          }`}
        >
          {busy ? (
            <>
              <Loader2 size={28} className="animate-spin text-primary" />
              <span className="text-[15px] font-bold text-text-primary">
                Uploading… {progress > 0 ? `${progress}%` : ""}
              </span>
              <span className="h-1.5 w-full max-w-[220px] overflow-hidden rounded-full bg-white/10">
                <span
                  className="block h-full rounded-full bg-primary transition-[width] duration-150"
                  style={{ width: `${Math.max(progress, 4)}%` }}
                />
              </span>
            </>
          ) : (
            <>
              <span className="flex h-12 w-12 items-center justify-center rounded-full bg-primary text-black shadow-[0_12px_28px_-12px_rgba(255,90,20,0.8)]">
                <Upload size={22} strokeWidth={2.5} />
              </span>
              <span className="text-[16px] font-bold text-text-primary">
                {dragOver ? "Drop it here" : "Drop video or click to upload"}
              </span>
              <span className="text-[12px] text-text-muted">MP4 or MOV · up to 100 MB</span>
            </>
          )}
        </button>
      )}

      {error ? <p className="mt-2 text-[13px] text-red-400">{error}</p> : null}
    </div>
  );
}
