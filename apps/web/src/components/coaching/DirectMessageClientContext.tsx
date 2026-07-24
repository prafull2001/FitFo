"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { Loader2 } from "lucide-react";

import {
  CoachingApiError,
  fetchClientDeepDive,
  type ClientDeepDive,
  type CoachRoomChatMessage,
  type CohortClient,
} from "@/lib/coachingApi";
import {
  analyzeClientMessages,
  buildDirectMessageProfileSummary,
  buildDmNutritionTargets,
  calculateTargetMacros,
  CALORIE_MODE_HEADINGS,
  CALORIE_MODE_LABELS,
  CALORIE_MODE_ORDER,
  calorieModeDifferenceLabel,
  deriveClientPlanStatus,
  deriveDefaultCalorieMode,
  isCalorieTargetMode,
  numericDaysPerWeek,
  type CalorieTargetMode,
  type NutritionTargets,
} from "@/lib/directMessageClientContext";
import { DASHBOARD } from "./dashboard/dashboardTheme";
import { relativeAgo } from "./dashboard/clientCells";

const CALORIE_MODE_STORAGE_PREFIX = "fitfo.dm.calorieMode.";

function readStoredCalorieMode(clientId: string): CalorieTargetMode | null {
  if (typeof window === "undefined") return null;
  try {
    const raw = window.localStorage.getItem(`${CALORIE_MODE_STORAGE_PREFIX}${clientId}`);
    return isCalorieTargetMode(raw) ? raw : null;
  } catch {
    return null;
  }
}

function writeStoredCalorieMode(clientId: string, mode: CalorieTargetMode) {
  try {
    window.localStorage.setItem(`${CALORIE_MODE_STORAGE_PREFIX}${clientId}`, mode);
  } catch {
    /* ignore */
  }
}

function Row({ label, value, valueColor }: { label: string; value: string; valueColor?: string }) {
  return (
    <div className="flex items-baseline justify-between gap-3">
      <span className="text-[12.5px]" style={{ color: DASHBOARD.textMuted }}>
        {label}
      </span>
      <span
        className="text-right text-[12.5px] font-semibold"
        style={{ color: valueColor ?? DASHBOARD.text }}
      >
        {value}
      </span>
    </div>
  );
}

function SectionLabel({ children }: { children: React.ReactNode }) {
  return (
    <p
      className="mb-2 text-[11px] font-bold uppercase tracking-[0.06em]"
      style={{ color: DASHBOARD.textFaint }}
    >
      {children}
    </p>
  );
}

function ConstraintChip({ label, danger }: { label: string; danger?: boolean }) {
  return (
    <span
      className="rounded-md px-2.5 py-1 text-[11.5px]"
      style={{
        color: danger ? DASHBOARD.red : DASHBOARD.textSecondary,
        background: danger ? "rgba(239,68,68,0.1)" : DASHBOARD.elevated,
      }}
    >
      {label}
    </span>
  );
}

function StatTile({ label, value }: { label: string; value: string | null | undefined }) {
  const has = Boolean(value);
  const display = value || "—";
  return (
    <div
      className="rounded-xl border px-1.5 py-2 text-center"
      title={has ? display : undefined}
      style={{
        borderColor: has ? "rgba(255,90,20,0.25)" : DASHBOARD.border,
        background: has ? "rgba(255,90,20,0.06)" : DASHBOARD.cardAlt,
      }}
    >
      <p
        className="text-[9.5px] font-bold uppercase tracking-wide"
        style={{ color: DASHBOARD.textMuted }}
      >
        {label}
      </p>
      <p
        className="mt-0.5 truncate text-[14px] font-bold"
        style={{ color: has ? DASHBOARD.text : DASHBOARD.textMuted }}
      >
        {display}
      </p>
    </div>
  );
}

const MACRO_STYLES = {
  protein: { label: "Protein", bar: DASHBOARD.accent },
  carbs: { label: "Carbs", bar: DASHBOARD.blue },
  fat: { label: "Fat", bar: DASHBOARD.yellow },
} as const;

function MacroRow({
  kind,
  grams,
  kcal,
  total,
}: {
  kind: keyof typeof MACRO_STYLES;
  grams: number;
  kcal: number;
  total: number;
}) {
  const style = MACRO_STYLES[kind];
  const pct = total > 0 ? Math.min(100, Math.round((kcal / total) * 100)) : 0;
  return (
    <div>
      <div className="flex items-baseline justify-between">
        <span className="text-[12px] font-semibold" style={{ color: DASHBOARD.textSecondary }}>
          {style.label}
        </span>
        <span
          className="text-[13px] font-bold tabular-nums"
          style={{ color: DASHBOARD.text }}
        >
          {grams}
          <span className="ml-0.5 text-[11px] font-medium" style={{ color: DASHBOARD.textMuted }}>
            g
          </span>
        </span>
      </div>
      <div
        className="mt-1 h-1.5 overflow-hidden rounded-full"
        style={{ background: DASHBOARD.elevated }}
      >
        <div
          className="h-full rounded-full transition-[width] duration-300 ease-out"
          style={{ width: `${pct}%`, background: style.bar }}
        />
      </div>
    </div>
  );
}

function CalorieModeControl({
  mode,
  onChange,
}: {
  mode: CalorieTargetMode;
  onChange: (mode: CalorieTargetMode) => void;
}) {
  return (
    <div
      role="radiogroup"
      aria-label="Calorie target mode"
      className="flex gap-1 overflow-x-auto pb-0.5 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden"
    >
      {CALORIE_MODE_ORDER.map((option) => {
        const active = option === mode;
        return (
          <button
            key={option}
            type="button"
            role="radio"
            aria-checked={active}
            onClick={() => onChange(option)}
            className="flex min-h-[34px] min-w-[48px] flex-1 items-center justify-center rounded-lg border px-1 py-1 text-center text-[9px] font-bold uppercase leading-[1.15] tracking-tight transition-colors"
            style={{
              borderColor: active ? DASHBOARD.accent : DASHBOARD.border,
              background: active ? "rgba(255,90,20,0.15)" : DASHBOARD.cardAlt,
              color: active ? DASHBOARD.accent : DASHBOARD.textMuted,
            }}
          >
            <span className="block">
              {CALORIE_MODE_LABELS[option].split(" ").map((word) => (
                <span key={word} className="block">
                  {word}
                </span>
              ))}
            </span>
          </button>
        );
      })}
    </div>
  );
}

function NutritionCard({
  targets,
  mode,
  onModeChange,
}: {
  targets: NutritionTargets | null;
  mode: CalorieTargetMode;
  onModeChange: (mode: CalorieTargetMode) => void;
}) {
  if (!targets) {
    return (
      <div
        className="rounded-xl border border-dashed px-3.5 py-3 text-center"
        style={{ borderColor: DASHBOARD.border, background: DASHBOARD.cardAlt }}
      >
        <p className="text-[12px] font-semibold" style={{ color: DASHBOARD.textSecondary }}>
          Calorie targets
        </p>
        <p className="mt-1 text-[12px] leading-snug" style={{ color: DASHBOARD.textMuted }}>
          Add age &amp; height from intake to calculate targets.
        </p>
      </div>
    );
  }

  const days = targets.daysPerWeek;
  const basis = [
    "Mifflin-St Jeor",
    days ? `${days} day${days === 1 ? "" : "s"}/wk` : null,
    targets.sexKnown ? null : "sex est.",
  ]
    .filter(Boolean)
    .join(" · ");

  const macros = calculateTargetMacros({
    maintenanceCalories: targets.maintenance,
    weightLb: targets.weightLbs,
    mode,
  });
  const proteinKcal = macros.proteinGrams * 4;
  const carbsKcal = macros.carbGrams * 4;
  const fatKcal = macros.fatGrams * 9;

  return (
    <div
      className="overflow-hidden rounded-xl border"
      style={{
        borderColor: "rgba(255,90,20,0.25)",
        background: "rgba(255,90,20,0.06)",
      }}
    >
      <div className="px-3 pt-3 pb-3">
        <CalorieModeControl mode={mode} onChange={onModeChange} />
        <div className="mt-3 text-center">
          <p
            className="text-[10px] font-bold uppercase tracking-wide"
            style={{ color: DASHBOARD.accent }}
          >
            {CALORIE_MODE_HEADINGS[mode]}
          </p>
          <p
            className="mt-0.5 text-[24px] font-extrabold leading-none tabular-nums"
            style={{ color: DASHBOARD.text }}
          >
            {macros.targetCalories.toLocaleString()}
            <span
              className="ml-1 text-[12px] font-semibold"
              style={{ color: DASHBOARD.textMuted }}
            >
              kcal / day
            </span>
          </p>
          <p
            className="mt-1 text-[11px] font-semibold"
            style={{ color: DASHBOARD.textSecondary }}
          >
            {calorieModeDifferenceLabel(mode)}
          </p>
          <p className="mt-0.5 text-[11px]" style={{ color: DASHBOARD.textMuted }}>
            {basis}
          </p>
        </div>
      </div>
      <div
        className="space-y-2.5 border-t px-3.5 py-3"
        style={{ borderColor: "rgba(255,90,20,0.15)", background: "rgba(0,0,0,0.25)" }}
      >
        <MacroRow
          kind="protein"
          grams={macros.proteinGrams}
          kcal={proteinKcal}
          total={macros.targetCalories}
        />
        <MacroRow
          kind="carbs"
          grams={macros.carbGrams}
          kcal={carbsKcal}
          total={macros.targetCalories}
        />
        <MacroRow
          kind="fat"
          grams={macros.fatGrams}
          kcal={fatKcal}
          total={macros.targetCalories}
        />
      </div>
    </div>
  );
}

export function DirectMessageClientContext({
  clientId,
  cohortClient,
  messages = [],
  meId = "",
  onOpenProgram,
  onOpenProfile,
  onOpenCheckIns,
}: {
  clientId: string;
  cohortClient?: CohortClient | null;
  messages?: CoachRoomChatMessage[];
  meId?: string;
  onOpenProgram?: () => void;
  onOpenProfile?: () => void;
  onOpenCheckIns?: () => void;
}) {
  const [deep, setDeep] = useState<ClientDeepDive | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [requestResolved, setRequestResolved] = useState(false);
  const [calorieMode, setCalorieMode] = useState<CalorieTargetMode | null>(() =>
    readStoredCalorieMode(clientId),
  );

  useEffect(() => {
    setCalorieMode(readStoredCalorieMode(clientId));
    setRequestResolved(false);
  }, [clientId]);

  useEffect(() => {
    if (!deep) return;
    setCalorieMode((prev) => prev ?? deriveDefaultCalorieMode(deep));
  }, [deep]);

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    void fetchClientDeepDive(clientId)
      .then((data) => {
        if (!cancelled) {
          setDeep(data);
          setError(null);
        }
      })
      .catch((e) => {
        if (!cancelled) {
          setError(e instanceof CoachingApiError ? e.message : "Couldn't load profile.");
        }
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [clientId]);

  const profile = useMemo(
    () => buildDirectMessageProfileSummary(deep, cohortClient ?? null),
    [cohortClient, deep],
  );
  const planStatus = useMemo(() => deriveClientPlanStatus(deep), [deep]);
  const targets = useMemo(
    () => buildDmNutritionTargets(deep, cohortClient ?? null, profile.summary.daysPerWeek),
    [cohortClient, deep, profile.summary.daysPerWeek],
  );
  const analysis = useMemo(
    () => analyzeClientMessages(messages, meId),
    [messages, meId],
  );

  const openRequestText = useMemo(() => {
    if (requestResolved) return null;
    const topic = analysis.topics[0];
    if (topic) {
      return topic.hint || `Client is asking about ${topic.label.toLowerCase()}.`;
    }
    if (planStatus.tone === "warn") {
      return planStatus.detail;
    }
    const highlight = analysis.highlights[0];
    if (highlight?.body) {
      const clipped =
        highlight.body.length > 140 ? `${highlight.body.slice(0, 137)}…` : highlight.body;
      return clipped;
    }
    return null;
  }, [analysis, planStatus, requestResolved]);

  const workoutsLabel = useMemo(() => {
    const n = cohortClient?.workouts_this_week;
    if (n == null) return "—";
    const days = numericDaysPerWeek(deep, profile.summary.daysPerWeek);
    return days != null ? `${n} of ${days}` : String(n);
  }, [cohortClient?.workouts_this_week, deep, profile.summary.daysPerWeek]);

  const adherenceLabel = useMemo(() => {
    const pct = cohortClient?.adherence?.workout_adherence_pct;
    if (pct == null) return "—";
    return `${Math.round(pct)}%`;
  }, [cohortClient?.adherence?.workout_adherence_pct]);

  const constraints = useMemo(() => {
    const chips: { label: string; danger?: boolean }[] = [];
    if (profile.summary.trainingExperience) {
      chips.push({ label: profile.summary.trainingExperience });
    }
    if (profile.summary.daysPerWeek) {
      chips.push({ label: profile.summary.daysPerWeek });
    }
    if (profile.summary.trainingDays) {
      chips.push({ label: profile.summary.trainingDays });
    }
    if (profile.summary.gymAccess) {
      chips.push({ label: profile.summary.gymAccess });
    }
    const injuries = profile.summary.injuriesLimitations?.trim();
    if (injuries) chips.push({ label: injuries.slice(0, 48), danger: true });
    return chips;
  }, [profile.summary]);

  const phaseWeek = useMemo(() => {
    const program = deep?.program as { name?: string; weeks?: unknown[] } | null;
    if (!program) return "—";
    const weeks = Array.isArray(program.weeks) ? program.weeks.length : 0;
    if (!weeks) return program.name || "—";
    return `${program.name || "Plan"} · ${weeks} wk`;
  }, [deep?.program]);

  const handleModeChange = useCallback(
    (next: CalorieTargetMode) => {
      setCalorieMode(next);
      writeStoredCalorieMode(clientId, next);
    },
    [clientId],
  );

  const actionBtn =
    "rounded-lg border border-white/[0.08] bg-[#151517] px-2 py-2 text-[12px] font-semibold text-[#a1a1aa] transition hover:border-white/15 hover:text-[#f5f5f4]";

  return (
    <aside
      className="scrollarea flex w-[312px] shrink-0 flex-col overflow-y-auto border-l border-white/[0.08] px-[18px] py-[18px]"
      style={{ background: DASHBOARD.sidebarBg }}
    >
      {loading ? (
        <div className="flex items-center gap-2 py-8 text-[13px]" style={{ color: DASHBOARD.textMuted }}>
          <Loader2 className="animate-spin" size={16} />
          Loading profile…
        </div>
      ) : error ? (
        <p className="rounded-lg border border-red-500/30 bg-red-500/10 px-3 py-2 text-[13px] text-red-200">
          {error}
        </p>
      ) : (
        <>
          {openRequestText ? (
            <div
              className="mb-4 rounded-[11px] border p-3.5"
              style={{
                borderColor: "rgba(255,90,20,0.25)",
                background: "rgba(255,90,20,0.05)",
              }}
            >
              <p
                className="mb-1.5 text-[11px] font-bold uppercase tracking-[0.04em]"
                style={{ color: DASHBOARD.accentSoft }}
              >
                Open request
              </p>
              <p className="mb-3 text-[13px] leading-relaxed" style={{ color: "#e4e4e7" }}>
                {openRequestText}
              </p>
              <div className="flex gap-2">
                {onOpenProgram ? (
                  <button
                    type="button"
                    onClick={onOpenProgram}
                    className="flex-1 rounded-lg py-2 text-[12.5px] font-bold text-black"
                    style={{ background: DASHBOARD.accent }}
                  >
                    Update program
                  </button>
                ) : null}
                <button
                  type="button"
                  onClick={() => setRequestResolved(true)}
                  className="flex-1 rounded-lg border border-white/10 bg-[#1f1f22] py-2 text-[12.5px] font-semibold"
                  style={{ color: DASHBOARD.text }}
                >
                  Mark resolved
                </button>
              </div>
            </div>
          ) : null}

          <SectionLabel>Stats</SectionLabel>
          <div className="mb-[18px] grid grid-cols-4 gap-1.5">
            <StatTile label="Age" value={profile.age} />
            <StatTile label="Height" value={profile.height} />
            <StatTile label="Weight" value={profile.weight} />
            <StatTile label="Gender" value={profile.gender} />
          </div>

          <SectionLabel>Current objective</SectionLabel>
          <div className="mb-[18px] flex flex-col gap-2">
            <Row label="Goal" value={profile.summary.goal || "—"} />
            <Row label="Phase · week" value={phaseWeek} />
            <div className="flex items-baseline justify-between gap-3">
              <span className="text-[12.5px]" style={{ color: DASHBOARD.textMuted }}>
                Program sent
              </span>
              <span
                className="rounded-md px-2 py-0.5 text-[11px] font-bold uppercase tracking-wide"
                title={planStatus.detail}
                style={{
                  color: planStatus.tone === "ok" ? DASHBOARD.green : DASHBOARD.yellow,
                  background:
                    planStatus.tone === "ok" ? DASHBOARD.greenBg : DASHBOARD.yellowBg,
                }}
              >
                {planStatus.tone === "ok" ? "Sent" : "Not sent"}
              </span>
            </div>
            <div className="pt-1">
              <NutritionCard
                targets={targets}
                mode={calorieMode ?? "maintain"}
                onModeChange={handleModeChange}
              />
            </div>
          </div>

          <SectionLabel>Current status</SectionLabel>
          <div className="mb-[18px] flex flex-col gap-2">
            <Row
              label="Workouts this week"
              value={workoutsLabel}
              valueColor={
                cohortClient?.workouts_this_week === 0 ? DASHBOARD.yellow : DASHBOARD.text
              }
            />
            <Row
              label="Last workout"
              value={relativeAgo(cohortClient?.last_activity_at) || "—"}
            />
            <Row label="Adherence" value={adherenceLabel} />
          </div>

          {constraints.length > 0 ? (
            <>
              <SectionLabel>Constraints</SectionLabel>
              <div className="mb-[18px] flex flex-wrap gap-1.5">
                {constraints.map((c) => (
                  <ConstraintChip key={c.label} label={c.label} danger={c.danger} />
                ))}
              </div>
            </>
          ) : null}

          <SectionLabel>Coach notes</SectionLabel>
          <p className="mb-[18px] text-[12.5px] leading-relaxed" style={{ color: DASHBOARD.textMuted }}>
            No notes yet.
          </p>

          <div className="grid grid-cols-2 gap-1.5">
            {onOpenCheckIns ? (
              <button type="button" onClick={onOpenCheckIns} className={actionBtn}>
                View check-ins
              </button>
            ) : null}
            {onOpenProgram ? (
              <button type="button" onClick={onOpenProgram} className={actionBtn}>
                Open program
              </button>
            ) : null}
            {onOpenProfile ? (
              <button type="button" onClick={onOpenProfile} className={actionBtn}>
                View profile
              </button>
            ) : null}
            <button type="button" disabled className={`${actionBtn} opacity-50`} title="Coming soon">
              Add note
            </button>
          </div>
        </>
      )}
    </aside>
  );
}
