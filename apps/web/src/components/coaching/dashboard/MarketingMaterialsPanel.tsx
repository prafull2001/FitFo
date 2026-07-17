"use client";

import {
  ChevronLeft,
  ChevronRight,
  Download,
  ImagePlus,
  Loader2,
  RefreshCw,
  Sparkles,
  StickyNote,
  Upload,
  X,
} from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";

import {
  analyzeMarketingMealPhoto,
  CoachingApiError,
  deleteMarketingBatch,
  getMarketingBatch,
  patchMarketingBatch,
  patchMarketingSlide,
  putMarketingNotePhotos,
  saveMarketingBatch,
  type MarketingBatch,
  type MarketingMealMacroItem,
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

type PortionDraft = {
  name: string;
  amount: string;
  unit: string;
};

type OverlayStyle = "sleek" | "stack" | "minimal";

type Slide = {
  id: string;
  serverId: string | null;
  file: File | null;
  previewUrl: string;
  /** Remote CDN URLs must not be revoked. */
  previewRemote: boolean;
  macros: MacrosDraft | null;
  portions: PortionDraft[];
  items: MarketingMealMacroItem[];
  exportUrl: string | null;
  analyzing: boolean;
  composing: boolean;
  sourceReady: boolean;
  error: string | null;
};

const ACCENT = DASHBOARD.accent;
const LOGO_CANDIDATES = ["/vector-no-bg.png", "/Fitfo-VectorTrace-512.png", "/brand-square.png"];
const MAX_MEAL_PHOTOS = 6;
const MAX_NOTE_PHOTOS = 4;

function newSlideId(): string {
  return `slide-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
}

function clampInt(value: string, fallback = 0): number {
  const n = Math.round(Number(value));
  if (!Number.isFinite(n) || n < 0) return fallback;
  return Math.min(n, 9999);
}

function formatAmount(amount?: number): string {
  if (amount == null || !Number.isFinite(amount) || amount <= 0) return "";
  return Number.isInteger(amount) ? String(amount) : String(Math.round(amount * 10) / 10);
}

function normalizeUnit(unit?: string | null): string {
  const u = (unit || "").trim().toLowerCase();
  if (!u || u === "serving" || u === "servings") return "g";
  if (u === "gram" || u === "grams") return "g";
  if (u === "ounce" || u === "ounces") return "oz";
  if (u === "milliliter" || u === "milliliters" || u === "ml") return "ml";
  if (u === "cup" || u === "cups") return "cup";
  if (u === "egg" || u === "eggs") return "eggs";
  return (unit || "").trim();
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

function portionsFromItems(items: MarketingMealMacroItem[]): PortionDraft[] {
  return items.slice(0, 6).map((item) => ({
    name: (item.name || "Food").trim() || "Food",
    amount: formatAmount(item.amount),
    unit: normalizeUnit(item.unit),
  }));
}

function portionLine(p: PortionDraft): string {
  const name = p.name.trim() || "Food";
  const amount = p.amount.trim();
  const unit = p.unit.trim();
  if (!amount) return name;
  const qty = unit ? `${amount}${/^[a-zA-Z]/.test(unit) && unit.length <= 3 ? "" : " "}${unit}` : amount;
  // Prefer "40g protein powder" style for short units, else "name · 1 cup"
  if (unit && unit.length <= 3 && !/\s/.test(unit)) {
    return `${amount}${unit} ${name}`;
  }
  return `${name} · ${qty}`;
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

async function loadBitmapFromUrl(url: string): Promise<ImageBitmap> {
  if (typeof createImageBitmap === "function") {
    try {
      const res = await fetch(url);
      if (!res.ok) throw new Error("Could not load image");
      const blob = await res.blob();
      return await createImageBitmap(blob);
    } catch {
      // Fall through to <img> decode (handles some CORS/public URL cases).
    }
  }
  const img = await loadImage(url);
  if (typeof createImageBitmap !== "function") {
    throw new Error("Could not load image");
  }
  return createImageBitmap(img);
}

async function fileFromUrl(url: string, name: string): Promise<File> {
  const res = await fetch(url);
  if (!res.ok) throw new Error("Could not load image");
  const blob = await res.blob();
  const type = blob.type || "image/jpeg";
  return new File([blob], name, { type });
}

function portionsFromServer(
  portions: Array<{ name?: string; amount?: string; unit?: string }>,
): PortionDraft[] {
  return portions.slice(0, 6).map((p) => ({
    name: (p.name || "Food").trim() || "Food",
    amount: String(p.amount ?? "").trim(),
    unit: normalizeUnit(p.unit),
  }));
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

function drawMacroRow(
  ctx: CanvasRenderingContext2D,
  opts: {
    macros: MacrosDraft;
    pad: number;
    width: number;
    baseY: number;
    short: number;
    family: string;
    compact?: boolean;
  },
) {
  const { macros, pad, width, baseY, short, family, compact } = opts;
  const cols = [
    { label: "cal", value: String(macros.calories) },
    { label: "protein", value: `${macros.protein}g` },
    { label: "carbs", value: `${macros.carbs}g` },
    { label: "fat", value: `${macros.fat}g` },
  ];
  const valueSize = Math.round(short * (compact ? 0.042 : 0.055));
  const labelSize = Math.round(short * (compact ? 0.018 : 0.022));
  const colW = (width - pad * 2) / cols.length;
  cols.forEach((m, i) => {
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

async function composeMarketingImage(opts: {
  source: CanvasImageSource;
  sourceWidth: number;
  sourceHeight: number;
  logo: HTMLImageElement | null;
  macros: MacrosDraft;
  portions: PortionDraft[];
  showPortions: boolean;
  brandName: string;
  style: OverlayStyle;
}): Promise<Blob> {
  const family = await ensureSatoshiReady();
  const { source, sourceWidth, sourceHeight, logo } = opts;
  if (!sourceWidth || !sourceHeight) throw new Error("Could not load image");

  const portionLines = opts.showPortions
    ? opts.portions.map(portionLine).filter((l) => l.trim()).slice(0, 5)
    : [];
  const withPortions = portionLines.length > 0;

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

  // Soft bottom veil — deeper when portion lines need room.
  const fadeH = Math.round(
    height * (withPortions ? 0.52 : opts.style === "minimal" ? 0.32 : 0.42),
  );
  const fade = ctx.createLinearGradient(0, height - fadeH, 0, height);
  fade.addColorStop(0, "rgba(0,0,0,0)");
  fade.addColorStop(0.35, "rgba(0,0,0,0.28)");
  fade.addColorStop(1, "rgba(0,0,0,0.78)");
  ctx.fillStyle = fade;
  ctx.fillRect(0, height - fadeH, width, fadeH);

  // Top-left FitFo lockup
  const markSize = Math.round(short * 0.048);
  drawFitFoMark(ctx, logo, pad, pad, markSize, family);

  if (withPortions) {
    // Portions first, macros last.
    const baseY = height - pad;
    const lineSize = Math.round(short * 0.032);
    const lineGap = Math.round(short * 0.042);
    const brandSize = Math.round(short * 0.022);
    const macroBlock = Math.round(short * 0.09);
    const linesBlock = portionLines.length * lineGap;
    const topY = baseY - macroBlock - linesBlock - Math.round(short * 0.05);

    ctx.fillStyle = ACCENT;
    ctx.font = `500 ${brandSize}px ${family}`;
    ctx.fillText(brand.toUpperCase(), pad, topY);

    portionLines.forEach((line, i) => {
      const y = topY + Math.round(short * 0.04) + (i + 1) * lineGap;
      ctx.fillStyle = "#ffffff";
      ctx.font = `700 ${lineSize}px ${family}`;
      ctx.fillText(truncateToWidth(ctx, line, width - pad * 2), pad, y);
    });

    drawMacroRow(ctx, {
      macros: opts.macros,
      pad,
      width,
      baseY,
      short,
      family,
      compact: true,
    });
  } else if (opts.style === "stack") {
    const valueSize = Math.round(short * 0.11);
    const labelSize = Math.round(short * 0.028);
    const baseY = height - pad;

    ctx.fillStyle = ACCENT;
    ctx.font = `500 ${Math.round(labelSize * 0.95)}px ${family}`;
    ctx.fillText(brand.toUpperCase(), pad, baseY - valueSize - Math.round(short * 0.09));

    ctx.fillStyle = "#ffffff";
    ctx.font = `700 ${Math.round(short * 0.038)}px ${family}`;
    ctx.fillText(
      truncateToWidth(ctx, meal, width - pad * 2),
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
    // Default sleek: meal title + macro row.
    const baseY = height - pad;
    const titleSize = Math.round(short * 0.042);
    const valueSize = Math.round(short * 0.055);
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

    drawMacroRow(ctx, {
      macros: opts.macros,
      pad,
      width,
      baseY,
      short,
      family,
    });
  }

  const blob = await new Promise<Blob | null>((resolve) =>
    canvas.toBlob(resolve, "image/jpeg", 0.94),
  );
  if (!blob) throw new Error("Could not export image");
  return blob;
}

function mealDownloadName(mealName: string, index: number): string {
  const slug =
    mealName
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-|-$/g, "")
      .slice(0, 40) || `meal-${index + 1}`;
  return `fitfo-${slug}-macros.jpg`;
}

export function MarketingMaterialsPanel({
  brandName,
}: {
  brandName: string;
}) {
  const mealFileRef = useRef<HTMLInputElement>(null);
  const noteFileRef = useRef<HTMLInputElement>(null);
  const sourcesRef = useRef<Map<string, ImageBitmap>>(new Map());
  const exportUrlsRef = useRef<Map<string, string>>(new Map());
  const logoRef = useRef<HTMLImageElement | null>(null);
  const notePreviewUrlsRef = useRef<string[]>([]);

  const [slides, setSlides] = useState<Slide[]>([]);
  const [activeIndex, setActiveIndex] = useState(0);
  const [note, setNote] = useState("");
  const [notePhotos, setNotePhotos] = useState<File[]>([]);
  const [notePreviewUrls, setNotePreviewUrls] = useState<string[]>([]);
  const [notePreviewsRemote, setNotePreviewsRemote] = useState(false);
  const notePreviewsRemoteRef = useRef(false);
  const [showPortions, setShowPortions] = useState(true);
  const [style, setStyle] = useState<OverlayStyle>("sleek");
  const [exporting, setExporting] = useState(false);
  const [batchError, setBatchError] = useState<string | null>(null);
  const [batchId, setBatchId] = useState<string | null>(null);
  const [loadingBatch, setLoadingBatch] = useState(true);
  const [saving, setSaving] = useState(false);
  const [saveLabel, setSaveLabel] = useState<string | null>(null);
  const hydrateDoneRef = useRef(false);
  const skipAutosaveRef = useRef(true);

  const active = slides[activeIndex] ?? null;
  const anyAnalyzing = slides.some((s) => s.analyzing);
  const readyCount = slides.filter((s) => s.macros).length;

  const patchSlide = useCallback((id: string, patch: Partial<Slide>) => {
    setSlides((prev) => prev.map((s) => (s.id === id ? { ...s, ...patch } : s)));
  }, []);

  const revokeExportUrl = useCallback((id: string) => {
    const prev = exportUrlsRef.current.get(id);
    if (prev) {
      URL.revokeObjectURL(prev);
      exportUrlsRef.current.delete(id);
    }
  }, []);

  const setSlideExportUrl = useCallback(
    (id: string, url: string | null) => {
      revokeExportUrl(id);
      if (url) exportUrlsRef.current.set(id, url);
      patchSlide(id, { exportUrl: url });
    },
    [patchSlide, revokeExportUrl],
  );

  const disposeSlides = useCallback(
    (list: Slide[]) => {
      for (const s of list) {
        if (!s.previewRemote) URL.revokeObjectURL(s.previewUrl);
        revokeExportUrl(s.id);
        const bmp = sourcesRef.current.get(s.id);
        if (bmp) {
          bmp.close();
          sourcesRef.current.delete(s.id);
        }
      }
    },
    [revokeExportUrl],
  );

  const clearNotePreviews = useCallback(() => {
    if (!notePreviewsRemoteRef.current) {
      for (const url of notePreviewUrlsRef.current) URL.revokeObjectURL(url);
    }
    notePreviewUrlsRef.current = [];
    notePreviewsRemoteRef.current = false;
    setNotePreviewUrls([]);
    setNotePreviewsRemote(false);
  }, []);

  const slidesRef = useRef(slides);
  slidesRef.current = slides;
  const decodingRef = useRef<Set<string>>(new Set());

  useEffect(() => {
    return () => {
      disposeSlides(slidesRef.current);
      clearNotePreviews();
      decodingRef.current.clear();
    };
  }, [disposeSlides, clearNotePreviews]);

  useEffect(() => {
    let cancelled = false;
    void loadFitFoLogo().then((logo) => {
      if (!cancelled) logoRef.current = logo;
    });
    return () => {
      cancelled = true;
    };
  }, []);

  // Decode each slide's meal photo once (tracked so sibling patches don't cancel).
  useEffect(() => {
    for (const slide of slides) {
      if (
        slide.sourceReady ||
        sourcesRef.current.has(slide.id) ||
        decodingRef.current.has(slide.id)
      ) {
        continue;
      }
      const id = slide.id;
      const file = slide.file;
      const url = slide.previewUrl;
      decodingRef.current.add(id);
      void (async () => {
        try {
          const bitmap = file
            ? await loadBitmapFromFile(file)
            : await loadBitmapFromUrl(url);
          if (!slidesRef.current.some((s) => s.id === id)) {
            bitmap.close();
            return;
          }
          const old = sourcesRef.current.get(id);
          if (old) old.close();
          sourcesRef.current.set(id, bitmap);
          patchSlide(id, { sourceReady: true });
        } catch (err) {
          if (slidesRef.current.some((s) => s.id === id)) {
            patchSlide(id, {
              sourceReady: false,
              error: err instanceof Error ? err.message : "Could not load image.",
            });
          }
        } finally {
          decodingRef.current.delete(id);
        }
      })();
    }
  }, [slides, patchSlide]);

  const resolveMealFile = useCallback(async (slide: Slide): Promise<File> => {
    if (slide.file) return slide.file;
    return fileFromUrl(slide.previewUrl, `meal-${slide.id}.jpg`);
  }, []);

  const resolveNoteFiles = useCallback(async (): Promise<File[]> => {
    if (notePhotos.length > 0) return notePhotos;
    if (!notePreviewsRemote || notePreviewUrls.length === 0) return [];
    return Promise.all(
      notePreviewUrls.map((url, i) => fileFromUrl(url, `note-${i + 1}.jpg`)),
    );
  }, [notePhotos, notePreviewsRemote, notePreviewUrls]);

  const analyzeSlide = useCallback(
    async (
      slide: Slide,
      sharedNote: string,
      sharedNotes: File[],
    ): Promise<Slide | null> => {
      patchSlide(slide.id, { analyzing: true, error: null });
      try {
        const mealFile = await resolveMealFile(slide);
        const result = await analyzeMarketingMealPhoto(mealFile, {
          note: sharedNote || undefined,
          notePhotos: sharedNotes,
        });
        const nextItems = result.items ?? [];
        const next: Slide = {
          ...slide,
          analyzing: false,
          file: mealFile,
          macros: macrosFromResult(result),
          items: nextItems,
          portions: portionsFromItems(nextItems),
          error: null,
        };
        patchSlide(slide.id, {
          analyzing: false,
          file: mealFile,
          macros: next.macros,
          items: nextItems,
          portions: next.portions,
          error: null,
        });
        return next;
      } catch (err) {
        const message =
          err instanceof CoachingApiError
            ? err.message
            : "Could not analyze that photo. Try again.";
        patchSlide(slide.id, { analyzing: false, error: message });
        return null;
      }
    },
    [patchSlide, resolveMealFile],
  );

  const applyServerBatch = useCallback(
    (batch: MarketingBatch) => {
      skipAutosaveRef.current = true;
      setBatchId(batch.id);
      setNote(batch.note || "");
      setShowPortions(batch.show_portions !== false);
      setStyle(
        batch.overlay_style === "stack" || batch.overlay_style === "minimal"
          ? batch.overlay_style
          : "sleek",
      );

      const noteUrls = (batch.note_photos || [])
        .slice()
        .sort((a, b) => a.sort_index - b.sort_index)
        .map((n) => n.photo_url)
        .filter(Boolean);
      clearNotePreviews();
      notePreviewUrlsRef.current = noteUrls;
      notePreviewsRemoteRef.current = true;
      setNotePreviewUrls(noteUrls);
      setNotePreviewsRemote(true);
      setNotePhotos([]);

      setSlides((prev) => {
        disposeSlides(prev);
        return (batch.slides || [])
          .slice()
          .sort((a, b) => a.sort_index - b.sort_index)
          .map((s) => ({
            id: newSlideId(),
            serverId: s.id,
            file: null,
            previewUrl: s.meal_photo_url,
            previewRemote: true,
            macros: {
              mealName: s.meal_name || "Meal",
              calories: s.calories || 0,
              protein: s.protein_g || 0,
              carbs: s.carbs_g || 0,
              fat: s.fat_g || 0,
            },
            portions: portionsFromServer(s.portions || []),
            items: Array.isArray(s.items) ? s.items : [],
            exportUrl: null,
            analyzing: false,
            composing: false,
            sourceReady: false,
            error: null,
          }));
      });
      setActiveIndex(0);
      setSaveLabel("Loaded saved batch");
      setTimeout(() => {
        skipAutosaveRef.current = false;
      }, 400);
    },
    [clearNotePreviews, disposeSlides],
  );

  // Resume draft across sessions.
  useEffect(() => {
    if (hydrateDoneRef.current) return;
    hydrateDoneRef.current = true;
    let cancelled = false;
    void (async () => {
      setLoadingBatch(true);
      try {
        const batch = await getMarketingBatch();
        if (cancelled) return;
        if (batch?.slides?.length) {
          applyServerBatch(batch);
        } else {
          skipAutosaveRef.current = false;
        }
      } catch (err) {
        if (!cancelled) {
          // Missing migration / first visit — stay empty, don't block upload.
          const msg =
            err instanceof CoachingApiError ? err.message : "Could not load saved batch.";
          if (!/migration required/i.test(msg)) {
            setBatchError(msg);
          }
          skipAutosaveRef.current = false;
        }
      } finally {
        if (!cancelled) setLoadingBatch(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [applyServerBatch]);

  const persistFullBatch = useCallback(
    async (list: Slide[], sharedNote: string, sharedNotes: File[]) => {
      const ready = list.filter((s) => s.macros && (s.file || s.previewUrl));
      if (ready.length === 0) return;
      setSaving(true);
      try {
        const mealFiles = await Promise.all(ready.map((s) => resolveMealFile(s)));
        const batch = await saveMarketingBatch({
          mealPhotos: mealFiles,
          notePhotos: sharedNotes,
          note: sharedNote,
          showPortions,
          overlayStyle: style,
          slides: ready.map((s) => ({
            meal_name: s.macros!.mealName,
            calories: s.macros!.calories,
            protein_g: s.macros!.protein,
            carbs_g: s.macros!.carbs,
            fat_g: s.macros!.fat,
            portions: s.portions,
            items: s.items,
          })),
        });
        setBatchId(batch.id);
        setSlides((prev) =>
          prev.map((s, i) => {
            const serverSlide = batch.slides[i];
            return serverSlide ? { ...s, serverId: serverSlide.id } : s;
          }),
        );
        setSaveLabel("Saved for your team");
      } catch (err) {
        const message =
          err instanceof CoachingApiError
            ? err.message
            : "Could not save batch. Edits stay on this device until save works.";
        setBatchError(message);
      } finally {
        setSaving(false);
      }
    },
    [resolveMealFile, showPortions, style],
  );

  const reset = useCallback(() => {
    void deleteMarketingBatch().catch(() => {
      // Best-effort; local clear still proceeds.
    });
    setSlides((prev) => {
      disposeSlides(prev);
      return [];
    });
    setActiveIndex(0);
    setBatchError(null);
    setBatchId(null);
    setNote("");
    setNotePhotos([]);
    clearNotePreviews();
    setSaveLabel(null);
    skipAutosaveRef.current = false;
    if (mealFileRef.current) mealFileRef.current.value = "";
    if (noteFileRef.current) noteFileRef.current.value = "";
  }, [disposeSlides, clearNotePreviews]);

  const onPickMeals = async (fileList: FileList | null) => {
    if (!fileList?.length) return;
    const images = Array.from(fileList)
      .filter((f) => f.type.startsWith("image/"))
      .slice(0, MAX_MEAL_PHOTOS);
    if (images.length === 0) {
      setBatchError("Please choose photos (JPG, PNG, or HEIC).");
      return;
    }
    if (fileList.length > MAX_MEAL_PHOTOS) {
      setBatchError(`Using the first ${MAX_MEAL_PHOTOS} photos.`);
    } else {
      setBatchError(null);
    }

    skipAutosaveRef.current = true;
    setSlides((prev) => {
      disposeSlides(prev);
      return [];
    });
    setActiveIndex(0);
    setBatchId(null);

    const created: Slide[] = images.map((file) => ({
      id: newSlideId(),
      serverId: null,
      file,
      previewUrl: URL.createObjectURL(file),
      previewRemote: false,
      macros: null,
      portions: [],
      items: [],
      exportUrl: null,
      analyzing: true,
      composing: false,
      sourceReady: false,
      error: null,
    }));
    setSlides(created);

    const notesForAnalyze = await resolveNoteFiles();
    const analyzed = (
      await Promise.all(created.map((slide) => analyzeSlide(slide, note, notesForAnalyze)))
    ).filter((s): s is Slide => Boolean(s?.macros));

    // Persist after analysis so another session can resume.
    await persistFullBatch(analyzed.length ? analyzed : created, note, notesForAnalyze);
    skipAutosaveRef.current = false;
  };

  const onPickNotePhotos = (fileList: FileList | null) => {
    if (!fileList?.length) return;
    const images = Array.from(fileList)
      .filter((f) => f.type.startsWith("image/"))
      .slice(0, MAX_NOTE_PHOTOS);
    clearNotePreviews();
    const urls = images.map((f) => URL.createObjectURL(f));
    notePreviewUrlsRef.current = urls;
    setNotePhotos(images);
    setNotePreviewUrls(urls);
    notePreviewsRemoteRef.current = false;
    setNotePreviewsRemote(false);
    if (noteFileRef.current) noteFileRef.current.value = "";

    if (batchId) {
      void (async () => {
        setSaving(true);
        try {
          await putMarketingNotePhotos(images);
          setSaveLabel("Note photos saved");
        } catch (err) {
          setBatchError(
            err instanceof CoachingApiError
              ? err.message
              : "Could not save note photos.",
          );
        } finally {
          setSaving(false);
        }
      })();
    }
  };

  const removeNotePhoto = (index: number) => {
    setNotePhotos((prev) => prev.filter((_, i) => i !== index));
    setNotePreviewUrls((prev) => {
      const next = [...prev];
      const [removed] = next.splice(index, 1);
      if (removed && !notePreviewsRemote) URL.revokeObjectURL(removed);
      notePreviewUrlsRef.current = next;
      return next;
    });
  };

  const reanalyzeActive = async () => {
    if (!active) return;
    const notes = await resolveNoteFiles();
    const updated = await analyzeSlide(active, note, notes);
    const list = slidesRef.current.map((s) =>
      updated && s.id === updated.id ? updated : s,
    );
    await persistFullBatch(list, note, notes);
  };

  const reanalyzeAll = async () => {
    if (slides.length === 0) return;
    const notes = await resolveNoteFiles();
    const results = await Promise.all(
      slides.map((slide) => analyzeSlide(slide, note, notes)),
    );
    const byId = new Map(
      results.filter((s): s is Slide => Boolean(s)).map((s) => [s.id, s]),
    );
    const list = slidesRef.current.map((s) => byId.get(s.id) ?? s);
    await persistFullBatch(list, note, notes);
  };

  const portionsKey =
    active?.portions.map((p) => `${p.name}|${p.amount}|${p.unit}`).join(";") ?? "";

  // Autosave prefs + active slide edits (debounced).
  useEffect(() => {
    if (skipAutosaveRef.current || loadingBatch || !batchId || !active?.serverId || !active.macros) {
      return;
    }
    const slideId = active.serverId;
    const macros = active.macros;
    const portions = active.portions;
    const items = active.items;
    const timer = setTimeout(() => {
      void (async () => {
        setSaving(true);
        try {
          await patchMarketingBatch({
            note,
            show_portions: showPortions,
            overlay_style: style,
          });
          await patchMarketingSlide(slideId, {
            meal_name: macros.mealName,
            calories: macros.calories,
            protein_g: macros.protein,
            carbs_g: macros.carbs,
            fat_g: macros.fat,
            portions,
            items,
          });
          setSaveLabel("Saved");
        } catch {
          // Keep local edits; next change will retry.
        } finally {
          setSaving(false);
        }
      })();
    }, 700);
    return () => clearTimeout(timer);
  }, [
    batchId,
    loadingBatch,
    note,
    showPortions,
    style,
    active?.serverId,
    active?.macros?.mealName,
    active?.macros?.calories,
    active?.macros?.protein,
    active?.macros?.carbs,
    active?.macros?.fat,
    portionsKey,
    active?.items,
  ]);

  const updateActiveMacros = (patch: Partial<MacrosDraft>) => {
    if (!active?.macros) return;
    patchSlide(active.id, { macros: { ...active.macros, ...patch } });
  };

  const updateActivePortion = (index: number, patch: Partial<PortionDraft>) => {
    if (!active) return;
    patchSlide(active.id, {
      portions: active.portions.map((row, i) => (i === index ? { ...row, ...patch } : row)),
    });
  };

  const buildOverlayBlobFor = useCallback(
    async (slide: Slide): Promise<Blob> => {
      const source = sourcesRef.current.get(slide.id);
      if (!source || !slide.macros) throw new Error("Could not load image");
      return composeMarketingImage({
        source,
        sourceWidth: source.width,
        sourceHeight: source.height,
        logo: logoRef.current,
        macros: slide.macros,
        portions: slide.portions,
        showPortions,
        brandName,
        style,
      });
    },
    [showPortions, brandName, style],
  );

  const exportActive = async () => {
    if (!active?.macros) return;
    setExporting(true);
    try {
      const blob = await buildOverlayBlobFor(active);
      const url = URL.createObjectURL(blob);
      setSlideExportUrl(active.id, url);
      const a = document.createElement("a");
      a.href = url;
      a.download = mealDownloadName(active.macros.mealName, activeIndex);
      a.click();
    } catch (err) {
      patchSlide(active.id, {
        error: err instanceof Error ? err.message : "Could not export image.",
      });
    } finally {
      setExporting(false);
    }
  };

  const exportAll = async () => {
    const ready = slides.filter((s) => s.macros && sourcesRef.current.has(s.id));
    if (ready.length === 0) return;
    setExporting(true);
    try {
      for (let i = 0; i < ready.length; i++) {
        const slide = ready[i]!;
        const blob = await buildOverlayBlobFor(slide);
        const url = URL.createObjectURL(blob);
        setSlideExportUrl(slide.id, url);
        const a = document.createElement("a");
        a.href = url;
        a.download = mealDownloadName(slide.macros!.mealName, slides.indexOf(slide));
        a.click();
        await new Promise((r) => setTimeout(r, 120));
      }
    } catch (err) {
      setBatchError(err instanceof Error ? err.message : "Could not export images.");
    } finally {
      setExporting(false);
    }
  };

  // Live preview for the active slide (deps are field-level so composing flags don't loop).
  useEffect(() => {
    if (!active?.id || !active.sourceReady || !active.macros) return;
    const source = sourcesRef.current.get(active.id);
    if (!source) return;

    const slideId = active.id;
    const macrosSnapshot = active.macros;
    const portionsSnapshot = active.portions;
    let cancelled = false;
    const timer = setTimeout(() => {
      void (async () => {
        patchSlide(slideId, { composing: true });
        try {
          const blob = await composeMarketingImage({
            source,
            sourceWidth: source.width,
            sourceHeight: source.height,
            logo: logoRef.current,
            macros: macrosSnapshot,
            portions: portionsSnapshot,
            showPortions,
            brandName,
            style,
          });
          if (cancelled) return;
          setSlideExportUrl(slideId, URL.createObjectURL(blob));
          patchSlide(slideId, { composing: false, error: null });
        } catch (err) {
          if (!cancelled) {
            patchSlide(slideId, {
              composing: false,
              error: err instanceof Error ? err.message : "Could not export image.",
            });
          }
        }
      })();
    }, 80);
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [
    active?.id,
    active?.sourceReady,
    active?.macros?.mealName,
    active?.macros?.calories,
    active?.macros?.protein,
    active?.macros?.carbs,
    active?.macros?.fat,
    portionsKey,
    showPortions,
    brandName,
    style,
    setSlideExportUrl,
    patchSlide,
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
            Drop up to {MAX_MEAL_PHOTOS} meal photos. Saved for anyone on this coach login.
          </p>
          {saving || saveLabel ? (
            <p className="mt-1 text-[12px] text-[#a1a1aa]">
              {saving ? "Saving…" : saveLabel}
            </p>
          ) : null}
        </div>
        {slides.length > 0 ? (
          <button
            type="button"
            onClick={reset}
            className={`${dash.btnGhost} h-9 shrink-0 gap-1.5 self-start`}
          >
            <ImagePlus size={14} />
            New batch
          </button>
        ) : null}
      </div>

      <div className="grid gap-5 lg:grid-cols-[1fr_360px]">
        <div className={`${dash.card} overflow-hidden p-3 sm:p-4`}>
          {loadingBatch ? (
            <div className="flex min-h-[420px] w-full flex-col items-center justify-center rounded-xl bg-[#0d0d0e]">
              <Loader2 className="h-8 w-8 animate-spin text-[#ff5a14]" />
              <p className="mt-3 text-[14px] font-semibold text-[#a1a1aa]">
                Loading saved batch…
              </p>
            </div>
          ) : slides.length === 0 ? (
            <button
              type="button"
              onClick={() => mealFileRef.current?.click()}
              className="flex min-h-[420px] w-full flex-col items-center justify-center rounded-xl border border-dashed border-white/15 bg-[#0d0d0e] px-6 text-center transition-colors hover:border-[#ff5a14]/50 hover:bg-[#121214]"
            >
              <span className="flex h-14 w-14 items-center justify-center rounded-2xl bg-[rgba(255,90,20,0.14)] text-[#ff5a14]">
                <Upload size={24} />
              </span>
              <p className="mt-4 text-[16px] font-bold text-[#f5f5f4]">
                Upload meal photos
              </p>
              <p className="mt-1.5 max-w-sm text-[13px] text-[#71717a]">
                Select up to {MAX_MEAL_PHOTOS} at once. We analyze each one and build a slideshow
                you can edit before download.
              </p>
              <span className={`${dash.btnAccent} mt-5`}>Choose photos</span>
            </button>
          ) : (
            <div className="space-y-3">
              <div className="relative overflow-hidden rounded-xl bg-black">
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img
                  src={active?.exportUrl || active?.previewUrl || ""}
                  alt={active?.macros?.mealName || `Meal ${activeIndex + 1}`}
                  className="mx-auto max-h-[62vh] w-full object-contain"
                />
                {active?.analyzing ? (
                  <div className="absolute inset-0 flex flex-col items-center justify-center bg-black/55 backdrop-blur-[2px]">
                    <Loader2 className="h-8 w-8 animate-spin text-[#ff5a14]" />
                    <p className="mt-3 text-[14px] font-semibold text-white">
                      Reading macros… {readyCount}/{slides.length}
                    </p>
                  </div>
                ) : active?.composing && !active.exportUrl ? (
                  <div className="absolute inset-0 flex flex-col items-center justify-center bg-black/35">
                    <Loader2 className="h-6 w-6 animate-spin text-[#ff5a14]" />
                  </div>
                ) : null}

                {slides.length > 1 ? (
                  <>
                    <button
                      type="button"
                      aria-label="Previous photo"
                      disabled={activeIndex <= 0}
                      onClick={() => setActiveIndex((i) => Math.max(0, i - 1))}
                      className="absolute left-2 top-1/2 flex h-10 w-10 -translate-y-1/2 items-center justify-center rounded-full bg-black/55 text-white backdrop-blur-sm disabled:opacity-30"
                    >
                      <ChevronLeft size={20} />
                    </button>
                    <button
                      type="button"
                      aria-label="Next photo"
                      disabled={activeIndex >= slides.length - 1}
                      onClick={() =>
                        setActiveIndex((i) => Math.min(slides.length - 1, i + 1))
                      }
                      className="absolute right-2 top-1/2 flex h-10 w-10 -translate-y-1/2 items-center justify-center rounded-full bg-black/55 text-white backdrop-blur-sm disabled:opacity-30"
                    >
                      <ChevronRight size={20} />
                    </button>
                    <div className="absolute bottom-3 left-1/2 -translate-x-1/2 rounded-full bg-black/55 px-3 py-1 text-[12px] font-semibold text-white backdrop-blur-sm">
                      {activeIndex + 1} / {slides.length}
                    </div>
                  </>
                ) : null}
              </div>

              {slides.length > 1 ? (
                <div className="flex gap-2 overflow-x-auto pb-1">
                  {slides.map((slide, i) => (
                    <button
                      key={slide.id}
                      type="button"
                      onClick={() => setActiveIndex(i)}
                      className={`relative h-16 w-16 shrink-0 overflow-hidden rounded-lg border-2 transition-colors ${
                        i === activeIndex
                          ? "border-[#ff5a14]"
                          : "border-transparent opacity-70 hover:opacity-100"
                      }`}
                    >
                      {/* eslint-disable-next-line @next/next/no-img-element */}
                      <img
                        src={slide.exportUrl || slide.previewUrl}
                        alt=""
                        className="h-full w-full object-cover"
                      />
                      {slide.analyzing ? (
                        <span className="absolute inset-0 flex items-center justify-center bg-black/50">
                          <Loader2 size={14} className="animate-spin text-[#ff5a14]" />
                        </span>
                      ) : null}
                    </button>
                  ))}
                </div>
              ) : null}
            </div>
          )}
          <input
            ref={mealFileRef}
            type="file"
            accept="image/*"
            multiple
            className="hidden"
            onChange={(e) => void onPickMeals(e.target.files)}
          />
          <input
            ref={noteFileRef}
            type="file"
            accept="image/*"
            multiple
            className="hidden"
            onChange={(e) => onPickNotePhotos(e.target.files)}
          />
        </div>

        <div className="flex flex-col gap-4">
          <div className={`${dash.card} p-4`}>
            <p className="text-[11px] font-bold uppercase tracking-[0.14em] text-[#52525b]">
              Notes
            </p>
            <input
              type="text"
              value={note}
              onChange={(e) => setNote(e.target.value)}
              placeholder="e.g. 6 oz turkey, 1 cup rice"
              className={`${dash.input} mt-2 h-10 w-full`}
              disabled={anyAnalyzing}
            />
            <p className="mt-3 text-[12px] text-[#71717a]">
              Or feed notes as photos (handwriting, labels, screenshots).
            </p>
            <div className="mt-2 flex flex-wrap gap-2">
              {notePreviewUrls.map((url, i) => (
                <div
                  key={`${url}-${i}`}
                  className="relative h-14 w-14 overflow-hidden rounded-lg border border-white/10"
                >
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img src={url} alt="" className="h-full w-full object-cover" />
                  <button
                    type="button"
                    aria-label="Remove note photo"
                    onClick={() => removeNotePhoto(i)}
                    className="absolute right-0.5 top-0.5 flex h-5 w-5 items-center justify-center rounded-full bg-black/70 text-white"
                  >
                    <X size={10} />
                  </button>
                </div>
              ))}
              {notePhotos.length < MAX_NOTE_PHOTOS ? (
                <button
                  type="button"
                  onClick={() => noteFileRef.current?.click()}
                  disabled={anyAnalyzing}
                  className="flex h-14 w-14 flex-col items-center justify-center rounded-lg border border-dashed border-white/15 text-[#71717a] transition-colors hover:border-[#ff5a14]/50 hover:text-[#ff5a14] disabled:opacity-50"
                >
                  <StickyNote size={16} />
                  <span className="mt-0.5 text-[9px] font-bold">Add</span>
                </button>
              ) : null}
            </div>
            {active ? (
              <div className="mt-3 flex flex-col gap-2">
                <button
                  type="button"
                  onClick={() => void reanalyzeActive()}
                  disabled={anyAnalyzing}
                  className={`${dash.btnGhost} w-full gap-2 disabled:opacity-50`}
                >
                  {active.analyzing ? (
                    <Loader2 size={14} className="animate-spin" />
                  ) : (
                    <RefreshCw size={14} />
                  )}
                  Re-analyze this photo
                </button>
                {slides.length > 1 ? (
                  <button
                    type="button"
                    onClick={() => void reanalyzeAll()}
                    disabled={anyAnalyzing}
                    className={`${dash.btnGhost} w-full gap-2 disabled:opacity-50`}
                  >
                    {anyAnalyzing ? (
                      <Loader2 size={14} className="animate-spin" />
                    ) : (
                      <RefreshCw size={14} />
                    )}
                    Re-analyze all with notes
                  </button>
                ) : null}
              </div>
            ) : null}
          </div>

          {active?.macros ? (
            <div className={`${dash.card} p-4`}>
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <Sparkles size={14} className="text-[#ff5a14]" />
                  <p className="text-[11px] font-bold uppercase tracking-[0.14em] text-[#52525b]">
                    Edit slide {activeIndex + 1}
                  </p>
                </div>
                {slides.length > 1 ? (
                  <span className="text-[11px] text-[#52525b]">
                    {readyCount}/{slides.length} ready
                  </span>
                ) : null}
              </div>
              <label className="mt-3 block">
                <span className="text-[12px] text-[#71717a]">Meal name</span>
                <input
                  type="text"
                  value={active.macros.mealName}
                  onChange={(e) => updateActiveMacros({ mealName: e.target.value })}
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
                      value={active.macros![key]}
                      onChange={(e) =>
                        updateActiveMacros({
                          [key]: clampInt(e.target.value, active.macros![key]),
                        })
                      }
                      className={`${dash.input} mt-1 h-10 w-full`}
                    />
                  </label>
                ))}
              </div>
              {active.portions.length > 0 ? (
                <div className="mt-3 space-y-2 border-t border-white/6 pt-3">
                  <div className="flex items-center justify-between gap-2">
                    <p className="text-[11px] font-bold uppercase tracking-[0.14em] text-[#52525b]">
                      Portions
                    </p>
                    <button
                      type="button"
                      onClick={() => setShowPortions((v) => !v)}
                      className={`rounded-[8px] px-2.5 py-1 text-[11px] font-bold transition-colors ${
                        showPortions
                          ? "bg-[#ff5a14] text-black"
                          : "border border-white/10 bg-[#1f1f22] text-[#a1a1aa]"
                      }`}
                    >
                      {showPortions ? "On overlay" : "Off"}
                    </button>
                  </div>
                  {showPortions ? (
                    <div className="space-y-2">
                      {active.portions.map((p, i) => (
                        <div
                          key={`portion-${i}`}
                          className="grid grid-cols-[1fr_64px_52px] gap-1.5"
                        >
                          <input
                            type="text"
                            value={p.name}
                            onChange={(e) => updateActivePortion(i, { name: e.target.value })}
                            className={`${dash.input} h-9 w-full`}
                            placeholder="Food"
                          />
                          <input
                            type="text"
                            inputMode="decimal"
                            value={p.amount}
                            onChange={(e) =>
                              updateActivePortion(i, { amount: e.target.value })
                            }
                            className={`${dash.input} h-9 w-full tabular-nums`}
                            placeholder="40"
                          />
                          <input
                            type="text"
                            value={p.unit}
                            onChange={(e) => updateActivePortion(i, { unit: e.target.value })}
                            className={`${dash.input} h-9 w-full`}
                            placeholder="g"
                          />
                        </div>
                      ))}
                    </div>
                  ) : active.items.length > 0 ? (
                    <ul className="space-y-1.5">
                      {active.items.slice(0, 6).map((item, i) => (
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
            </div>
          ) : null}

          {readyCount > 0 ? (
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

          {batchError || active?.error ? (
            <div className="rounded-xl border border-[rgba(239,68,68,0.35)] bg-[rgba(239,68,68,0.12)] px-3.5 py-3 text-[13px] text-[#fca5a5]">
              {active?.error || batchError}
            </div>
          ) : null}

          {active?.macros ? (
            <div className="flex flex-col gap-2">
              <button
                type="button"
                onClick={() => void exportActive()}
                disabled={exporting || active.analyzing}
                className={`${dash.btnAccent} h-12 w-full gap-2 text-[14px] disabled:opacity-50`}
              >
                {exporting ? (
                  <Loader2 size={16} className="animate-spin" />
                ) : (
                  <Download size={16} />
                )}
                Download this photo
              </button>
              {readyCount > 1 ? (
                <button
                  type="button"
                  onClick={() => void exportAll()}
                  disabled={exporting || anyAnalyzing}
                  className={`${dash.btnGhost} h-11 w-full gap-2 disabled:opacity-50`}
                >
                  <Download size={14} />
                  Download all ({readyCount})
                </button>
              ) : null}
            </div>
          ) : null}

          <p className="px-1 text-[12px] leading-relaxed text-[#52525b]">
            Estimates are for marketing. Edit any slide before posting. Branded as{" "}
            <span className="text-[#a1a1aa]">{brandName.trim() || "your brand"}</span>.
          </p>
        </div>
      </div>
    </div>
  );
}
