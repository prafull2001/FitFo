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
}: NutritionAgentPanelProps) {
  const mode =
    modeProp ?? (clientId && !jobId ? "clientDiet" : "planReview");
  const [instruction, setInstruction] = useState("");
  const [chat, setChat] = useState<Array<{ role: "coach" | "agent"; content: string }>>([]);
  const [preview, setPreview] = useState<PreviewState | null>(null);
  const [loading, setLoading] = useState(false);
  const [generating, setGenerating] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [selectedDay, setSelectedDay] = useState("mon");
  const [showRaw, setShowRaw] = useState(false);
  const [listening, setListening] = useState(false);
  const recognitionRef = useRef<SpeechRecognitionLike | null>(null);
  const baseTextRef = useRef("");
  const speechSupported = useMemo(() => getSpeechRecognition() !== null, []);

  const days = mealPlan?.days?.length ? mealPlan.days : nutritionSkeleton?.days ?? [];
  const activeDay = days.find((d) => d.day === selectedDay) ?? days[0] ?? null;
  const recipeReady = Boolean(mealPlan?.days?.length) && !mealPlanDirty;

  const needsAutoGenerate = useMemo(() => {
    if (loading) return false;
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
  }, [loading, mealPlan, mealPlanDirty, nutritionSkeleton]);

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
          mealPlanDirty: false,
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
          mealPlanDirty: false,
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

  const autoGenerateKeyRef = useRef<string | null>(null);

  useEffect(() => {
    if (!needsAutoGenerate || generating) return;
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
    if (autoGenerateKeyRef.current === attemptKey) return;
    autoGenerateKeyRef.current = attemptKey;
    void generateRecipes();
  }, [
    clientId,
    generating,
    jobId,
    mealPlan?.days?.length,
    mealPlanDirty,
    mealPlanFingerprint,
    mode,
    needsAutoGenerate,
    nutritionSkeleton?.days?.length,
  ]);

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

  const subtitle =
    mode === "clientDiet"
      ? "Talk to FitFo to update live macros and meal slots. Recipes refresh automatically."
      : "Talk to FitFo to change macros and meal slots. Recipes refresh automatically before you send.";

  const defaultFooter = generating
    ? "Generating meal plan…"
    : recipeReady
      ? mode === "clientDiet"
        ? "Recipes match current macros and are live on the client Hub."
        : "Recipes match current macros — ready to send with Week 1."
      : needsAutoGenerate
        ? "Updating recipes to match current macros…"
        : mode === "clientDiet"
          ? "Meal slots will fill in once macros are set."
          : "Meal slots will fill in once macros are set.";

  return (
    <div className="space-y-4">
      <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
        {[
          { label: "Calories", value: macroValue(nutritionPlan, "calories"), suffix: "kcal" },
          { label: "Protein", value: macroValue(nutritionPlan, "protein_g"), suffix: "g" },
          { label: "Carbs", value: macroValue(nutritionPlan, "carbs_g"), suffix: "g" },
          { label: "Fat", value: macroValue(nutritionPlan, "fat_g"), suffix: "g" },
        ].map((item) => (
          <div
            key={item.label}
            className="rounded-[14px] border border-border-soft bg-surface px-4 py-3"
          >
            <p className="text-[10px] font-bold uppercase tracking-wide text-text-muted">
              {item.label}
            </p>
            <p className="mt-1 text-xl font-bold text-text-primary">
              {item.value}
              {item.value !== "—" ? (
                <span className="ml-1 text-sm font-medium text-text-muted">{item.suffix}</span>
              ) : null}
            </p>
          </div>
        ))}
      </div>

      <div className="overflow-hidden rounded-[20px] border border-border-soft bg-surface">
        <div className="flex items-start justify-between gap-3 border-b border-border-soft/60 px-5 py-3.5">
          <div>
            <p className="text-[11px] font-bold uppercase tracking-wide text-primary">
              Nutrition plan · {clientName}
            </p>
            <p className="mt-1 text-sm text-text-muted">{subtitle}</p>
          </div>
          <span
            className={`shrink-0 rounded-full px-2.5 py-1 text-[11px] font-semibold ${
              recipeReady
                ? "bg-emerald-500/15 text-emerald-300"
                : mealPlanDirty && mealPlan?.days?.length
                  ? "bg-amber-500/15 text-amber-200"
                  : "bg-primary/15 text-primary-bright"
            }`}
          >
            {generating
              ? "Generating recipes"
              : recipeReady
              ? "Recipes ready"
              : mealPlanDirty && mealPlan?.days?.length
                ? "Updating recipes"
                : "Guidance ready"}
          </span>
        </div>

        <div className="space-y-4 px-5 py-4">
          <div className="rounded-[16px] border border-primary/20 bg-primary/5 p-4">
            <div className="mb-3 flex items-center gap-2.5">
              <span className="flex h-9 w-9 items-center justify-center rounded-full bg-primary/15 text-primary-bright">
                <Sparkles size={17} />
              </span>
              <div>
                <h3 className="text-[15px] font-semibold text-text-primary">Edit with FitFo</h3>
                <p className="text-[12px] text-text-muted">
                  Describe the change in plain English — macros and slots update together.
                  {loading ? " This can take up to a minute." : ""}
                </p>
              </div>
            </div>

            {chat.length ? (
              <div className="mb-3 max-h-40 space-y-2 overflow-y-auto rounded-[12px] border border-border-soft/70 bg-black/20 p-3">
                {chat.slice(-8).map((turn, i) => (
                  <div key={`${turn.role}-${i}`} className="text-[13px] leading-snug">
                    <span className="font-semibold text-primary-bright">
                      {turn.role === "coach" ? "You" : "FitFo"}
                    </span>
                    <span className="text-text-secondary"> · {turn.content}</span>
                  </div>
                ))}
              </div>
            ) : null}

            {preview ? (
              <div className="space-y-3">
                <div className="rounded-[12px] border border-border-soft bg-surface-muted px-3 py-2.5 text-[13px] text-text-secondary">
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
                    className="inline-flex items-center gap-1.5 rounded-[12px] bg-primary px-3.5 py-2 text-[13px] font-semibold text-black disabled:opacity-60"
                  >
                    {loading ? <Loader2 size={15} className="animate-spin" /> : <Check size={15} />}
                    Apply changes
                  </button>
                  <button
                    type="button"
                    onClick={() => setPreview(null)}
                    className="inline-flex items-center gap-1.5 rounded-[12px] border border-border-soft px-3.5 py-2 text-[13px] font-semibold text-text-secondary"
                  >
                    <RotateCcw size={15} /> Try again
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setPreview(null);
                      setInstruction("");
                    }}
                    className="inline-flex items-center gap-1.5 rounded-[12px] border border-border-soft px-3.5 py-2 text-[13px] font-semibold text-text-secondary"
                  >
                    <X size={15} /> Cancel
                  </button>
                </div>
                <p className="text-[11px] text-text-muted">
                  {mode === "clientDiet"
                    ? "Preview before anything is saved to the client Hub."
                    : "Preview before anything is saved."}
                </p>
              </div>
            ) : (
              <div className="space-y-3">
                <div className="relative">
                  <textarea
                    value={instruction}
                    onChange={(e) => setInstruction(e.target.value)}
                    rows={3}
                    placeholder={`Ask FitFo to change this nutrition plan… e.g. "Drop carbs on rest days and add a high-protein breakfast option."`}
                    className="w-full resize-none rounded-[14px] border border-border-soft bg-black/25 px-4 py-3 pr-12 text-[14px] text-text-primary outline-none placeholder:text-text-muted/70"
                  />
                  {speechSupported ? (
                    <button
                      type="button"
                      onClick={toggleMic}
                      className={`absolute right-3 top-3 rounded-full p-1.5 ${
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
                  className="inline-flex items-center gap-1.5 rounded-[12px] bg-primary px-3.5 py-2 text-[13px] font-semibold text-black disabled:opacity-50"
                >
                  {loading ? <Loader2 size={15} className="animate-spin" /> : <Sparkles size={15} />}
                  Preview changes
                </button>
              </div>
            )}
          </div>

          {error ? (
            <div className="rounded-[12px] border border-red-500/30 bg-red-500/10 px-3 py-2 text-[13px] text-red-200">
              {error}
            </div>
          ) : null}

          <div>
            <div className="mb-2 flex items-center justify-between gap-2">
              <p className="text-[11px] font-bold uppercase tracking-wide text-text-muted">
                Weekly meal plan
              </p>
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
                <div className="mb-3 flex gap-1.5 overflow-x-auto pb-1">
                  {days.map((d) => {
                    const key = d.day;
                    const active = (activeDay?.day ?? selectedDay) === key;
                    return (
                      <button
                        key={key}
                        type="button"
                        onClick={() => setSelectedDay(key)}
                        className={`shrink-0 rounded-[10px] px-3 py-1.5 text-[12px] font-semibold ${
                          active
                            ? "bg-primary text-black"
                            : "border border-border-soft bg-surface-muted text-text-muted"
                        }`}
                      >
                        {DAY_LABELS[key] ?? key}
                      </button>
                    );
                  })}
                </div>
                <div className="space-y-2">
                  {(activeDay?.meals ?? []).map((meal, idx) => {
                    const recipeName =
                      "recipe" in meal && meal.recipe && typeof meal.recipe === "object"
                        ? (meal.recipe as { name?: string }).name
                        : null;
                    const nutrition =
                      "nutrition" in meal && meal.nutrition && typeof meal.nutrition === "object"
                        ? (meal.nutrition as { calories?: number })
                        : null;
                    return (
                      <div
                        key={`${meal.slot}-${idx}`}
                        className="rounded-[14px] border border-border-soft bg-surface-muted px-4 py-3"
                      >
                        <div className="flex items-start justify-between gap-3">
                          <div>
                            <p className="text-[12px] font-bold uppercase tracking-wide text-text-muted">
                              {SLOT_LABELS[meal.slot] ?? meal.slot}
                            </p>
                            <p className="mt-0.5 text-[15px] font-semibold text-text-primary">
                              {recipeName || "Slot ready — generate recipes"}
                            </p>
                          </div>
                          {nutrition?.calories != null ? (
                            <p className="text-[13px] font-semibold text-text-secondary">
                              {Math.round(Number(nutrition.calories))} cal
                            </p>
                          ) : null}
                        </div>
                      </div>
                    );
                  })}
                </div>
              </>
            ) : (
              <p className="rounded-[14px] border border-dashed border-border-soft px-4 py-6 text-center text-[13px] text-text-muted">
                No meal slots yet. Use the agent to set meals/day, then generate recipes.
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
              className="min-h-[200px] w-full resize-y rounded-[14px] border border-border-soft bg-black/20 px-4 py-3 font-mono text-[12.5px] leading-relaxed text-text-primary outline-none"
            />
          ) : null}

          <div className="flex flex-wrap items-center gap-3 border-t border-border-soft/60 pt-4">
            <p className="inline-flex items-center gap-2 text-[12px] text-text-muted">
              {generating ? <Loader2 size={14} className="animate-spin text-primary" /> : null}
              {footerHint ?? defaultFooter}
            </p>
            {error ? (
              <button
                type="button"
                onClick={() => {
                  autoGenerateKeyRef.current = null;
                  void generateRecipes();
                }}
                disabled={generating}
                className="text-[12px] font-semibold text-primary-bright hover:text-primary disabled:opacity-50"
              >
                Retry generation
              </button>
            ) : null}
          </div>
        </div>
      </div>
    </div>
  );
}
