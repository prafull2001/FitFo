"use client";

import { useEffect, useMemo, useState } from "react";
import { ExternalLink, Loader2, UserRound } from "lucide-react";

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
  deriveNutritionStatus,
  fmtMessageTime,
} from "@/lib/directMessageClientContext";

function Field({ label, value }: { label: string; value: string | null | undefined }) {
  if (!value) return null;
  return (
    <div className="rounded-lg border border-border-soft bg-surface-muted/50 px-3 py-2.5">
      <p className="text-[10px] font-bold uppercase tracking-wide text-text-muted">{label}</p>
      <p className="mt-1 whitespace-pre-wrap text-[13px] leading-snug text-text-primary">{value}</p>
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
}: {
  clientId: string;
  cohortClient?: CohortClient | null;
  messages: CoachRoomChatMessage[];
  meId: string;
  onOpenProgram?: () => void;
  onOpenProfile?: () => void;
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
  const nutritionNote = useMemo(() => deriveNutritionStatus(deep), [deep]);
  const { highlights, topics } = useMemo(
    () => analyzeClientMessages(messages, meId),
    [messages, meId],
  );

  const rosterBits = [
    profile.workoutsThisWeek != null ? `${profile.workoutsThisWeek} workouts this week` : null,
    profile.adherencePct != null ? `${Math.round(profile.adherencePct)}% adherence` : null,
    profile.weightToday != null ? `${Math.round(profile.weightToday)} lb today` : null,
    profile.lastActivityAt ? `Active ${fmtMessageTime(profile.lastActivityAt)}` : null,
  ].filter(Boolean) as string[];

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
            <section className="space-y-2">
              <p className="text-[11px] font-bold uppercase tracking-wide text-text-muted">
                What they asked
              </p>
              {highlights.length === 0 ? (
                <p className="text-[13px] leading-relaxed text-text-muted">
                  No client messages in this thread yet.
                </p>
              ) : (
                <div className="space-y-2">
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
                  ) : null}
                  {highlights.map((item) => (
                    <div
                      key={item.id}
                      className="rounded-xl border border-border-soft bg-surface px-3 py-2.5"
                    >
                      <p className="text-[11px] text-text-muted">{fmtMessageTime(item.created_at)}</p>
                      <p className="mt-1 whitespace-pre-wrap text-[13px] leading-snug text-text-primary">
                        {item.body}
                      </p>
                    </div>
                  ))}
                </div>
              )}
            </section>

            <section className="space-y-2">
              <p className="text-[11px] font-bold uppercase tracking-wide text-text-muted">Plan status</p>
              <StatusPill {...planStatus} />
              {nutritionNote ? (
                <Field label="Nutrition preference (intake)" value={nutritionNote} />
              ) : (
                <p className="text-[12px] leading-relaxed text-text-muted">
                  No meal-plan preference captured in intake yet.
                </p>
              )}
              {onOpenProgram ? (
                <button
                  type="button"
                  onClick={onOpenProgram}
                  className="inline-flex items-center gap-1.5 text-[12px] font-semibold text-primary transition hover:underline"
                >
                  <ExternalLink size={13} />
                  Open program editor
                </button>
              ) : null}
            </section>

            <section className="space-y-2">
              <p className="text-[11px] font-bold uppercase tracking-wide text-text-muted">Profile</p>
              {profile.summary.hasIntake ? (
                <div className="grid gap-2">
                  <Field label="Goal" value={profile.summary.goal} />
                  <Field label="Experience" value={profile.summary.trainingExperience} />
                  <Field label="Schedule" value={profile.summary.daysPerWeek} />
                  <Field label="Session length" value={profile.summary.sessionLength} />
                  <Field label="Gym access" value={profile.summary.gymAccess} />
                  <Field label="Bodyweight" value={profile.summary.currentBodyweight} />
                  <Field label="Success looks like" value={profile.summary.mainStruggle} />
                  <Field label="Injuries / limits" value={profile.summary.injuriesLimitations} />
                </div>
              ) : (
                <p className="text-[13px] text-text-muted">Intake not submitted yet.</p>
              )}
              {rosterBits.length ? (
                <div className="rounded-lg border border-border-soft bg-surface-muted/50 px-3 py-2.5">
                  <p className="text-[10px] font-bold uppercase tracking-wide text-text-muted">Activity</p>
                  <ul className="mt-2 space-y-1">
                    {rosterBits.map((line) => (
                      <li key={line} className="text-[12px] text-text-secondary">
                        {line}
                      </li>
                    ))}
                  </ul>
                </div>
              ) : null}
            </section>
          </>
        ) : null}
      </div>
    </aside>
  );
}
