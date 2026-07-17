"use client";

import {
  Download,
  ImagePlus,
  Loader2,
  RefreshCw,
  Sparkles,
  Upload,
} from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";

import {
  analyzeMarketingMealPhoto,
  CoachingApiError,
  type MarketingMealMacros,
} from "@/lib/coachingApi";

import { DASHBOARD, dash } from "./dashboardTheme";

type MacrosDraft = {
  mealName: string;
  calories: number;
  protein: number;
  carbs: number;
  fat: number;
};

type OverlayStyle = "card" | "pills" | "minimal";

const ACCENT = DASHBOARD.accent;

function clampInt(value: string, fallback = 0): number {
  const n = Math.round(Number(value));
  if (!Number.isFinite(n) || n < 0) return fallback;
  return Math.min(n, 9999);
}

function macrosFromResult(result: MarketingMealMacros): MacrosDraft {
  const total = result.total ?? {
    calories: result.calories ?? 0,
    protein: result.protein_g ?? 0,
    carbs: result.carbs_g ?? 0,
    fat: result.fat_g ?? 0,
  };
  return {
    mealName: (result.meal_name || "Meal").trim() || "Meal",
    calories: Math.round(total.calories || 0),
    protein: Math.round(total.protein || 0),
    carbs: Math.round(total.carbs || 0),
    fat: Math.round(total.fat || 0),
  };
}

function loadImage(src: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error("Could not load image"));
    img.src = src;
  });
}

function drawRoundedRect(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number,
) {
  const radius = Math.min(r, w / 2, h / 2);
  ctx.beginPath();
  ctx.moveTo(x + radius, y);
  ctx.arcTo(x + w, y, x + w, y + h, radius);
  ctx.arcTo(x + w, y + h, x, y + h, radius);
  ctx.arcTo(x, y + h, x, y, radius);
  ctx.arcTo(x, y, x + w, y, radius);
  ctx.closePath();
}

async function composeMarketingImage(opts: {
  imageUrl: string;
  macros: MacrosDraft;
  brandName: string;
  style: OverlayStyle;
}): Promise<Blob> {
  const img = await loadImage(opts.imageUrl);
  const maxSide = 1440;
  const scale = Math.min(1, maxSide / Math.max(img.width, img.height));
  const width = Math.round(img.width * scale);
  const height = Math.round(img.height * scale);

  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("Canvas unavailable");

  ctx.drawImage(img, 0, 0, width, height);

  const pad = Math.round(Math.min(width, height) * 0.045);
  const brand = opts.brandName.trim() || "FitFo";
  const meal = opts.macros.mealName.trim() || "Meal";

  // Soft bottom fade so the overlay reads on any photo
  const fadeH = Math.round(height * 0.38);
  const fade = ctx.createLinearGradient(0, height - fadeH, 0, height);
  fade.addColorStop(0, "rgba(0,0,0,0)");
  fade.addColorStop(0.45, "rgba(0,0,0,0.35)");
  fade.addColorStop(1, "rgba(0,0,0,0.78)");
  ctx.fillStyle = fade;
  ctx.fillRect(0, height - fadeH, width, fadeH);

  if (opts.style === "pills") {
    const pillH = Math.round(Math.min(width, height) * 0.07);
    const gap = Math.round(pillH * 0.22);
    const pills = [
      { label: "CAL", value: `${opts.macros.calories}`, accent: true },
      { label: "P", value: `${opts.macros.protein}g` },
      { label: "C", value: `${opts.macros.carbs}g` },
      { label: "F", value: `${opts.macros.fat}g` },
    ];
    const pillW = Math.round((width - pad * 2 - gap * 3) / 4);
    const y = height - pad - pillH;

    ctx.font = `700 ${Math.round(pillH * 0.28)}px system-ui, sans-serif`;
    ctx.fillStyle = "rgba(255,255,255,0.85)";
    ctx.fillText(meal, pad, y - Math.round(pillH * 0.45));

    pills.forEach((p, i) => {
      const x = pad + i * (pillW + gap);
      drawRoundedRect(ctx, x, y, pillW, pillH, pillH / 2);
      ctx.fillStyle = p.accent ? ACCENT : "rgba(20,20,22,0.82)";
      ctx.fill();
      if (!p.accent) {
        ctx.strokeStyle = "rgba(255,255,255,0.14)";
        ctx.lineWidth = 1.5;
        ctx.stroke();
      }
      ctx.fillStyle = p.accent ? "#fff" : "rgba(255,255,255,0.55)";
      ctx.font = `700 ${Math.round(pillH * 0.22)}px system-ui, sans-serif`;
      ctx.textAlign = "center";
      ctx.fillText(p.label, x + pillW / 2, y + pillH * 0.32);
      ctx.fillStyle = "#fff";
      ctx.font = `800 ${Math.round(pillH * 0.36)}px system-ui, sans-serif`;
      ctx.fillText(p.value, x + pillW / 2, y + pillH * 0.72);
    });
    ctx.textAlign = "left";
  } else if (opts.style === "minimal") {
    const blockH = Math.round(Math.min(width, height) * 0.16);
    const y = height - pad - blockH;
    ctx.fillStyle = "#fff";
    ctx.font = `800 ${Math.round(blockH * 0.42)}px system-ui, sans-serif`;
    ctx.fillText(`${opts.macros.calories}`, pad, y + blockH * 0.42);
    ctx.fillStyle = ACCENT;
    ctx.font = `700 ${Math.round(blockH * 0.2)}px system-ui, sans-serif`;
    ctx.fillText("CAL", pad + ctx.measureText(`${opts.macros.calories}`).width + 10, y + blockH * 0.4);

    ctx.fillStyle = "rgba(255,255,255,0.9)";
    ctx.font = `700 ${Math.round(blockH * 0.22)}px system-ui, sans-serif`;
    const line = `P ${opts.macros.protein}g   C ${opts.macros.carbs}g   F ${opts.macros.fat}g`;
    ctx.fillText(line, pad, y + blockH * 0.78);

    ctx.fillStyle = "rgba(255,255,255,0.55)";
    ctx.font = `600 ${Math.round(blockH * 0.16)}px system-ui, sans-serif`;
    ctx.textAlign = "right";
    ctx.fillText(brand, width - pad, y + blockH * 0.78);
    ctx.textAlign = "left";
  } else {
    // Default: glass card
    const cardH = Math.round(Math.min(width, height) * 0.22);
    const cardW = width - pad * 2;
    const cardX = pad;
    const cardY = height - pad - cardH;
    const radius = Math.round(cardH * 0.18);

    drawRoundedRect(ctx, cardX, cardY, cardW, cardH, radius);
    ctx.fillStyle = "rgba(12,12,14,0.78)";
    ctx.fill();
    ctx.strokeStyle = "rgba(255,255,255,0.12)";
    ctx.lineWidth = 1.5;
    ctx.stroke();

    // Accent bar
    ctx.fillStyle = ACCENT;
    drawRoundedRect(ctx, cardX, cardY, Math.round(cardH * 0.08), cardH, radius);
    ctx.fill();

    const innerPad = Math.round(cardH * 0.18);
    const textX = cardX + Math.round(cardH * 0.18);
    ctx.fillStyle = ACCENT;
    ctx.font = `700 ${Math.round(cardH * 0.14)}px system-ui, sans-serif`;
    ctx.fillText(brand.toUpperCase(), textX, cardY + innerPad + Math.round(cardH * 0.08));

    ctx.fillStyle = "#fff";
    ctx.font = `800 ${Math.round(cardH * 0.22)}px system-ui, sans-serif`;
    ctx.fillText(meal, textX, cardY + innerPad + Math.round(cardH * 0.34));

    const macrosY = cardY + cardH - innerPad;
    const cols = [
      { label: "CAL", value: String(opts.macros.calories) },
      { label: "PROTEIN", value: `${opts.macros.protein}g` },
      { label: "CARBS", value: `${opts.macros.carbs}g` },
      { label: "FAT", value: `${opts.macros.fat}g` },
    ];
    const colW = (cardW - textX + cardX - innerPad) / cols.length;
    cols.forEach((c, i) => {
      const x = textX + i * colW;
      ctx.fillStyle = "rgba(255,255,255,0.45)";
      ctx.font = `700 ${Math.round(cardH * 0.11)}px system-ui, sans-serif`;
      ctx.fillText(c.label, x, macrosY - Math.round(cardH * 0.22));
      ctx.fillStyle = i === 0 ? ACCENT : "#fff";
      ctx.font = `800 ${Math.round(cardH * 0.2)}px system-ui, sans-serif`;
      ctx.fillText(c.value, x, macrosY);
    });
  }

  // Small FitFo mark top-right
  const badgePad = Math.round(pad * 0.85);
  ctx.fillStyle = "rgba(0,0,0,0.45)";
  const badgeLabel = "FitFo";
  ctx.font = `700 ${Math.round(Math.min(width, height) * 0.028)}px system-ui, sans-serif`;
  const bw = ctx.measureText(badgeLabel).width + badgePad * 1.6;
  const bh = Math.round(Math.min(width, height) * 0.055);
  drawRoundedRect(ctx, width - pad - bw, pad, bw, bh, bh / 2);
  ctx.fill();
  ctx.fillStyle = "#fff";
  ctx.textAlign = "center";
  ctx.fillText(badgeLabel, width - pad - bw / 2, pad + bh * 0.68);
  ctx.textAlign = "left";

  const blob = await new Promise<Blob | null>((resolve) =>
    canvas.toBlob(resolve, "image/jpeg", 0.92),
  );
  if (!blob) throw new Error("Could not export image");
  return blob;
}

export function MarketingMaterialsPanel({
  brandName,
}: {
  brandName: string;
}) {
  const fileRef = useRef<HTMLInputElement>(null);
  const [file, setFile] = useState<File | null>(null);
  const [previewUrl, setPreviewUrl] = useState<string | null>(null);
  const [macros, setMacros] = useState<MacrosDraft | null>(null);
  const [style, setStyle] = useState<OverlayStyle>("card");
  const [note, setNote] = useState("");
  const [analyzing, setAnalyzing] = useState(false);
  const [exporting, setExporting] = useState(false);
  const [exportUrl, setExportUrl] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [items, setItems] = useState<MarketingMealMacros["items"]>([]);

  useEffect(() => {
    return () => {
      if (previewUrl) URL.revokeObjectURL(previewUrl);
      if (exportUrl) URL.revokeObjectURL(exportUrl);
    };
  }, [previewUrl, exportUrl]);

  const reset = useCallback(() => {
    if (previewUrl) URL.revokeObjectURL(previewUrl);
    if (exportUrl) URL.revokeObjectURL(exportUrl);
    setFile(null);
    setPreviewUrl(null);
    setMacros(null);
    setItems([]);
    setExportUrl(null);
    setError(null);
    setNote("");
    if (fileRef.current) fileRef.current.value = "";
  }, [previewUrl, exportUrl]);

  const onPick = async (picked: File | null) => {
    if (!picked) return;
    if (!picked.type.startsWith("image/")) {
      setError("Please choose a photo (JPG, PNG, or HEIC).");
      return;
    }
    if (previewUrl) URL.revokeObjectURL(previewUrl);
    if (exportUrl) URL.revokeObjectURL(exportUrl);
    const url = URL.createObjectURL(picked);
    setFile(picked);
    setPreviewUrl(url);
    setMacros(null);
    setItems([]);
    setExportUrl(null);
    setError(null);
    setAnalyzing(true);
    try {
      const result = await analyzeMarketingMealPhoto(picked, note || undefined);
      setMacros(macrosFromResult(result));
      setItems(result.items ?? []);
    } catch (err) {
      const message =
        err instanceof CoachingApiError
          ? err.message
          : "Could not analyze that photo. Try again.";
      setError(message);
    } finally {
      setAnalyzing(false);
    }
  };

  const reanalyze = async () => {
    if (!file) return;
    setAnalyzing(true);
    setError(null);
    try {
      const result = await analyzeMarketingMealPhoto(file, note || undefined);
      setMacros(macrosFromResult(result));
      setItems(result.items ?? []);
      if (exportUrl) {
        URL.revokeObjectURL(exportUrl);
        setExportUrl(null);
      }
    } catch (err) {
      const message =
        err instanceof CoachingApiError
          ? err.message
          : "Could not analyze that photo. Try again.";
      setError(message);
    } finally {
      setAnalyzing(false);
    }
  };

  const exportImage = async () => {
    if (!previewUrl || !macros) return;
    setExporting(true);
    setError(null);
    try {
      const blob = await composeMarketingImage({
        imageUrl: previewUrl,
        macros,
        brandName,
        style,
      });
      if (exportUrl) URL.revokeObjectURL(exportUrl);
      const url = URL.createObjectURL(blob);
      setExportUrl(url);

      const a = document.createElement("a");
      a.href = url;
      a.download = `fitfo-${macros.mealName
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, "-")
        .replace(/^-|-$/g, "")
        .slice(0, 40) || "meal"}-macros.jpg`;
      a.click();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not export image.");
    } finally {
      setExporting(false);
    }
  };

  // Live preview of the composed export whenever inputs change
  useEffect(() => {
    if (!previewUrl || !macros) {
      if (exportUrl) {
        URL.revokeObjectURL(exportUrl);
        setExportUrl(null);
      }
      return;
    }
    let cancelled = false;
    const timer = setTimeout(() => {
      void (async () => {
        try {
          const blob = await composeMarketingImage({
            imageUrl: previewUrl,
            macros,
            brandName,
            style,
          });
          if (cancelled) return;
          setExportUrl((prev) => {
            if (prev) URL.revokeObjectURL(prev);
            return URL.createObjectURL(blob);
          });
        } catch {
          // Preview is best-effort; export still surfaces errors.
        }
      })();
    }, 180);
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- exportUrl managed inside
  }, [previewUrl, macros, brandName, style]);

  return (
    <div className="mx-auto w-full max-w-[1100px] px-1">
      <div className="mb-6 flex flex-wrap items-end justify-between gap-3">
        <div>
          <p className={dash.sectionLabel}>Tools</p>
          <h1
            className="mt-1 text-[28px] font-bold tracking-[-0.03em] text-[#f5f5f4]"
            style={{ fontFamily: "var(--font-display)" }}
          >
            Marketing materials
          </h1>
          <p className="mt-1.5 max-w-xl text-[14px] text-[#a1a1aa]">
            Drop a meal photo — FitFo estimates the macros and stamps a share-ready
            overlay for Instagram, stories, and client content.
          </p>
        </div>
        {file ? (
          <button type="button" onClick={reset} className={dash.btnGhost}>
            <ImagePlus size={14} className="mr-1.5" />
            New photo
          </button>
        ) : null}
      </div>

      <div className="grid gap-5 lg:grid-cols-[1fr_360px]">
        {/* Preview */}
        <div className={`${dash.card} overflow-hidden p-3 sm:p-4`}>
          {!previewUrl ? (
            <button
              type="button"
              onClick={() => fileRef.current?.click()}
              className="flex min-h-[420px] w-full flex-col items-center justify-center rounded-xl border border-dashed border-white/15 bg-[#0d0d0e] px-6 text-center transition-colors hover:border-[#ff5a14]/50 hover:bg-[#121214]"
            >
              <span className="flex h-14 w-14 items-center justify-center rounded-2xl bg-[rgba(255,90,20,0.14)] text-[#ff5a14]">
                <Upload size={24} />
              </span>
              <p className="mt-4 text-[16px] font-bold text-[#f5f5f4]">Upload a meal photo</p>
              <p className="mt-1.5 max-w-sm text-[13px] text-[#71717a]">
                Clear top-down shots work best. We&apos;ll read the food and build
                the macro card for you.
              </p>
              <span className={`${dash.btnAccent} mt-5`}>Choose photo</span>
            </button>
          ) : (
            <div className="relative overflow-hidden rounded-xl bg-black">
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img
                src={exportUrl || previewUrl}
                alt="Meal marketing preview"
                className="mx-auto max-h-[70vh] w-full object-contain"
              />
              {analyzing ? (
                <div className="absolute inset-0 flex flex-col items-center justify-center bg-black/55 backdrop-blur-[2px]">
                  <Loader2 className="h-8 w-8 animate-spin text-[#ff5a14]" />
                  <p className="mt-3 text-[14px] font-semibold text-white">Reading macros…</p>
                </div>
              ) : null}
            </div>
          )}
          <input
            ref={fileRef}
            type="file"
            accept="image/*"
            className="hidden"
            onChange={(e) => void onPick(e.target.files?.[0] ?? null)}
          />
        </div>

        {/* Controls */}
        <div className="flex flex-col gap-4">
          <div className={`${dash.card} p-4`}>
            <p className="text-[11px] font-bold uppercase tracking-[0.14em] text-[#52525b]">
              Optional note
            </p>
            <input
              type="text"
              value={note}
              onChange={(e) => setNote(e.target.value)}
              placeholder="e.g. 6 oz turkey, 1 cup rice"
              className={`${dash.input} mt-2 h-10 w-full`}
              disabled={analyzing}
            />
            {file ? (
              <button
                type="button"
                onClick={() => void reanalyze()}
                disabled={analyzing}
                className={`${dash.btnGhost} mt-3 w-full gap-2 disabled:opacity-50`}
              >
                {analyzing ? <Loader2 size={14} className="animate-spin" /> : <RefreshCw size={14} />}
                Re-analyze with note
              </button>
            ) : null}
          </div>

          {macros ? (
            <div className={`${dash.card} p-4`}>
              <div className="flex items-center gap-2">
                <Sparkles size={14} className="text-[#ff5a14]" />
                <p className="text-[11px] font-bold uppercase tracking-[0.14em] text-[#52525b]">
                  Macros
                </p>
              </div>
              <label className="mt-3 block">
                <span className="text-[12px] text-[#71717a]">Meal name</span>
                <input
                  type="text"
                  value={macros.mealName}
                  onChange={(e) =>
                    setMacros((m) => (m ? { ...m, mealName: e.target.value } : m))
                  }
                  className={`${dash.input} mt-1 h-10 w-full`}
                />
              </label>
              <div className="mt-3 grid grid-cols-2 gap-2">
                {(
                  [
                    ["calories", "Calories"],
                    ["protein", "Protein (g)"],
                    ["carbs", "Carbs (g)"],
                    ["fat", "Fat (g)"],
                  ] as const
                ).map(([key, label]) => (
                  <label key={key} className="block">
                    <span className="text-[12px] text-[#71717a]">{label}</span>
                    <input
                      type="number"
                      min={0}
                      value={macros[key]}
                      onChange={(e) =>
                        setMacros((m) =>
                          m ? { ...m, [key]: clampInt(e.target.value, m[key]) } : m,
                        )
                      }
                      className={`${dash.input} mt-1 h-10 w-full`}
                    />
                  </label>
                ))}
              </div>
              {items.length > 0 ? (
                <ul className="mt-3 space-y-1.5 border-t border-white/6 pt-3">
                  {items.slice(0, 6).map((item, i) => (
                    <li
                      key={`${item.name}-${i}`}
                      className="flex items-baseline justify-between gap-2 text-[12px]"
                    >
                      <span className="truncate text-[#a1a1aa]">{item.name}</span>
                      <span className="shrink-0 tabular-nums text-[#71717a]">
                        {Math.round(item.calories)} cal
                      </span>
                    </li>
                  ))}
                </ul>
              ) : null}
            </div>
          ) : null}

          {macros ? (
            <div className={`${dash.card} p-4`}>
              <p className="text-[11px] font-bold uppercase tracking-[0.14em] text-[#52525b]">
                Overlay style
              </p>
              <div className="mt-2 grid grid-cols-3 gap-2">
                {(
                  [
                    ["card", "Card"],
                    ["pills", "Pills"],
                    ["minimal", "Minimal"],
                  ] as const
                ).map(([id, label]) => (
                  <button
                    key={id}
                    type="button"
                    onClick={() => setStyle(id)}
                    className={`h-9 rounded-[9px] text-[12px] font-bold transition-colors ${
                      style === id
                        ? "bg-[#ff5a14] text-black"
                        : "border border-white/10 bg-[#1f1f22] text-[#f5f5f4]"
                    }`}
                  >
                    {label}
                  </button>
                ))}
              </div>
            </div>
          ) : null}

          {error ? (
            <div className="rounded-xl border border-[rgba(239,68,68,0.35)] bg-[rgba(239,68,68,0.12)] px-3.5 py-3 text-[13px] text-[#fca5a5]">
              {error}
            </div>
          ) : null}

          {macros ? (
            <button
              type="button"
              onClick={() => void exportImage()}
              disabled={exporting || analyzing}
              className={`${dash.btnAccent} h-12 w-full gap-2 text-[14px] disabled:opacity-50`}
            >
              {exporting ? (
                <Loader2 size={16} className="animate-spin" />
              ) : (
                <Download size={16} />
              )}
              Download for Instagram
            </button>
          ) : null}

          <p className="px-1 text-[12px] leading-relaxed text-[#52525b]">
            Estimates are for marketing — tweak numbers before posting. Branded as{" "}
            <span className="text-[#a1a1aa]">{brandName.trim() || "your brand"}</span>.
          </p>
        </div>
      </div>
    </div>
  );
}
