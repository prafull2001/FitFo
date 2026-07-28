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
  deriveNutritionStatus,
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

function Row({
  label,
  value,
  hint,
  valueColor,
}: {
  label: string;
  value: string;
  hint?: string | null;
  valueColor?: string;
}) {
  return (
    <div className="flex items-start justify-between gap-3">
      <div className="min-w-0">
        <p className="text-[12px]" style={{ color: DASHBOARD.textMuted }}>
          {label}
        </p>
        {hint ? (
          <p className="mt-0.5 text-[10.5px] leading-snug" style={{ color: DASHBOARD.textFaint }}>
            {hint}
          </p>
        ) : null}
      </div>
      <span
        className="max-w-[58%] text-right text-[12.5px] font-medium leading-snug"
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
      className="mb-2 text-[10.5px] font-semibold uppercase tracking-[0.1em]"
      style={{ color: DASHBOARD.textFaint }}
    >
      {children}
    </p>
  );
}

function ConstraintChip({ label, danger }: { label: string; danger?: boolean }) {
  return (
    <span
      className="rounded-md px-2 py-1 text-[11px] leading-snug"
      style={{
        color: danger ? "#fca5a5" : DASHBOARD.textSecondary,
        background: danger ? "rgba(239,68,68,0.1)" : "rgba(255,255,255,0.04)",
        border: `1px solid ${danger ? "rgba(239,68,68,0.22)" : DASHBOARD.border}`,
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
      className="rounded-lg px-1.5 py-2 text-center"
      title={has ? display : undefined}
      style={{
        border: `1px solid ${DASHBOARD.border}`,
        background: DASHBOARD.cardAlt,
      }}
    >
      <p
        className="text-[9px] font-semibold uppercase tracking-[0.08em]"
        style={{ color: DASHBOARD.textFaint }}
      >
        {label}
      </p>
      <p
        className="mt-0.5 truncate text-[13.5px] font-semibold"
        style={{ color: has ? DASHBOARD.text : DASHBOARD.textMuted }}
      >
        {display}
      </p>
    </div>
  );
}

/** Neutral bars — distinguishable by opacity, not color. */
const MACRO_STYLES = {
  protein: { label: "Protein", bar: "rgba(245,245,244,0.85)" },
  carbs: { label: "Carbs", bar: "rgba(161,161,170,0.85)" },
  fat: { label: "Fat", bar: "rgba(113,113,122,0.95)" },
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
      <div className="flex items-baseline justify-between gap-2">
        <span className="text-[12px]" style={{ color: DASHBOARD.textMuted }}>
          {style.label}
        </span>
        <span className="text-[12.5px] font-semibold tabular-nums" style={{ color: DASHBOARD.text }}>
          {grams}
          <span className="ml-0.5 text-[11px] font-normal" style={{ color: DASHBOARD.textFaint }}>
            g · {pct}%
          </span>
        </span>
      </div>
      <div
        className="mt-1 h-1 overflow-hidden rounded-full"
        style={{ background: "rgba(255,255,255,0.06)" }}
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
            className="flex min-h-[34px] min-w-[48px] flex-1 items-center justify-center rounded-md border px-1 py-1 text-center text-[9px] font-semibold uppercase leading-[1.15] tracking-tight transition-colors"
            style={{
              borderColor: active ? "rgba(255,255,255,0.22)" : DASHBOARD.border,
              background: active ? "rgba(255,255,255,0.08)" : "transparent",
              color: active ? DASHBOARD.text : DASHBOARD.textFaint,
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
        className="rounded-lg border border-dashed px-3 py-3 text-center"
        style={{ borderColor: DASHBOARD.border, background: DASHBOARD.cardAlt }}
      >
        <p className="text-[12px] font-medium" style={{ color: DASHBOARD.textSecondary }}>
          Calorie targets
        </p>
        <p className="mt-1 text-[11.5px] leading-snug" style={{ color: DASHBOARD.textFaint }}>
          Add age &amp; height from intake to calculate targets.
        </p>
      </div>
    );
  }

  const days = targets.daysPerWeek;
  const basis = [
    "Mifflin-St Jeor",
    days ? `${days} day${days === 1 ? "" : "s"}/wk` : null,
    `BMR ${targets.bmr.toLocaleString()}`,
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
      className="overflow-hidden rounded-lg border"
      style={{
        borderColor: DASHBOARD.border,
        background: DASHBOARD.cardAlt,
      }}
    >
      <div className="px-3 pt-3 pb-3">
        <CalorieModeControl mode={mode} onChange={onModeChange} />
        <div className="mt-3">
          <p
            className="text-[10px] font-semibold uppercase tracking-[0.08em]"
            style={{ color: DASHBOARD.textFaint }}
          >
            {CALORIE_MODE_HEADINGS[mode]}
          </p>
          <p
            className="mt-1 text-[22px] font-semibold leading-none tabular-nums"
            style={{ color: DASHBOARD.text }}
          >
            {macros.targetCalories.toLocaleString()}
            <span
              className="ml-1 text-[12px] font-normal"
              style={{ color: DASHBOARD.textMuted }}
            >
              kcal / day
            </span>
          </p>
          <p className="mt-1.5 text-[11.5px]" style={{ color: DASHBOARD.textSecondary }}>
            {calorieModeDifferenceLabel(mode)}
            <span style={{ color: DASHBOARD.textFaint }}>
              {" "}
              · maint. {targets.maintenance.toLocaleString()}
            </span>
          </p>
          <p className="mt-0.5 text-[10.5px] leading-snug" style={{ color: DASHBOARD.textFaint }}>
            {basis}
          </p>
        </div>
      </div>
      <div
        className="space-y-2.5 border-t px-3 py-3"
        style={{ borderColor: DASHBOARD.border, background: "rgba(0,0,0,0.28)" }}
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

function latestWeeklyCheckIn(deep: ClientDeepDive | null): {
  when: string | null;
  weight: string | null;
  note: string | null;
} | null {
  const rows = deep?.weekly_check_ins;
  if (!Array.isArray(rows) || rows.length === 0) return null;
  const row = rows[0] as Record<string, unknown>;
  const submitted =
    (typeof row.submitted_at === "string" && row.submitted_at) ||
    (typeof row.created_at === "string" && row.created_at) ||
    null;
  const weightRaw = row.weight_lbs ?? row.weight;
  const weight =
    weightRaw != null && Number.isFinite(Number(weightRaw))
      ? `${Math.round(Number(weightRaw))} lb`
      : null;
  const noteCandidates = [row.notes, row.what_worked, row.next_week_focus, row.what_did_not];
  let note: string | null = null;
  for (const candidate of noteCandidates) {
    if (typeof candidate === "string" && candidate.trim()) {
      const t = candidate.trim();
      note = t.length > 110 ? `${t.slice(0, 107)}…` : t;
      break;
    }
  }
  return { when: submitted, weight, note };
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
  const nutritionApproach = useMemo(() => deriveNutritionStatus(deep), [deep]);
  const targets = useMemo(
    () => buildDmNutritionTargets(deep, cohortClient ?? null, profile.summary.daysPerWeek),
    [cohortClient, deep, profile.summary.daysPerWeek],
  );
  const analysis = useMemo(
    () => analyzeClientMessages(messages, meId),
    [messages, meId],
  );
  const lastCheckIn = useMemo(() => latestWeeklyCheckIn(deep), [deep]);

  const openRequest = useMemo(() => {
    if (requestResolved) return null;
    const topic = analysis.topics[0];
    const highlight = analysis.highlights.find((h) => h.body) ?? analysis.highlights[0];
    if (topic) {
      return {
        title: topic.label,
        body: topic.hint || `Client is asking about ${topic.label.toLowerCase()}.`,
        quote: highlight?.body || null,
        when: highlight?.created_at || null,
      };
    }
    if (planStatus.tone === "warn") {
      return {
        title: planStatus.headline,
        body: planStatus.detail,
        quote: null,
        when: null,
      };
    }
    if (highlight?.body) {
      const clipped =
        highlight.body.length > 160 ? `${highlight.body.slice(0, 157)}…` : highlight.body;
      return {
        title: "Needs a reply",
        body: clipped,
        quote: null,
        when: highlight.created_at,
      };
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

  const rollingWeight = useMemo(() => {
    const rolling = cohortClient?.weight_today?.rolling_7day_lbs;
    if (rolling == null || !Number.isFinite(rolling)) return null;
    return `${Math.round(rolling)} lb avg`;
  }, [cohortClient?.weight_today?.rolling_7day_lbs]);

  const goalStatement = useMemo(() => {
    const fromCohort = cohortClient?.goal_statement?.trim();
    if (fromCohort) return fromCohort;
    const fromSummary = profile.summary.mainStruggle?.trim();
    if (fromSummary) return fromSummary;
    const fromIntake =
      typeof deep?.intake?.motivation === "string" ? deep.intake.motivation.trim() : "";
    return fromIntake || null;
  }, [cohortClient?.goal_statement, deep?.intake?.motivation, profile.summary.mainStruggle]);

  const constraints = useMemo(() => {
    const chips: { label: string; danger?: boolean }[] = [];
    if (profile.summary.trainingExperience) {
      chips.push({ label: profile.summary.trainingExperience });
    }
    if (profile.summary.daysPerWeek) {
      chips.push({ label: profile.summary.daysPerWeek });
    }
    if (profile.summary.sessionLength) {
      chips.push({ label: profile.summary.sessionLength });
    }
    if (profile.summary.trainingDays) {
      chips.push({ label: profile.summary.trainingDays });
    }
    if (profile.summary.gymAccess) {
      chips.push({ label: profile.summary.gymAccess });
    }
    for (const wp of profile.summary.weakPoints.slice(0, 3)) {
      chips.push({ label: wp });
    }
    const injuries = profile.summary.injuriesLimitations?.trim();
    if (injuries) chips.push({ label: injuries.slice(0, 56), danger: true });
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
    "rounded-md border border-white/[0.08] bg-transparent px-2 py-2 text-[12px] font-medium text-[#a1a1aa] transition hover:border-white/15 hover:bg-white/[0.03] hover:text-[#f5f5f4]";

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
          {openRequest ? (
            <div
              className="mb-5 rounded-lg border px-3.5 py-3"
              style={{
                borderColor: DASHBOARD.borderStrong,
                background: DASHBOARD.cardAlt,
              }}
            >
              <div className="mb-1.5 flex items-center justify-between gap-2">
                <p
                  className="text-[10.5px] font-semibold uppercase tracking-[0.1em]"
                  style={{ color: DASHBOARD.textMuted }}
                >
                  Open request
                </p>
                {openRequest.when ? (
                  <span className="text-[10.5px]" style={{ color: DASHBOARD.textFaint }}>
                    {relativeAgo(openRequest.when) || ""}
                  </span>
                ) : null}
              </div>
              <p className="text-[12.5px] font-medium" style={{ color: DASHBOARD.text }}>
                {openRequest.title}
              </p>
              <p
                className="mt-1 text-[12.5px] leading-relaxed"
                style={{ color: DASHBOARD.textSecondary }}
              >
                {openRequest.body}
              </p>
              {openRequest.quote && openRequest.quote !== openRequest.body ? (
                <p
                  className="mt-2 border-l pl-2.5 text-[11.5px] leading-relaxed"
                  style={{ borderColor: "rgba(255,255,255,0.12)", color: DASHBOARD.textFaint }}
                >
                  “{openRequest.quote.length > 120
                    ? `${openRequest.quote.slice(0, 117)}…`
                    : openRequest.quote}
                  ”
                </p>
              ) : null}
              <div className="mt-3 flex gap-2">
                {onOpenProgram ? (
                  <button
                    type="button"
                    onClick={onOpenProgram}
                    className="flex-1 rounded-md border py-2 text-[12px] font-semibold transition hover:bg-white/[0.04]"
                    style={{
                      borderColor: "rgba(255,255,255,0.16)",
                      color: DASHBOARD.text,
                      background: "rgba(255,255,255,0.06)",
                    }}
                  >
                    Update program
                  </button>
                ) : null}
                <button
                  type="button"
                  onClick={() => setRequestResolved(true)}
                  className="flex-1 rounded-md border py-2 text-[12px] font-medium transition hover:bg-white/[0.03]"
                  style={{
                    borderColor: DASHBOARD.border,
                    color: DASHBOARD.textSecondary,
                    background: "transparent",
                  }}
                >
                  Mark resolved
                </button>
              </div>
            </div>
          ) : null}

          {goalStatement ? (
            <>
              <SectionLabel>Why they&apos;re here</SectionLabel>
              <p
                className="mb-5 text-[12.5px] leading-relaxed"
                style={{ color: DASHBOARD.textSecondary }}
              >
                {goalStatement.length > 220
                  ? `${goalStatement.slice(0, 217)}…`
                  : goalStatement}
              </p>
            </>
          ) : null}

          <SectionLabel>Stats</SectionLabel>
          <div className="mb-5 grid grid-cols-4 gap-1.5">
            <StatTile label="Age" value={profile.age} />
            <StatTile label="Height" value={profile.height} />
            <StatTile label="Weight" value={profile.weight} />
            <StatTile label="Gender" value={profile.gender} />
          </div>
          {rollingWeight ? (
            <p className="-mt-3 mb-5 text-[11px]" style={{ color: DASHBOARD.textFaint }}>
              7-day weight {rollingWeight}
            </p>
          ) : null}

          <SectionLabel>Training</SectionLabel>
          <div className="mb-5 flex flex-col gap-2.5">
            <Row label="Goal" value={profile.summary.goal || "—"} />
            <Row
              label="Program"
              value={phaseWeek}
              hint={planStatus.detail}
            />
            <div className="flex items-start justify-between gap-3">
              <span className="text-[12px]" style={{ color: DASHBOARD.textMuted }}>
                Delivery
              </span>
              <span
                className="rounded px-1.5 py-0.5 text-[10.5px] font-semibold uppercase tracking-wide"
                title={planStatus.detail}
                style={{
                  color:
                    planStatus.tone === "ok"
                      ? DASHBOARD.textSecondary
                      : planStatus.tone === "warn"
                        ? "#e4e4e7"
                        : DASHBOARD.textFaint,
                  background:
                    planStatus.tone === "ok"
                      ? "rgba(255,255,255,0.06)"
                      : planStatus.tone === "warn"
                        ? "rgba(255,255,255,0.1)"
                        : "transparent",
                  border: `1px solid ${DASHBOARD.border}`,
                }}
              >
                {planStatus.tone === "ok" ? "Sent" : "Not sent"}
              </span>
            </div>
            {nutritionApproach ? (
              <Row label="Nutrition approach" value={nutritionApproach} />
            ) : null}
          </div>

          <SectionLabel>Nutrition</SectionLabel>
          <div className="mb-5">
            <NutritionCard
              targets={targets}
              mode={calorieMode ?? "maintain"}
              onModeChange={handleModeChange}
            />
          </div>

          <SectionLabel>Activity</SectionLabel>
          <div className="mb-5 flex flex-col gap-2.5">
            <Row
              label="Workouts this week"
              value={workoutsLabel}
              valueColor={
                cohortClient?.workouts_this_week === 0 ? DASHBOARD.textSecondary : DASHBOARD.text
              }
            />
            <Row
              label="Last workout"
              value={relativeAgo(cohortClient?.last_activity_at) || "—"}
            />
            <Row label="Adherence" value={adherenceLabel} />
            {lastCheckIn ? (
              <Row
                label="Last check-in"
                value={
                  [
                    relativeAgo(lastCheckIn.when) || null,
                    lastCheckIn.weight,
                  ]
                    .filter(Boolean)
                    .join(" · ") || "—"
                }
                hint={lastCheckIn.note}
              />
            ) : (
              <Row label="Last check-in" value="—" />
            )}
          </div>

          {constraints.length > 0 ? (
            <>
              <SectionLabel>Context</SectionLabel>
              <div className="mb-5 flex flex-wrap gap-1.5">
                {constraints.map((c) => (
                  <ConstraintChip key={c.label} label={c.label} danger={c.danger} />
                ))}
              </div>
            </>
          ) : null}

          {analysis.topics.length > 1 ? (
            <>
              <SectionLabel>Recent topics</SectionLabel>
              <div className="mb-5 flex flex-wrap gap-1.5">
                {analysis.topics.map((t) => (
                  <ConstraintChip key={t.id} label={t.label} />
                ))}
              </div>
            </>
          ) : null}

          <SectionLabel>Coach notes</SectionLabel>
          <p className="mb-5 text-[12px] leading-relaxed" style={{ color: DASHBOARD.textFaint }}>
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
            <button type="button" disabled className={`${actionBtn} opacity-40`} title="Coming soon">
              Add note
            </button>
          </div>
        </>
      )}
    </aside>
  );
}
