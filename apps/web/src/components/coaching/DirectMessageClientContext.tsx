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
  deriveClientPlanStatus,
  deriveDefaultCalorieMode,
  type CalorieTargetMode,
} from "@/lib/directMessageClientContext";
import { DASHBOARD } from "./dashboard/dashboardTheme";
import { relativeAgo } from "./dashboard/clientCells";

function readStoredCalorieMode(clientId: string): CalorieTargetMode | null {
  if (typeof window === "undefined") return null;
  try {
    const raw = window.localStorage.getItem(`fitfo.dm.calorieMode.${clientId}`);
    if (
      raw === "hard_cut" ||
      raw === "light_cut" ||
      raw === "maintain" ||
      raw === "lean_bulk" ||
      raw === "hard_bulk"
    ) {
      return raw;
    }
  } catch {
    /* ignore */
  }
  return null;
}

function writeStoredCalorieMode(clientId: string, mode: CalorieTargetMode) {
  try {
    window.localStorage.setItem(`fitfo.dm.calorieMode.${clientId}`, mode);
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

  const nutritionLabel = useMemo(() => {
    if (!targets) return "—";
    const kcal = Math.round(targets.maintenance);
    const protein = Math.round(targets.protein);
    return `${kcal.toLocaleString()} kcal · ${protein}g P`;
  }, [targets]);

  const workoutsLabel = useMemo(() => {
    const n = cohortClient?.workouts_this_week;
    if (n == null) return "—";
    const days = profile.summary.daysPerWeek;
    return days ? `${n} of ${days}` : String(n);
  }, [cohortClient?.workouts_this_week, profile.summary.daysPerWeek]);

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
      chips.push({ label: `${profile.summary.daysPerWeek} days/wk` });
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
  void handleModeChange;
  void calorieMode;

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

          <SectionLabel>Current objective</SectionLabel>
          <div className="mb-[18px] flex flex-col gap-2">
            <Row label="Goal" value={profile.summary.goal || "—"} />
            <Row label="Phase · week" value={phaseWeek} />
            <Row label="Nutrition target" value={nutritionLabel} />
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
