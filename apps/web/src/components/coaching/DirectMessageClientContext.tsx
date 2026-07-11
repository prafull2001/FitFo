"use client";

import { useEffect, useMemo, useState } from "react";
import { Camera, ExternalLink, Loader2, UserRound } from "lucide-react";

import {
  CoachingApiError,
  fetchClientDeepDive,
  type ClientDeepDive,
  type CoachRoomChatMessage,
  type CohortClient,
} from "@/lib/coachingApi";
import {
  buildDirectMessageProfileSummary,
  buildDmNutritionTargets,
  deriveClientPlanStatus,
  type NutritionTargets,
} from "@/lib/directMessageClientContext";

function StatTile({ label, value }: { label: string; value: string | null | undefined }) {
  const has = Boolean(value);
  return (
    <div
      className={`rounded-xl border px-2 py-2.5 text-center transition ${
        has
          ? "border-primary/25 bg-primary/[0.06]"
          : "border-border-soft bg-surface-muted/40"
      }`}
    >
      <p className="text-[10px] font-bold uppercase tracking-wide text-text-muted">{label}</p>
      <p
        className={`mt-0.5 truncate text-[17px] font-bold ${
          has ? "text-text-primary" : "text-text-muted"
        }`}
      >
        {value || "—"}
      </p>
    </div>
  );
}

const MACRO_STYLES = {
  protein: { label: "Protein", bar: "bg-primary" },
  carbs: { label: "Carbs", bar: "bg-sky-400" },
  fat: { label: "Fat", bar: "bg-amber-400" },
} as const;

function MacroRow({
  kind,
  grams,
  kcal,
  maintenance,
}: {
  kind: keyof typeof MACRO_STYLES;
  grams: number;
  kcal: number;
  maintenance: number;
}) {
  const style = MACRO_STYLES[kind];
  const pct = maintenance > 0 ? Math.min(100, Math.round((kcal / maintenance) * 100)) : 0;
  return (
    <div>
      <div className="flex items-baseline justify-between">
        <span className="text-[12px] font-semibold text-text-secondary">{style.label}</span>
        <span className="text-[13px] font-bold tabular-nums text-text-primary">
          {grams}
          <span className="ml-0.5 text-[11px] font-medium text-text-muted">g</span>
        </span>
      </div>
      <div className="mt-1 h-1.5 overflow-hidden rounded-full bg-surface-muted">
        <div className={`h-full rounded-full ${style.bar}`} style={{ width: `${pct}%` }} />
      </div>
    </div>
  );
}

function NutritionCard({ targets }: { targets: NutritionTargets | null }) {
  if (!targets) {
    return (
      <section className="rounded-xl border border-dashed border-border-soft bg-surface-muted/30 px-3.5 py-4 text-center">
        <p className="text-[12px] font-semibold text-text-secondary">Maintenance & macros</p>
        <p className="mt-1 text-[12px] leading-snug text-text-muted">
          Add age &amp; height to calculate targets.
        </p>
      </section>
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

  return (
    <section className="overflow-hidden rounded-xl border border-primary/25 bg-primary/[0.06]">
      <div className="px-3.5 pt-3.5 pb-3 text-center">
        <p className="text-[10px] font-bold uppercase tracking-wide text-primary">Maintenance</p>
        <p className="mt-0.5 text-[26px] font-extrabold leading-none tabular-nums text-text-primary">
          {targets.maintenance.toLocaleString()}
          <span className="ml-1 text-[12px] font-semibold text-text-muted">kcal / day</span>
        </p>
        <p className="mt-1 text-[11px] text-text-muted">{basis}</p>
      </div>
      <div className="space-y-2.5 border-t border-primary/15 bg-surface/40 px-3.5 py-3">
        <MacroRow
          kind="protein"
          grams={targets.protein}
          kcal={targets.proteinKcal}
          maintenance={targets.maintenance}
        />
        <MacroRow
          kind="carbs"
          grams={targets.carbs}
          kcal={targets.carbsKcal}
          maintenance={targets.maintenance}
        />
        <MacroRow
          kind="fat"
          grams={targets.fat}
          kcal={targets.fatKcal}
          maintenance={targets.maintenance}
        />
      </div>
    </section>
  );
}

function StatusPill({
  headline,
  detail,
  tone,
}: {
  headline: string;
  detail: string;
  tone: "ok" | "warn" | "muted";
}) {
  const toneClass =
    tone === "ok"
      ? "border-emerald-500/35 bg-emerald-500/10 text-emerald-200"
      : tone === "warn"
        ? "border-amber-500/35 bg-amber-500/10 text-amber-100"
        : "border-border-soft bg-surface-muted text-text-secondary";
  return (
    <div className={`rounded-xl border px-3 py-2.5 ${toneClass}`}>
      <p className="text-[13px] font-semibold">{headline}</p>
      <p className="mt-1 text-[12px] leading-snug opacity-90">{detail}</p>
    </div>
  );
}

export function DirectMessageClientContext({
  clientId,
  cohortClient,
  onOpenProgram,
  onOpenProfile,
  onOpenCheckIns,
}: {
  clientId: string;
  cohortClient?: CohortClient | null;
  /** Kept for API compatibility with the chat surface; not rendered here. */
  messages?: CoachRoomChatMessage[];
  meId?: string;
  onOpenProgram?: () => void;
  onOpenProfile?: () => void;
  onOpenCheckIns?: () => void;
}) {
  const [deep, setDeep] = useState<ClientDeepDive | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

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

  const goalLine = [profile.summary.goal, profile.summary.trainingExperience]
    .filter(Boolean)
    .join(" · ");

  return (
    <aside className="flex w-[min(100%,320px)] shrink-0 flex-col border-l border-border-soft bg-surface-muted/20">
      <div className="border-b border-border-soft px-4 py-3">
        <div className="flex items-start justify-between gap-2">
          <div className="min-w-0">
            <p className="text-[11px] font-bold uppercase tracking-wide text-primary">Client context</p>
            <p className="truncate text-[14px] font-semibold text-text-primary">{profile.displayName}</p>
          </div>
          {onOpenProfile ? (
            <button
              type="button"
              onClick={onOpenProfile}
              className="inline-flex shrink-0 items-center gap-1 rounded-full border border-border-soft px-2.5 py-1 text-[11px] font-semibold text-text-secondary transition hover:border-primary/40 hover:text-primary"
            >
              <UserRound size={12} />
              Profile
            </button>
          ) : null}
        </div>
        {profile.email ? (
          <p className="mt-1 truncate text-[12px] text-text-muted">{profile.email}</p>
        ) : null}
        {goalLine ? (
          <p className="mt-1.5 truncate text-[12px] font-medium text-text-secondary">{goalLine}</p>
        ) : null}
      </div>

      <div className="min-h-0 flex-1 space-y-4 overflow-y-auto px-4 py-4">
        {loading ? (
          <div className="flex items-center gap-2 py-8 text-[13px] text-text-muted">
            <Loader2 className="animate-spin" size={16} />
            Loading profile…
          </div>
        ) : error ? (
          <p className="rounded-lg border border-red-500/30 bg-red-500/10 px-3 py-2 text-[13px] text-red-200">
            {error}
          </p>
        ) : null}

        {!loading ? (
          <>
            <div className="grid grid-cols-3 gap-2">
              <StatTile label="Age" value={profile.age} />
              <StatTile label="Height" value={profile.height} />
              <StatTile label="Weight" value={profile.weight} />
            </div>

            <NutritionCard targets={targets} />

            <div className="grid gap-2">
              {onOpenCheckIns ? (
                <button
                  type="button"
                  onClick={onOpenCheckIns}
                  className="inline-flex items-center justify-center gap-1.5 rounded-lg border border-primary/40 bg-primary/10 px-3 py-2 text-[12px] font-semibold text-primary transition hover:bg-primary/20"
                >
                  <Camera size={14} />
                  View check-ins & progress pics
                </button>
              ) : null}
              {onOpenProgram ? (
                <button
                  type="button"
                  onClick={onOpenProgram}
                  className="inline-flex items-center justify-center gap-1.5 rounded-lg border border-border-soft px-3 py-2 text-[12px] font-semibold text-text-secondary transition hover:border-primary/40 hover:text-primary"
                >
                  <ExternalLink size={14} />
                  Open program editor
                </button>
              ) : null}
            </div>

            <section className="space-y-2">
              <p className="text-[11px] font-bold uppercase tracking-wide text-text-muted">Plan status</p>
              <StatusPill {...planStatus} />
            </section>
          </>
        ) : null}
      </div>
    </aside>
  );
}
