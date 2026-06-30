"use client";

import type { ClientDeepDive, ClientIntakeResponse, ClientMobileProfile } from "@/lib/coachingApi";
import {
  buildClientIntakeSummary,
  collectIntakePhotos,
  type ClientIntakeSummary,
} from "@/lib/clientIntakeDisplay";

function fmtDate(iso: string | null): string | null {
  if (!iso) return null;
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return null;
  return d.toLocaleDateString(undefined, { month: "short", day: "numeric", year: "numeric" });
}

function IntakeField({ label, value }: { label: string; value: string | null }) {
  if (!value) return null;
  return (
    <div className="rounded-lg border border-border-soft bg-surface-muted/60 px-4 py-3">
      <p className="text-[10px] font-bold uppercase tracking-wide text-text-muted">{label}</p>
      <p className="mt-1 whitespace-pre-wrap text-sm leading-relaxed text-text-primary">{value}</p>
    </div>
  );
}

function IntakeGrid({ summary }: { summary: ClientIntakeSummary }) {
  const cells = [
    { label: "Goal", value: summary.goal },
    { label: "Training experience", value: summary.trainingExperience },
    { label: "Days per week", value: summary.daysPerWeek },
    { label: "Gym access", value: summary.gymAccess },
    { label: "Current bodyweight", value: summary.currentBodyweight },
    { label: "Session length", value: summary.sessionLength },
    { label: "Available days", value: summary.trainingDays },
  ].filter((cell) => cell.value);

  if (!cells.length) return null;

  return (
    <div className="grid gap-3 sm:grid-cols-2">
      {cells.map((cell) => (
        <IntakeField key={cell.label} label={cell.label} value={cell.value} />
      ))}
    </div>
  );
}

export function ClientIntakePanel({
  intake,
  mobile,
  weight,
  weeklyCheckIns,
  progressPhotos,
}: {
  intake: ClientIntakeResponse | null;
  mobile: ClientMobileProfile | null;
  weight: ClientDeepDive["weight"];
  weeklyCheckIns: Record<string, unknown>[];
  progressPhotos?: { url?: string | null; angle?: string | null; taken_at?: string | null }[];
}) {
  const summary = buildClientIntakeSummary(intake, mobile, weight);
  const photos = collectIntakePhotos(weeklyCheckIns, progressPhotos);

  if (!summary.hasIntake && photos.length === 0) {
    return (
      <section className="rounded-xl border border-dashed border-border-soft bg-surface-muted/40 p-8 text-center">
        <p className="text-sm font-semibold text-text-primary">No intake yet</p>
        <p className="mt-2 text-sm leading-relaxed text-text-secondary">
          When they fill out the brief, their goal, schedule, gym access, injuries, and starting
          weight show up here.
        </p>
      </section>
    );
  }

  return (
    <section className="space-y-5">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <div>
          <p className="text-[11px] font-bold uppercase tracking-wide text-primary">Client intake</p>
          {summary.submittedAt ? (
            <p className="mt-1 text-xs text-text-muted">Submitted {fmtDate(summary.submittedAt)}</p>
          ) : null}
        </div>
      </div>

      <IntakeGrid summary={summary} />

      {summary.mainStruggle ? (
        <IntakeField label="Main struggle" value={summary.mainStruggle} />
      ) : null}

      {summary.injuriesLimitations ? (
        <IntakeField label="Injuries / limitations" value={summary.injuriesLimitations} />
      ) : null}

      {summary.weakPoints.length > 0 ? (
        <div className="rounded-lg border border-border-soft bg-surface-muted/60 px-4 py-3">
          <p className="text-[10px] font-bold uppercase tracking-wide text-text-muted">
            Weak points
          </p>
          <div className="mt-2 flex flex-wrap gap-1.5">
            {summary.weakPoints.map((point) => (
              <span
                key={point}
                className="rounded-full bg-primary/12 px-2.5 py-0.5 text-xs font-medium text-primary"
              >
                {point}
              </span>
            ))}
          </div>
        </div>
      ) : null}

      {photos.length > 0 ? (
        <div className="rounded-lg border border-border-soft bg-surface-muted/60 p-4">
          <p className="text-[10px] font-bold uppercase tracking-wide text-text-muted">
            Photos &amp; videos
          </p>
          <div className="mt-3 grid grid-cols-2 gap-3 sm:grid-cols-3 md:grid-cols-4">
            {photos.map((photo) => (
              <a
                key={photo.url}
                href={photo.url}
                target="_blank"
                rel="noopener noreferrer"
                className="group overflow-hidden rounded-lg border border-border-soft bg-surface"
              >
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img
                  src={photo.url}
                  alt={photo.label}
                  className="aspect-[3/4] w-full object-cover transition group-hover:opacity-90"
                />
                <p className="truncate px-2 py-1.5 text-[11px] text-text-muted">{photo.label}</p>
              </a>
            ))}
          </div>
        </div>
      ) : summary.hasIntake ? (
        <p className="text-xs text-text-muted">No starting photos or check-in media yet.</p>
      ) : null}
    </section>
  );
}
