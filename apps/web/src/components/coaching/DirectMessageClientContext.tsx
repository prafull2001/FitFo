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
  analyzeClientMessages,
  buildDirectMessageProfileSummary,
  deriveClientPlanStatus,
} from "@/lib/directMessageClientContext";

function StatTile({ label, value }: { label: string; value: string | null | undefined }) {
  return (
    <div className="rounded-lg border border-border-soft bg-surface-muted/50 px-2 py-2 text-center">
      <p className="text-[10px] font-bold uppercase tracking-wide text-text-muted">{label}</p>
      <p className="mt-0.5 truncate text-[14px] font-semibold text-text-primary">{value || "—"}</p>
    </div>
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
  messages,
  meId,
  onOpenProgram,
  onOpenProfile,
  onOpenCheckIns,
}: {
  clientId: string;
  cohortClient?: CohortClient | null;
  messages: CoachRoomChatMessage[];
  meId: string;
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
  const { topics } = useMemo(() => analyzeClientMessages(messages, meId), [messages, meId]);

  const goalLine = [
    profile.summary.goal,
    profile.summary.trainingExperience,
    profile.summary.daysPerWeek,
  ]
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

            <section className="space-y-2">
              <p className="text-[11px] font-bold uppercase tracking-wide text-text-muted">
                Asked about
              </p>
              {topics.length ? (
                <div className="flex flex-wrap gap-1.5">
                  {topics.map((topic) => (
                    <span
                      key={topic.id}
                      title={topic.hint}
                      className="rounded-full border border-primary/30 bg-primary/10 px-2.5 py-0.5 text-[11px] font-semibold text-primary"
                    >
                      {topic.label}
                    </span>
                  ))}
                </div>
              ) : (
                <p className="text-[13px] leading-relaxed text-text-muted">
                  No client messages in this thread yet.
                </p>
              )}
            </section>

            {goalLine ? (
              <p className="text-[12px] leading-relaxed text-text-secondary">{goalLine}</p>
            ) : (
              <p className="text-[12px] leading-relaxed text-text-muted">Intake not submitted yet.</p>
            )}
          </>
        ) : null}
      </div>
    </aside>
  );
}
