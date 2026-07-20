"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { Check, Loader2, Mic, RotateCcw, Sparkles, X } from "lucide-react";

import {
  applyClientNutritionAiEdit,
  applyPlanReviewNutritionAiEdit,
  generateClientMealPlan,
  generatePlanReviewMealPlan,
  previewNutritionAiEdit,
  previewPlanReviewNutritionAiEdit,
  type CoachNutritionMealPlan,
  type CoachNutritionSkeleton,
  type PlanReviewNutritionAiEditPreview,
} from "@/lib/coachingApi";
import {
  commitNutritionMacroChange,
  type NutritionMacroEdit,
  type NutritionMacroKey,
} from "@/lib/nutritionMacroCommit";

type SpeechRecognitionLike = {
  lang: string;
  interimResults: boolean;
  continuous: boolean;
  onresult: ((event: { results: ArrayLike<{ 0: { transcript: string } }> }) => void) | null;
  onerror: (() => void) | null;
  onend: (() => void) | null;
  start: () => void;
  stop: () => void;
};

function getSpeechRecognition(): (new () => SpeechRecognitionLike) | null {
  if (typeof window === "undefined") return null;
  const w = window as Window & {
    SpeechRecognition?: new () => SpeechRecognitionLike;
    webkitSpeechRecognition?: new () => SpeechRecognitionLike;
  };
  return w.SpeechRecognition || w.webkitSpeechRecognition || null;
}

const DAY_LABELS: Record<string, string> = {
  mon: "Mon",
  tue: "Tue",
  wed: "Wed",
  thu: "Thu",
  fri: "Fri",
  sat: "Sat",
  sun: "Sun",
};

const SLOT_LABELS: Record<string, string> = {
  breakfast: "Breakfast",
  lunch: "Lunch",
  dinner: "Dinner",
  snack: "Snack",
  pre_workout: "Pre-workout",
  post_workout: "Post-workout",
};

type NutritionSkeleton = CoachNutritionSkeleton;
type NutritionMealPlan = CoachNutritionMealPlan;

type PreviewState = PlanReviewNutritionAiEditPreview;

function macroValue(plan: Record<string, unknown> | null | undefined, key: string): string {
  const raw = plan?.[key];
  if (typeof raw === "number" && Number.isFinite(raw)) return String(Math.round(raw));
  if (typeof raw === "string" && raw.trim()) return raw.trim();
  return "—";
}

const MACRO_FIELDS = [
  { key: "calories", label: "Calories", suffix: "kcal" },
  { key: "protein_g", label: "Protein", suffix: "g" },
  { key: "carbs_g", label: "Carbs", suffix: "g" },
  { key: "fat_g", label: "Fat", suffix: "g" },
] as const;

type MacroFieldKey = NutritionMacroKey;

function macroDraftValue(plan: Record<string, unknown> | null | undefined, key: MacroFieldKey): string {
  const display = macroValue(plan, key);
  return display === "—" ? "" : display.replace(/[^\d]/g, "");
}

export type NutritionAgentStateChange = {
  nutritionMarkdown: string;
  nutritionPlan: Record<string, unknown> | null;
  nutritionSkeleton: NutritionSkeleton;
  mealPlan: NutritionMealPlan;
  mealPlanDirty: boolean;
  mealPlanFingerprint?: string | null;
};

type NutritionAgentPanelProps = {
  clientName: string;
  nutritionMarkdown: string;
  nutritionPlan: Record<string, unknown> | null;
  nutritionSkeleton: NutritionSkeleton;
  mealPlan: NutritionMealPlan;
  mealPlanDirty: boolean;
  mealPlanFingerprint?: string | null;
  onStateChange: (next: NutritionAgentStateChange) => void;
  /** When set, Apply updates Hub live targets immediately. */
  mode?: "planReview" | "clientDiet";
  jobId?: string;
  clientId?: string;
  footerHint?: string;
  /** True while macros markdown is still being refined — don't sync-generate recipes yet. */
  enrichmentRunning?: boolean;
  /** Prefer background prefetch; parent polls until recipes land. */
  onPollRefresh?: () => Promise<void> | void;
  /** Persist a manual macro edit and return the canonical server state. */
  onMacroPersist: (edit: NutritionMacroEdit) => Promise<NutritionAgentStateChange>;
};

export function NutritionAgentPanel({
  jobId,
  clientId,
  clientName,
  nutritionMarkdown,
  nutritionPlan,
  nutritionSkeleton,
  mealPlan,
  mealPlanDirty,
  mealPlanFingerprint,
  onStateChange,
  mode: modeProp,
  footerHint,
  enrichmentRunning = false,
  onPollRefresh,
  onMacroPersist,
}: NutritionAgentPanelProps) {
  const mode =
    modeProp ?? (clientId && !jobId ? "clientDiet" : "planReview");
  const [instruction, setInstruction] = useState("");
  const [chat, setChat] = useState<Array<{ role: "coach" | "agent"; content: string }>>([]);
  const [preview, setPreview] = useState<PreviewState | null>(null);
  const [loading, setLoading] = useState(false);
  const [generating, setGenerating] = useState(false);
  const [savingMacro, setSavingMacro] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [selectedDay, setSelectedDay] = useState("mon");
  const [showRaw, setShowRaw] = useState(false);
  const [listening, setListening] = useState(false);
  const recognitionRef = useRef<SpeechRecognitionLike | null>(null);
  const savingMacroRef = useRef(false);
  const autoGenerateKeyRef = useRef<string | null>(null);
  const baseTextRef = useRef("");
  const speechSupported = useMemo(() => getSpeechRecognition() !== null, []);

  const displayPlan = preview?.nutrition_plan ?? nutritionPlan;
  const isPreviewDisplay = Boolean(preview);
  const [macroDraft, setMacroDraft] = useState<Record<MacroFieldKey, string>>(() => ({
    calories: macroDraftValue(nutritionPlan, "calories"),
    protein_g: macroDraftValue(nutritionPlan, "protein_g"),
    carbs_g: macroDraftValue(nutritionPlan, "carbs_g"),
    fat_g: macroDraftValue(nutritionPlan, "fat_g"),
  }));

  const macroSyncKey = MACRO_FIELDS.map((f) => macroValue(displayPlan, f.key)).join("|");
  useEffect(() => {
    setMacroDraft({
      calories: macroDraftValue(displayPlan, "calories"),
      protein_g: macroDraftValue(displayPlan, "protein_g"),
      carbs_g: macroDraftValue(displayPlan, "carbs_g"),
      fat_g: macroDraftValue(displayPlan, "fat_g"),
    });
    // Sync only when displayed macro values change (not on every plan object identity).
    // eslint-disable-next-line react-hooks/exhaustive-deps -- intentional macroSyncKey-only sync
  }, [macroSyncKey]);

  const commitMacro = async (key: MacroFieldKey, raw: string) => {
    if (preview || savingMacroRef.current) return;
    const current = nutritionPlan?.[key];
    const currentNum =
      typeof current === "number" && Number.isFinite(current) ? Math.round(current) : null;
    const draftDigits = raw.replace(/\D/g, "");
    const draftNum = draftDigits ? Number.parseInt(draftDigits, 10) : null;
    if (currentNum === draftNum) {
      setMacroDraft((prev) => ({ ...prev, [key]: currentNum == null ? "" : String(currentNum) }));
      return;
    }

    savingMacroRef.current = true;
    setSavingMacro(true);
    setError(null);
    try {
      const savedValue = await commitNutritionMacroChange({
        key,
        raw,
        currentPlan: nutritionPlan,
        persist: onMacroPersist,
        apply: onStateChange,
      });
      setMacroDraft((prev) => ({ ...prev, [key]: String(savedValue) }));
      autoGenerateKeyRef.current = null;
    } catch (e) {
      setMacroDraft((prev) => ({
        ...prev,
        [key]: currentNum == null ? "" : String(currentNum),
      }));
      setError(e instanceof Error ? e.message : "Couldn't save that target.");
    } finally {
      savingMacroRef.current = false;
      setSavingMacro(false);
    }
  };

  const days = useMemo(() => {
    if (preview?.nutrition_skeleton?.days?.length) {
      return preview.nutrition_skeleton.days;
    }
    if (mealPlan?.days?.length) {
      return mealPlan.days;
    }
    return nutritionSkeleton?.days ?? [];
  }, [preview, mealPlan, nutritionSkeleton]);

  const activeDay = days.find((d) => d.day === selectedDay) ?? days[0] ?? null;
  const recipeReady = Boolean(mealPlan?.days?.length) && !mealPlanDirty && !preview;

  const needsAutoGenerate = useMemo(() => {
    if (loading || savingMacro) return false;
    if (preview) return false;
    if (mealPlanDirty) return true;
    const skeletonDayCount = nutritionSkeleton?.days?.length ?? 0;
    const planDayCount = mealPlan?.days?.length ?? 0;
    if (skeletonDayCount > 0 && planDayCount === 0) return true;
    return (mealPlan?.days ?? []).some((day) =>
      (day.meals ?? []).some((meal) => {
        const recipeName =
          "recipe" in meal && meal.recipe && typeof meal.recipe === "object"
            ? (meal.recipe as { name?: string }).name
            : null;
        return !recipeName?.trim();
      }),
    );
  }, [loading, mealPlan, mealPlanDirty, nutritionSkeleton, preview, savingMacro]);

  const generateRecipes = async () => {
    if (generating) return;
    setGenerating(true);
    setError(null);
    try {
      if (mode === "clientDiet" && clientId) {
        const result = await generateClientMealPlan(clientId);
        if (result.status === "queued") {
          setError("Meal plan is generating in the background — refresh in a moment.");
          return;
        }
        const plan = result.plan;
        onStateChange({
          nutritionMarkdown: plan?.nutrition_markdown ?? nutritionMarkdown,
          nutritionPlan: plan?.nutrition_plan ?? nutritionPlan,
          nutritionSkeleton: result.nutrition_skeleton ?? plan?.nutrition_skeleton ?? nutritionSkeleton,
          mealPlan: result.meal_plan ?? plan?.meal_plan ?? null,
          mealPlanDirty: plan?.meal_plan_dirty ?? result.status !== "completed",
          mealPlanFingerprint: result.meal_plan_fingerprint ?? plan?.meal_plan_fingerprint,
        });
      } else {
        const result = await generatePlanReviewMealPlan(jobId!);
        const review = result.review;
        onStateChange({
          nutritionMarkdown: review?.nutrition_markdown ?? nutritionMarkdown,
          nutritionPlan: review?.nutrition_plan ?? nutritionPlan,
          nutritionSkeleton: review?.nutrition_skeleton ?? nutritionSkeleton,
          mealPlan: result.meal_plan ?? review?.meal_plan ?? null,
          mealPlanDirty:
            result.meal_plan_dirty ?? review?.meal_plan_dirty ?? result.status !== "completed",
          mealPlanFingerprint: result.meal_plan_fingerprint ?? review?.meal_plan_fingerprint,
        });
      }
    } catch (e) {
      setError(e instanceof Error ? e.message : "Couldn't generate meal plan.");
      autoGenerateKeyRef.current = null;
    } finally {
      setGenerating(false);
    }
  };

  useEffect(() => {
    if (!needsAutoGenerate || generating || enrichmentRunning || savingMacro) return;
    if (mode === "planReview" && !jobId) return;
    if (mode === "clientDiet" && !clientId) return;

    const attemptKey = [
      mode,
      jobId ?? clientId ?? "",
      mealPlanFingerprint ?? "none",
      mealPlanDirty ? "dirty" : "clean",
      mealPlan?.days?.length ?? 0,
      nutritionSkeleton?.days?.length ?? 0,
    ].join(":");

    // Prefer background prefetch + parent polling; only sync-generate as a fallback.
    if (onPollRefresh) {
      if (autoGenerateKeyRef.current === `poll:${attemptKey}`) return;
      autoGenerateKeyRef.current = `poll:${attemptKey}`;
      void onPollRefresh();
      const fallback = window.setTimeout(() => {
        void generateRecipes();
      }, 45_000);
      return () => window.clearTimeout(fallback);
    }

    if (autoGenerateKeyRef.current === attemptKey) return;
    autoGenerateKeyRef.current = attemptKey;
    void generateRecipes();
  }, [
    clientId,
    enrichmentRunning,
    generating,
    jobId,
    mealPlan?.days?.length,
    mealPlanDirty,
    mealPlanFingerprint,
    mode,
    needsAutoGenerate,
    nutritionSkeleton?.days?.length,
    onPollRefresh,
    savingMacro,
  ]);

  useEffect(() => {
    return () => {
      recognitionRef.current?.stop();
    };
  }, []);
  const toggleMic = () => {
    if (listening) {
      recognitionRef.current?.stop();
      return;
    }
    const Ctor = getSpeechRecognition();
    if (!Ctor) return;
    const rec = new Ctor();
    rec.lang = "en-US";
    rec.interimResults = true;
    rec.continuous = false;
    baseTextRef.current = instruction ? `${instruction.trim()} ` : "";
    rec.onresult = (event) => {
      let transcript = "";
      for (let i = 0; i < event.results.length; i += 1) {
        transcript += event.results[i][0].transcript;
      }
      setInstruction(baseTextRef.current + transcript);
    };
    rec.onerror = () => setListening(false);
    rec.onend = () => setListening(false);
    recognitionRef.current = rec;
    setListening(true);
    try {
      rec.start();
    } catch {
      setListening(false);
    }
  };

  const runPreview = async () => {
    if (loading || !instruction.trim()) return;
    if (mode === "planReview" && !jobId) return;
    if (mode === "clientDiet" && !clientId) return;
    if (listening) recognitionRef.current?.stop();
    setLoading(true);
    setError(null);
    try {
      const body = {
        instruction: instruction.trim(),
        chat_history: chat.map((c) => ({
          role: c.role === "coach" ? "user" : "assistant",
          content: c.content,
        })),
        nutrition_plan: nutritionPlan,
        nutrition_skeleton: nutritionSkeleton,
        nutrition_notes: nutritionMarkdown,
      };
      const result =
        mode === "clientDiet" && clientId
          ? await previewNutritionAiEdit(clientId, body)
          : await previewPlanReviewNutritionAiEdit(jobId!, body);
      setPreview(result as PreviewState);
      setChat((prev) => [
        ...prev,
        { role: "coach", content: instruction.trim() },
        { role: "agent", content: result.assistant_message || result.summary },
      ]);
      setInstruction("");
    } catch (e) {
      setError(e instanceof Error ? e.message : "Couldn't preview those changes.");
    } finally {
      setLoading(false);
    }
  };

  const applyPreview = async () => {
    if (!preview || loading) return;
    setLoading(true);
    setError(null);
    try {
      const applyBody = {
        nutrition_plan: preview.nutrition_plan,
        nutrition_skeleton: (preview.nutrition_skeleton ?? {
          meals_per_day: 3,
          days: [],
        }) as NonNullable<NutritionSkeleton>,
        nutrition_notes: preview.nutrition_notes,
      };
      if (mode === "clientDiet" && clientId) {
        const { plan } = await applyClientNutritionAiEdit(clientId, applyBody);
        onStateChange({
          nutritionMarkdown: plan.nutrition_markdown ?? preview.nutrition_notes,
          nutritionPlan: plan.nutrition_plan ?? preview.nutrition_plan,
          nutritionSkeleton: plan.nutrition_skeleton ?? preview.nutrition_skeleton ?? null,
          mealPlan: plan.meal_plan ?? mealPlan,
          mealPlanDirty: plan.meal_plan_dirty ?? true,
          mealPlanFingerprint: plan.meal_plan_fingerprint,
        });
      } else {
        const detail = await applyPlanReviewNutritionAiEdit(jobId!, applyBody);
        onStateChange({
          nutritionMarkdown: detail.nutrition_markdown ?? preview.nutrition_notes,
          nutritionPlan: detail.nutrition_plan ?? preview.nutrition_plan,
          nutritionSkeleton: detail.nutrition_skeleton ?? preview.nutrition_skeleton ?? null,
          mealPlan: detail.meal_plan ?? mealPlan,
          mealPlanDirty: detail.meal_plan_dirty ?? true,
          mealPlanFingerprint: detail.meal_plan_fingerprint,
        });
      }
      setPreview(null);
      autoGenerateKeyRef.current = null;
    } catch (e) {
      setError(e instanceof Error ? e.message : "Couldn't apply those changes.");
    } finally {
      setLoading(false);
    }
  };

  const defaultFooter = generating
    ? "Generating meal plan…"
    : savingMacro
      ? "Saving targets…"
      : needsAutoGenerate
        ? "Updating recipes…"
        : "Meal slots will fill in once macros are set.";

  const showFooter =
    generating || savingMacro || needsAutoGenerate || Boolean(error) || Boolean(footerHint);

  const statusLabel = preview
    ? "Preview pending"
    : savingMacro
      ? "Saving targets"
      : generating || (needsAutoGenerate && !recipeReady)
        ? "Generating recipes"
        : recipeReady
          ? "Recipes ready"
          : mealPlanDirty && mealPlan?.days?.length
            ? "Updating recipes"
            : "Guidance ready";

  const goalTier = String(displayPlan?.goal_tier || "").trim().toLowerCase();
  const goalTierReason = String(displayPlan?.goal_tier_reason || "").trim();
  const maintenance = macroValue(displayPlan, "maintenance_calories");

  return (
    <div className="w-full space-y-6">
      {goalTier === "cut" || goalTier === "maintain" || goalTier === "bulk" ? (
        <div className="flex flex-wrap items-center gap-3 rounded-[14px] border border-border-soft/70 bg-surface-muted/20 px-4 py-3">
          <span className="rounded-full bg-primary/20 px-3 py-1 text-[12px] font-bold uppercase tracking-wide text-primary-bright">
            {goalTier}
          </span>
          {maintenance !== "—" ? (
            <span className="text-[13px] text-text-secondary">
              Maintenance {maintenance} → target {macroValue(displayPlan, "calories")} kcal
            </span>
          ) : null}
          {goalTierReason ? (
            <span className="text-[12px] text-text-muted">{goalTierReason}</span>
          ) : null}
        </div>
      ) : null}

      <div
        className={`grid grid-cols-2 gap-px overflow-hidden rounded-lg border bg-border-soft sm:grid-cols-4 ${
          isPreviewDisplay ? "border-amber-400/50" : "border-border-soft"
        }`}
      >
        {MACRO_FIELDS.map((item) => (
          <label key={item.key} className="bg-surface px-4 py-3">
            <span className="text-[10px] font-semibold uppercase tracking-wide text-text-muted">
              {item.label}
            </span>
            <span className="mt-1 flex items-baseline gap-1.5">
              <input
                type="text"
                inputMode="numeric"
                autoComplete="off"
                disabled={isPreviewDisplay || loading || savingMacro}
                value={
                  isPreviewDisplay
                    ? macroDraftValue(displayPlan, item.key)
                    : macroDraft[item.key]
                }
                onChange={(e) => {
                  const next = e.target.value.replace(/\D/g, "");
                  setMacroDraft((prev) => ({ ...prev, [item.key]: next }));
                }}
                onBlur={(e) => void commitMacro(item.key, e.target.value)}
                placeholder="—"
                className="w-full min-w-0 bg-transparent text-xl font-bold text-text-primary outline-none placeholder:text-text-muted disabled:cursor-not-allowed disabled:opacity-70"
              />
              <span className="shrink-0 text-sm font-medium text-text-muted">{item.suffix}</span>
            </span>
          </label>
        ))}
      </div>
      {isPreviewDisplay ? (
        <p className="text-[12px] text-amber-200/90">
          Preview macros are read-only — apply or discard the AI edit to change them manually.
        </p>
      ) : null}

      <div className="w-full border border-border-soft bg-surface">
        <div className="flex items-start justify-between gap-3 border-b border-border-soft px-4 py-3 sm:px-5">
          <div>
            <p className="text-[11px] font-semibold uppercase tracking-wide text-primary">
              Nutrition plan · {clientName}
            </p>
            <p className="mt-1 text-sm text-text-muted">
              Describe changes in plain English — macros and meal slots update together.
            </p>
          </div>
          <span
            className={`shrink-0 text-[11px] font-semibold ${
              preview
                ? "text-amber-200"
                : recipeReady
                  ? "text-emerald-300"
                  : mealPlanDirty && mealPlan?.days?.length
                    ? "text-amber-200"
                    : "text-text-muted"
            }`}
          >
            {statusLabel}
          </span>
        </div>

        <div className="space-y-5 px-4 py-4 sm:px-5">
          <div className="space-y-3 border-b border-border-soft pb-5">
            <h3 className="text-[14px] font-semibold text-text-primary">Edit with FitFo</h3>

            {chat.length ? (
              <div className="max-h-40 space-y-2 overflow-y-auto border border-border-soft bg-bg/40 px-3 py-2">
                {chat.slice(-8).map((turn, i) => (
                  <p key={`${turn.role}-${i}`} className="text-[13px] leading-snug text-text-secondary">
                    <span className="font-semibold text-text-primary">
                      {turn.role === "coach" ? "You" : "FitFo"}
                    </span>
                    {" · "}
                    {turn.content}
                  </p>
                ))}
              </div>
            ) : null}

            {preview ? (
              <div className="space-y-3">
                <div className="border border-border-soft bg-surface-muted/40 px-3 py-2.5 text-[13px] text-text-secondary">
                  <p className="font-semibold text-text-primary">{preview.summary}</p>
                  <p className="mt-1">
                    Preview macros: {macroValue(preview.nutrition_plan, "calories")} kcal ·{" "}
                    {macroValue(preview.nutrition_plan, "protein_g")}p ·{" "}
                    {macroValue(preview.nutrition_plan, "carbs_g")}c ·{" "}
                    {macroValue(preview.nutrition_plan, "fat_g")}f
                  </p>
                  {preview.warnings?.length ? (
                    <ul className="mt-2 list-disc pl-4 text-amber-200/90">
                      {preview.warnings.map((w) => (
                        <li key={w}>{w}</li>
                      ))}
                    </ul>
                  ) : null}
                </div>
                <div className="flex flex-wrap gap-2">
                  <button
                    type="button"
                    onClick={() => void applyPreview()}
                    disabled={loading}
                    className="inline-flex items-center gap-1.5 rounded-md bg-primary px-3.5 py-2 text-[13px] font-semibold text-black disabled:opacity-60"
                  >
                    {loading ? <Loader2 size={15} className="animate-spin" /> : <Check size={15} />}
                    Apply changes
                  </button>
                  <button
                    type="button"
                    onClick={() => setPreview(null)}
                    className="inline-flex items-center gap-1.5 rounded-md border border-border-soft px-3.5 py-2 text-[13px] font-semibold text-text-secondary"
                  >
                    <RotateCcw size={15} /> Try again
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setPreview(null);
                      setInstruction("");
                    }}
                    className="inline-flex items-center gap-1.5 rounded-md border border-border-soft px-3.5 py-2 text-[13px] font-semibold text-text-secondary"
                  >
                    <X size={15} /> Cancel
                  </button>
                </div>
              </div>
            ) : (
              <div className="space-y-3">
                <div className="relative">
                  <textarea
                    value={instruction}
                    onChange={(e) => setInstruction(e.target.value)}
                    rows={3}
                    placeholder={`Ask FitFo to change this nutrition plan… e.g. "Drop carbs on rest days and add a high-protein breakfast option."`}
                    className="w-full resize-none rounded-md border border-border-soft bg-bg/50 px-4 py-3 pr-12 text-[14px] text-text-primary outline-none placeholder:text-text-muted/70"
                  />
                  {speechSupported ? (
                    <button
                      type="button"
                      onClick={toggleMic}
                      className={`absolute right-3 top-3 rounded-md p-1.5 ${
                        listening ? "bg-primary text-black" : "text-text-muted hover:text-text-primary"
                      }`}
                      aria-label="Dictate instruction"
                    >
                      <Mic size={16} />
                    </button>
                  ) : null}
                </div>
                <button
                  type="button"
                  onClick={() => void runPreview()}
                  disabled={loading || !instruction.trim()}
                  className="inline-flex items-center gap-1.5 rounded-md bg-primary px-3.5 py-2 text-[13px] font-semibold text-black disabled:opacity-50"
                >
                  {loading ? <Loader2 size={15} className="animate-spin" /> : <Sparkles size={15} />}
                  Preview changes
                </button>
              </div>
            )}
          </div>

          {error ? (
            <div className="border border-red-500/30 bg-red-500/10 px-3 py-2 text-[13px] text-red-200">
              {error}
            </div>
          ) : null}

          <div>
            <div className="mb-3 flex items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <p className="text-[11px] font-semibold uppercase tracking-wide text-text-muted">
                  Weekly meal plan
                </p>
                {isPreviewDisplay ? (
                  <span className="rounded-md bg-amber-400/15 px-2 py-0.5 text-[10px] font-semibold uppercase tracking-wide text-amber-200">
                    Preview
                  </span>
                ) : null}
              </div>
              <button
                type="button"
                onClick={() => setShowRaw((v) => !v)}
                className="text-[12px] font-semibold text-text-muted hover:text-text-primary"
              >
                {showRaw ? "Hide notes" : "Edit notes"}
              </button>
            </div>

            {days.length ? (
              <>
                <div className="mb-3 flex gap-1 overflow-x-auto border-b border-border-soft pb-2">
                  {days.map((d) => {
                    const key = d.day;
                    const active = (activeDay?.day ?? selectedDay) === key;
                    return (
                      <button
                        key={key}
                        type="button"
                        onClick={() => setSelectedDay(key)}
                        className={`shrink-0 rounded-md px-3 py-1.5 text-[12px] font-semibold ${
                          active
                            ? "bg-primary text-black"
                            : "text-text-muted hover:bg-surface-muted hover:text-text-primary"
                        }`}
                      >
                        {DAY_LABELS[key] ?? key}
                      </button>
                    );
                  })}
                </div>
                <div
                  className={`divide-y divide-border-soft border ${
                    isPreviewDisplay ? "border-amber-400/40" : "border-border-soft"
                  }`}
                >
                  {(activeDay?.meals ?? []).map((meal, idx) => {
                    const recipeName =
                      "recipe" in meal && meal.recipe && typeof meal.recipe === "object"
                        ? (meal.recipe as { name?: string }).name
                        : null;
                    const focus =
                      "focus" in meal && typeof meal.focus === "string" ? meal.focus.trim() : "";
                    const nutrition =
                      "nutrition" in meal && meal.nutrition && typeof meal.nutrition === "object"
                        ? (meal.nutrition as { calories?: number })
                        : null;
                    const mealTitle = recipeName
                      || focus
                      || (isPreviewDisplay
                        ? "Recipes generate after you apply"
                        : "Slot ready — generate recipes");
                    return (
                      <div
                        key={`${meal.slot}-${idx}`}
                        className="flex items-start justify-between gap-4 px-4 py-3"
                      >
                        <div className="min-w-0 flex-1">
                          <p className="text-[11px] font-semibold uppercase tracking-wide text-text-muted">
                            {SLOT_LABELS[meal.slot] ?? meal.slot}
                          </p>
                          <p className="mt-0.5 text-[15px] font-medium text-text-primary">
                            {mealTitle}
                          </p>
                        </div>
                        {nutrition?.calories != null ? (
                          <p className="shrink-0 text-[13px] font-semibold text-text-secondary">
                            {Math.round(Number(nutrition.calories))} cal
                          </p>
                        ) : null}
                      </div>
                    );
                  })}
                </div>
              </>
            ) : (
              <p className="border border-dashed border-border-soft px-4 py-8 text-center text-[13px] text-text-muted">
                No meal slots yet. Use the agent to set meals/day.
              </p>
            )}
          </div>

          {showRaw ? (
            <textarea
              value={nutritionMarkdown}
              onChange={(e) =>
                onStateChange({
                  nutritionMarkdown: e.target.value,
                  nutritionPlan,
                  nutritionSkeleton,
                  mealPlan,
                  mealPlanDirty,
                })
              }
              rows={10}
              className="min-h-[200px] w-full resize-y rounded-md border border-border-soft bg-bg/40 px-4 py-3 font-mono text-[12.5px] leading-relaxed text-text-primary outline-none"
            />
          ) : null}

          {showFooter ? (
            <div className="flex flex-wrap items-center gap-2 border-t border-border-soft pt-4 text-[12px] text-text-muted">
              {generating || savingMacro ? (
                <Loader2 size={14} className="animate-spin text-primary" />
              ) : null}
              <span>{footerHint ?? defaultFooter}</span>
              {error ? (
                <button
                  type="button"
                  onClick={() => {
                    autoGenerateKeyRef.current = null;
                    void generateRecipes();
                  }}
                  disabled={generating}
                  className="font-semibold text-primary-bright hover:text-primary disabled:opacity-50"
                >
                  Retry generation
                </button>
              ) : null}
            </div>
          ) : null}
        </div>
      </div>
    </div>
  );
}
