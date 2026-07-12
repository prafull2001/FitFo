"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { Check, Loader2, Mic, Sparkles } from "lucide-react";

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

  const defaultFooter = generating
    ? "Generating meal plan…"
    : needsAutoGenerate
      ? "Updating recipes…"
      : "Meal slots will fill in once macros are set.";

  const statusLabel = generating
    ? "Generating"
    : recipeReady
      ? "Ready"
      : mealPlanDirty && mealPlan?.days?.length
        ? "Updating"
        : "Draft";

  const showFooter = generating || needsAutoGenerate || Boolean(error) || Boolean(footerHint);

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <p className="text-[11px] font-semibold uppercase tracking-wide text-text-muted">
            {clientName}
          </p>
          <p className="mt-1 text-[15px] font-medium text-text-primary">
            {macroValue(nutritionPlan, "calories")}
            {macroValue(nutritionPlan, "calories") !== "—" ? " kcal" : ""}
            <span className="text-text-muted">
              {" · "}
              {macroValue(nutritionPlan, "protein_g")}p · {macroValue(nutritionPlan, "carbs_g")}c ·{" "}
              {macroValue(nutritionPlan, "fat_g")}f
            </span>
          </p>
        </div>
        <span
          className={`text-[11px] font-medium ${
            recipeReady
              ? "text-emerald-300"
              : generating || (mealPlanDirty && mealPlan?.days?.length)
                ? "text-amber-200"
                : "text-text-muted"
          }`}
        >
          {statusLabel}
        </span>
      </div>

      <div className="space-y-3">
        {chat.length ? (
          <div className="max-h-32 space-y-1.5 overflow-y-auto rounded-[10px] border border-border-soft/60 bg-bg/40 px-3 py-2">
            {chat.slice(-6).map((turn, i) => (
              <p key={`${turn.role}-${i}`} className="text-[12px] leading-snug text-text-secondary">
                <span className="font-medium text-text-primary">
                  {turn.role === "coach" ? "You" : "FitFo"}
                </span>
                {" · "}
                {turn.content}
              </p>
            ))}
          </div>
        ) : null}

        {preview ? (
          <div className="space-y-2.5 rounded-[12px] border border-border-soft bg-surface-muted/40 px-3 py-3">
            <p className="text-[13px] text-text-primary">{preview.summary}</p>
            <p className="text-[12px] text-text-muted">
              {macroValue(preview.nutrition_plan, "calories")} kcal ·{" "}
              {macroValue(preview.nutrition_plan, "protein_g")}p ·{" "}
              {macroValue(preview.nutrition_plan, "carbs_g")}c ·{" "}
              {macroValue(preview.nutrition_plan, "fat_g")}f
            </p>
            {preview.warnings?.length ? (
              <ul className="list-disc pl-4 text-[12px] text-amber-200/90">
                {preview.warnings.map((w) => (
                  <li key={w}>{w}</li>
                ))}
              </ul>
            ) : null}
            <div className="flex flex-wrap gap-2">
              <button
                type="button"
                onClick={() => void applyPreview()}
                disabled={loading}
                className="inline-flex items-center gap-1.5 rounded-[10px] bg-primary px-3 py-1.5 text-[12px] font-semibold text-black disabled:opacity-60"
              >
                {loading ? <Loader2 size={14} className="animate-spin" /> : <Check size={14} />}
                Apply
              </button>
              <button
                type="button"
                onClick={() => setPreview(null)}
                className="rounded-[10px] px-3 py-1.5 text-[12px] font-medium text-text-muted hover:text-text-primary"
              >
                Try again
              </button>
              <button
                type="button"
                onClick={() => {
                  setPreview(null);
                  setInstruction("");
                }}
                className="rounded-[10px] px-3 py-1.5 text-[12px] font-medium text-text-muted hover:text-text-primary"
              >
                Cancel
              </button>
            </div>
          </div>
        ) : (
          <div className="space-y-2">
            <div className="relative">
              <textarea
                value={instruction}
                onChange={(e) => setInstruction(e.target.value)}
                rows={2}
                placeholder='e.g. "Drop carbs on rest days"'
                className="w-full resize-none rounded-[12px] border border-border-soft bg-bg/50 px-3 py-2.5 pr-10 text-[13px] text-text-primary outline-none placeholder:text-text-muted/60"
              />
              {speechSupported ? (
                <button
                  type="button"
                  onClick={toggleMic}
                  className={`absolute right-2.5 top-2.5 rounded-full p-1 ${
                    listening ? "bg-primary text-black" : "text-text-muted hover:text-text-primary"
                  }`}
                  aria-label="Dictate instruction"
                >
                  <Mic size={14} />
                </button>
              ) : null}
            </div>
            <button
              type="button"
              onClick={() => void runPreview()}
              disabled={loading || !instruction.trim()}
              className="inline-flex items-center gap-1.5 rounded-[10px] bg-primary px-3 py-1.5 text-[12px] font-semibold text-black disabled:opacity-50"
            >
              {loading ? <Loader2 size={14} className="animate-spin" /> : <Sparkles size={14} />}
              Preview
            </button>
          </div>
        )}
      </div>

      {error ? (
        <div className="rounded-[10px] border border-red-500/30 bg-red-500/10 px-3 py-2 text-[12px] text-red-200">
          {error}
        </div>
      ) : null}

      <div>
        <div className="mb-2 flex items-center justify-between gap-2">
          <p className="text-[11px] font-semibold uppercase tracking-wide text-text-muted">
            Week
          </p>
          <button
            type="button"
            onClick={() => setShowRaw((v) => !v)}
            className="text-[11px] font-medium text-text-muted hover:text-text-primary"
          >
            {showRaw ? "Hide notes" : "Notes"}
          </button>
        </div>

        {days.length ? (
          <>
            <div className="mb-3 flex gap-1 overflow-x-auto pb-0.5">
              {days.map((d) => {
                const key = d.day;
                const active = (activeDay?.day ?? selectedDay) === key;
                return (
                  <button
                    key={key}
                    type="button"
                    onClick={() => setSelectedDay(key)}
                    className={`shrink-0 rounded-[8px] px-2.5 py-1 text-[11px] font-medium ${
                      active
                        ? "bg-primary text-black"
                        : "text-text-muted hover:text-text-secondary"
                    }`}
                  >
                    {DAY_LABELS[key] ?? key}
                  </button>
                );
              })}
            </div>
            <div className="divide-y divide-border-soft/70 rounded-[12px] border border-border-soft/80">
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
                    className="flex items-start justify-between gap-3 px-3 py-2.5"
                  >
                    <div className="min-w-0">
                      <p className="text-[10px] font-medium uppercase tracking-wide text-text-muted">
                        {SLOT_LABELS[meal.slot] ?? meal.slot}
                      </p>
                      <p className="mt-0.5 truncate text-[13px] text-text-primary">
                        {recipeName || "—"}
                      </p>
                    </div>
                    {nutrition?.calories != null ? (
                      <p className="shrink-0 text-[12px] text-text-muted">
                        {Math.round(Number(nutrition.calories))}
                      </p>
                    ) : null}
                  </div>
                );
              })}
            </div>
          </>
        ) : (
          <p className="py-6 text-center text-[12px] text-text-muted">
            No meals yet — edit macros above to get started.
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
          rows={8}
          className="min-h-[160px] w-full resize-y rounded-[12px] border border-border-soft bg-bg/40 px-3 py-2.5 font-mono text-[12px] leading-relaxed text-text-primary outline-none"
        />
      ) : null}

      {showFooter ? (
        <div className="flex flex-wrap items-center gap-2 text-[11px] text-text-muted">
          {generating ? <Loader2 size={12} className="animate-spin text-primary" /> : null}
          <span>{footerHint ?? defaultFooter}</span>
          {error ? (
            <button
              type="button"
              onClick={() => {
                autoGenerateKeyRef.current = null;
                void generateRecipes();
              }}
              disabled={generating}
              className="font-medium text-primary-bright hover:text-primary disabled:opacity-50"
            >
              Retry
            </button>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}
