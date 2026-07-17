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

type OverlayStyle = "sleek" | "stack" | "minimal";

const ACCENT = DASHBOARD.accent;
const LOGO_CANDIDATES = ["/vector-no-bg.png", "/Fitfo-VectorTrace-512.png", "/brand-square.png"];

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
    img.decoding = "async";
    img.onload = () => {
      void img.decode?.().finally(() => resolve(img));
    };
    img.onerror = () => reject(new Error("Could not load image"));
    img.src = src;
  });
}

/** Decode a File into a stable bitmap (safe across many redraws). */
async function loadBitmapFromFile(file: File): Promise<ImageBitmap> {
  if (typeof createImageBitmap === "function") {
    try {
      return await createImageBitmap(file);
    } catch {
      // Fall through (some formats need an HTMLImageElement decode first).
    }
  }
  const url = URL.createObjectURL(file);
  try {
    const img = await loadImage(url);
    if (typeof createImageBitmap !== "function") {
      throw new Error("Could not load image");
    }
    return await createImageBitmap(img);
  } finally {
    URL.revokeObjectURL(url);
  }
}

async function loadFitFoLogo(): Promise<HTMLImageElement | null> {
  for (const src of LOGO_CANDIDATES) {
    try {
      return await loadImage(src);
    } catch {
      // try next asset
    }
  }
  return null;
}

/** Resolve the site Satoshi stack (next/font) for canvas text. */
function satoshiFamily(): string {
  if (typeof document === "undefined") return "Satoshi, sans-serif";
  const raw = getComputedStyle(document.documentElement)
    .getPropertyValue("--font-sans")
    .trim();
  // CSS vars often look like: __satoshi_abc123, __satoshi_Fallback_abc123
  const first = raw.split(",")[0]?.trim().replace(/^["']|["']$/g, "");
  return first ? `"${first}", Satoshi, ui-sans-serif, system-ui, sans-serif` : "Satoshi, sans-serif";
}

async function ensureSatoshiReady(): Promise<string> {
  const family = satoshiFamily();
  if (typeof document !== "undefined" && document.fonts?.ready) {
    try {
      await document.fonts.ready;
      // Warm the weights we draw with.
      await Promise.allSettled([
        document.fonts.load(`400 16px ${family}`),
        document.fonts.load(`500 16px ${family}`),
        document.fonts.load(`700 16px ${family}`),
        document.fonts.load(`900 16px ${family}`),
      ]);
    } catch {
      // Fall through — browser will use the next available face.
    }
  }
  return family;
}

function truncateToWidth(
  ctx: CanvasRenderingContext2D,
  text: string,
  maxWidth: number,
): string {
  if (ctx.measureText(text).width <= maxWidth) return text;
  const ellipsis = "…";
  let lo = 0;
  let hi = text.length;
  while (lo < hi) {
    const mid = Math.ceil((lo + hi) / 2);
    if (ctx.measureText(text.slice(0, mid) + ellipsis).width <= maxWidth) lo = mid;
    else hi = mid - 1;
  }
  return text.slice(0, lo).trimEnd() + ellipsis;
}

function drawFitFoMark(
  ctx: CanvasRenderingContext2D,
  logo: HTMLImageElement | null,
  x: number,
  y: number,
  size: number,
  family: string,
) {
  const markSize = size;
  if (logo) {
    ctx.drawImage(logo, x, y, markSize, markSize);
  } else {
    // Fallback chevron mark if the asset fails to load.
    ctx.strokeStyle = ACCENT;
    ctx.lineWidth = Math.max(2, markSize * 0.14);
    ctx.lineCap = "square";
    ctx.beginPath();
    ctx.moveTo(x + markSize * 0.18, y + markSize * 0.72);
    ctx.lineTo(x + markSize * 0.42, y + markSize * 0.42);
    ctx.lineTo(x + markSize * 0.55, y + markSize * 0.58);
    ctx.lineTo(x + markSize * 0.82, y + markSize * 0.28);
    ctx.stroke();
  }
  const textX = x + markSize + Math.round(markSize * 0.28);
  const textY = y + markSize * 0.72;
  ctx.fillStyle = "#ffffff";
  ctx.font = `700 ${Math.round(markSize * 0.52)}px ${family}`;
  ctx.textAlign = "left";
  ctx.fillText("FitFo", textX, textY);
}

async function composeMarketingImage(opts: {
  source: CanvasImageSource;
  sourceWidth: number;
  sourceHeight: number;
  logo: HTMLImageElement | null;
  macros: MacrosDraft;
  brandName: string;
  style: OverlayStyle;
}): Promise<Blob> {
  const family = await ensureSatoshiReady();
  const { source, sourceWidth, sourceHeight, logo } = opts;
  if (!sourceWidth || !sourceHeight) throw new Error("Could not load image");

  const maxSide = 1440;
  const scale = Math.min(1, maxSide / Math.max(sourceWidth, sourceHeight));
  const width = Math.round(sourceWidth * scale);
  const height = Math.round(sourceHeight * scale);
  const short = Math.min(width, height);

  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("Canvas unavailable");

  ctx.drawImage(source, 0, 0, width, height);
  ctx.textBaseline = "alphabetic";

  const pad = Math.round(short * 0.055);
  const brand = opts.brandName.trim() || "FitFo";
  const meal = opts.macros.mealName.trim() || "Meal";

  // Soft bottom veil — no hard card.
  const fadeH = Math.round(height * (opts.style === "minimal" ? 0.32 : 0.42));
  const fade = ctx.createLinearGradient(0, height - fadeH, 0, height);
  fade.addColorStop(0, "rgba(0,0,0,0)");
  fade.addColorStop(0.4, "rgba(0,0,0,0.28)");
  fade.addColorStop(1, "rgba(0,0,0,0.72)");
  ctx.fillStyle = fade;
  ctx.fillRect(0, height - fadeH, width, fadeH);

  // Top-left FitFo lockup
  const markSize = Math.round(short * 0.048);
  drawFitFoMark(ctx, logo, pad, pad, markSize, family);

  const macros = [
    { label: "cal", value: String(opts.macros.calories) },
    { label: "protein", value: `${opts.macros.protein}g` },
    { label: "carbs", value: `${opts.macros.carbs}g` },
    { label: "fat", value: `${opts.macros.fat}g` },
  ];

  if (opts.style === "stack") {
    // Big calorie left, P/C/F stacked right — still typography-only.
    const valueSize = Math.round(short * 0.11);
    const labelSize = Math.round(short * 0.028);
    const baseY = height - pad;

    ctx.fillStyle = ACCENT;
    ctx.font = `500 ${Math.round(labelSize * 0.95)}px ${family}`;
    ctx.fillText(brand.toUpperCase(), pad, baseY - valueSize - Math.round(short * 0.09));

    ctx.fillStyle = "#ffffff";
    ctx.font = `700 ${Math.round(short * 0.038)}px ${family}`;
    const mealMax = width - pad * 2;
    ctx.fillText(
      truncateToWidth(ctx, meal, mealMax),
      pad,
      baseY - valueSize - Math.round(short * 0.035),
    );

    ctx.fillStyle = "#ffffff";
    ctx.font = `900 ${valueSize}px ${family}`;
    ctx.fillText(String(opts.macros.calories), pad, baseY);
    const calW = ctx.measureText(String(opts.macros.calories)).width;
    ctx.fillStyle = "rgba(255,255,255,0.55)";
    ctx.font = `500 ${labelSize}px ${family}`;
    ctx.fillText("cal", pad + calW + Math.round(short * 0.018), baseY - Math.round(valueSize * 0.12));

    const rightX = width - pad;
    const rowGap = Math.round(short * 0.038);
    [
      { l: "protein", v: `${opts.macros.protein}g` },
      { l: "carbs", v: `${opts.macros.carbs}g` },
      { l: "fat", v: `${opts.macros.fat}g` },
    ].forEach((row, i) => {
      const y = baseY - (2 - i) * rowGap;
      ctx.textAlign = "right";
      ctx.fillStyle = "#ffffff";
      ctx.font = `700 ${Math.round(short * 0.036)}px ${family}`;
      ctx.fillText(row.v, rightX, y);
      ctx.fillStyle = "rgba(255,255,255,0.5)";
      ctx.font = `500 ${Math.round(short * 0.022)}px ${family}`;
      ctx.fillText(row.l, rightX, y - Math.round(short * 0.032));
    });
    ctx.textAlign = "left";
  } else if (opts.style === "minimal") {
    const baseY = height - pad;
    const calSize = Math.round(short * 0.12);

    ctx.fillStyle = "#ffffff";
    ctx.font = `900 ${calSize}px ${family}`;
    ctx.fillText(String(opts.macros.calories), pad, baseY - Math.round(short * 0.055));

    ctx.fillStyle = "rgba(255,255,255,0.55)";
    ctx.font = `500 ${Math.round(short * 0.026)}px ${family}`;
    const line = `${opts.macros.protein}p  ·  ${opts.macros.carbs}c  ·  ${opts.macros.fat}f`;
    ctx.fillText(line, pad, baseY);

    ctx.textAlign = "right";
    ctx.fillStyle = "rgba(255,255,255,0.7)";
    ctx.font = `500 ${Math.round(short * 0.026)}px ${family}`;
    ctx.fillText(brand, width - pad, baseY);
    ctx.textAlign = "left";
  } else {
    // Default sleek: type on fade, hairline macro row, logo already top-left.
    const baseY = height - pad;
    const titleSize = Math.round(short * 0.042);
    const valueSize = Math.round(short * 0.055);
    const labelSize = Math.round(short * 0.022);
    const brandSize = Math.round(short * 0.024);

    ctx.fillStyle = ACCENT;
    ctx.font = `500 ${brandSize}px ${family}`;
    ctx.fillText(brand.toUpperCase(), pad, baseY - valueSize - titleSize - Math.round(short * 0.055));

    ctx.fillStyle = "#ffffff";
    ctx.font = `700 ${titleSize}px ${family}`;
    ctx.fillText(
      truncateToWidth(ctx, meal, width - pad * 2),
      pad,
      baseY - valueSize - Math.round(short * 0.028),
    );

    // Macro row
    const colW = (width - pad * 2) / macros.length;
    macros.forEach((m, i) => {
      const x = pad + i * colW;
      ctx.fillStyle = "rgba(255,255,255,0.45)";
      ctx.font = `500 ${labelSize}px ${family}`;
      ctx.fillText(m.label, x, baseY - Math.round(valueSize * 0.85));
      ctx.fillStyle = "#ffffff";
      ctx.font = `900 ${valueSize}px ${family}`;
      ctx.fillText(m.value, x, baseY);

      if (i > 0) {
        ctx.strokeStyle = "rgba(255,255,255,0.14)";
        ctx.lineWidth = 1;
        const lineX = x - Math.round(short * 0.018);
        ctx.beginPath();
        ctx.moveTo(lineX, baseY - valueSize);
        ctx.lineTo(lineX, baseY);
        ctx.stroke();
      }
    });
  }

  const blob = await new Promise<Blob | null>((resolve) =>
    canvas.toBlob(resolve, "image/jpeg", 0.94),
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
  const previewUrlRef = useRef<string | null>(null);
  const exportUrlRef = useRef<string | null>(null);
  const sourceRef = useRef<ImageBitmap | null>(null);
  const logoRef = useRef<HTMLImageElement | null>(null);
  const [file, setFile] = useState<File | null>(null);
  const [previewUrl, setPreviewUrl] = useState<string | null>(null);
  const [sourceReady, setSourceReady] = useState(false);
  const [macros, setMacros] = useState<MacrosDraft | null>(null);
  const [style, setStyle] = useState<OverlayStyle>("sleek");
  const [note, setNote] = useState("");
  const [analyzing, setAnalyzing] = useState(false);
  const [exporting, setExporting] = useState(false);
  const [composing, setComposing] = useState(false);
  const [exportUrl, setExportUrl] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [items, setItems] = useState<MarketingMealMacros["items"]>([]);

  const replacePreviewUrl = useCallback((next: string | null) => {
    if (previewUrlRef.current) URL.revokeObjectURL(previewUrlRef.current);
    previewUrlRef.current = next;
    setPreviewUrl(next);
  }, []);

  const replaceExportUrl = useCallback((next: string | null) => {
    if (exportUrlRef.current) URL.revokeObjectURL(exportUrlRef.current);
    exportUrlRef.current = next;
    setExportUrl(next);
  }, []);

  const clearSource = useCallback(() => {
    if (sourceRef.current) {
      sourceRef.current.close();
      sourceRef.current = null;
    }
    setSourceReady(false);
  }, []);

  // Only revoke blob URLs on unmount.
  useEffect(() => {
    return () => {
      if (previewUrlRef.current) URL.revokeObjectURL(previewUrlRef.current);
      if (exportUrlRef.current) URL.revokeObjectURL(exportUrlRef.current);
      if (sourceRef.current) sourceRef.current.close();
    };
  }, []);

  // Prefetch logo once.
  useEffect(() => {
    let cancelled = false;
    void loadFitFoLogo().then((logo) => {
      if (!cancelled) logoRef.current = logo;
    });
    return () => {
      cancelled = true;
    };
  }, []);

  // Decode the meal photo once; redraws reuse this bitmap.
  useEffect(() => {
    if (!file) {
      clearSource();
      return;
    }
    let cancelled = false;
    setSourceReady(false);
    void (async () => {
      try {
        const bitmap = await loadBitmapFromFile(file);
        if (cancelled) {
          bitmap.close();
          return;
        }
        if (sourceRef.current) sourceRef.current.close();
        sourceRef.current = bitmap;
        setSourceReady(true);
      } catch (err) {
        if (!cancelled) {
          clearSource();
          setError(err instanceof Error ? err.message : "Could not load image.");
        }
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [file, clearSource]);

  const reset = useCallback(() => {
    replacePreviewUrl(null);
    replaceExportUrl(null);
    clearSource();
    setFile(null);
    setMacros(null);
    setItems([]);
    setError(null);
    setNote("");
    if (fileRef.current) fileRef.current.value = "";
  }, [replacePreviewUrl, replaceExportUrl, clearSource]);

  const onPick = async (picked: File | null) => {
    if (!picked) return;
    if (!picked.type.startsWith("image/")) {
      setError("Please choose a photo (JPG, PNG, or HEIC).");
      return;
    }
    replaceExportUrl(null);
    replacePreviewUrl(URL.createObjectURL(picked));
    setFile(picked);
    setMacros(null);
    setItems([]);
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

  const buildOverlayBlob = useCallback(async (): Promise<Blob> => {
    const source = sourceRef.current;
    if (!source || !macros) throw new Error("Could not load image");
    return composeMarketingImage({
      source,
      sourceWidth: source.width,
      sourceHeight: source.height,
      logo: logoRef.current,
      macros,
      brandName,
      style,
    });
  }, [macros, brandName, style]);

  const exportImage = async () => {
    if (!macros || !sourceRef.current) return;
    setExporting(true);
    setError(null);
    try {
      const blob = await buildOverlayBlob();
      const url = URL.createObjectURL(blob);
      replaceExportUrl(url);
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

  // Live preview: redraw overlay whenever macros / style change (photo stays cached).
  useEffect(() => {
    if (!sourceReady || !macros || !sourceRef.current) {
      if (!macros) replaceExportUrl(null);
      return;
    }
    let cancelled = false;
    const timer = setTimeout(() => {
      void (async () => {
        setComposing(true);
        try {
          const blob = await buildOverlayBlob();
          if (cancelled) return;
          replaceExportUrl(URL.createObjectURL(blob));
          setError(null);
        } catch (err) {
          if (!cancelled) {
            setError(err instanceof Error ? err.message : "Could not export image.");
          }
        } finally {
          if (!cancelled) setComposing(false);
        }
      })();
    }, 80);
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [
    sourceReady,
    macros,
    brandName,
    style,
    buildOverlayBlob,
    replaceExportUrl,
  ]);

  return (
    <div className="mx-auto w-full max-w-[1100px] px-1">
      <div className="mb-5 flex items-start justify-between gap-4">
        <div className="min-w-0">
          <h1
            className="text-[22px] font-bold tracking-[-0.03em] text-[#f5f5f4] sm:text-[24px]"
            style={{ fontFamily: "var(--font-display)" }}
          >
            Marketing materials
          </h1>
          <p className="mt-1 text-[13px] text-[#71717a]">
            Upload a meal photo. Get a share-ready macro overlay.
          </p>
        </div>
        {file ? (
          <button
            type="button"
            onClick={reset}
            className={`${dash.btnGhost} h-9 shrink-0 gap-1.5 self-start`}
          >
            <ImagePlus size={14} />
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
              ) : composing && !exportUrl ? (
                <div className="absolute inset-0 flex flex-col items-center justify-center bg-black/35">
                  <Loader2 className="h-6 w-6 animate-spin text-[#ff5a14]" />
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
                    ["sleek", "Sleek"],
                    ["stack", "Stack"],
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
            Estimates are for marketing. Tweak before posting. Branded as{" "}
            <span className="text-[#a1a1aa]">{brandName.trim() || "your brand"}</span>.
          </p>
        </div>
      </div>
    </div>
  );
}
