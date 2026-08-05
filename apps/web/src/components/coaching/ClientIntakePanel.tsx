"use client";

import {
  CalendarDays,
  Clock3,
  Dumbbell,
  Gauge,
  MapPin,
  Scale,
  ShieldAlert,
  Sparkles,
  Target,
  type LucideIcon,
} from "lucide-react";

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

function SetupItem({
  icon: Icon,
  label,
  value,
}: {
  icon: LucideIcon;
  label: string;
  value: string | null;
}) {
  if (!value) return null;
  return (
    <div className="flex min-w-0 items-start gap-3 rounded-xl border border-border-soft bg-surface-muted/55 px-3.5 py-3">
      <span className="mt-0.5 flex h-7 w-7 shrink-0 items-center justify-center rounded-lg bg-primary/10 text-primary">
        <Icon size={14} strokeWidth={2.2} />
      </span>
      <div className="min-w-0">
        <p className="text-[10px] font-bold uppercase tracking-[0.08em] text-text-muted">{label}</p>
        <p className="mt-0.5 text-sm font-semibold leading-snug text-text-primary">{value}</p>
      </div>
    </div>
  );
}

function TrainingSetup({ summary }: { summary: ClientIntakeSummary }) {
  const cells: { icon: LucideIcon; label: string; value: string | null }[] = [
    { icon: Gauge, label: "Experience", value: summary.trainingExperience },
    { icon: CalendarDays, label: "Weekly frequency", value: summary.daysPerWeek },
    { icon: Dumbbell, label: "Equipment", value: summary.gymAccess },
    { icon: Scale, label: "Starting weight", value: summary.currentBodyweight },
    { icon: Clock3, label: "Session length", value: summary.sessionLength },
    { icon: MapPin, label: "Available days", value: summary.trainingDays },
  ].filter((cell) => cell.value);

  if (!cells.length) return null;

  return (
    <div>
      <p className="mb-2.5 text-[11px] font-bold uppercase tracking-[0.1em] text-text-muted">
        Training setup
      </p>
      <div className="grid gap-2 sm:grid-cols-2 xl:grid-cols-3">
        {cells.map((cell) => (
          <SetupItem key={cell.label} {...cell} />
        ))}
      </div>
    </div>
  );
}

export function ClientIntakePanel({
  intake,
  mobile,
  weight,
  weeklyCheckIns = [],
  progressPhotos,
}: {
  intake: ClientIntakeResponse | null;
  mobile: ClientMobileProfile | null;
  weight: ClientDeepDive["weight"];
  weeklyCheckIns?: Record<string, unknown>[];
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
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-border-soft pb-4">
        <div className="flex items-center gap-3">
          <span className="flex h-10 w-10 items-center justify-center rounded-xl bg-primary/12 text-primary">
            <Sparkles size={18} strokeWidth={2.1} />
          </span>
          <div>
            <p className="text-sm font-bold text-text-primary">Coaching brief</p>
            <p className="mt-0.5 text-xs text-text-muted">The essentials for their first program</p>
          </div>
        </div>
        {summary.submittedAt ? (
          <span className="rounded-full border border-border-soft bg-surface-muted px-3 py-1 text-[11px] font-medium text-text-muted">
            Submitted {fmtDate(summary.submittedAt)}
          </span>
        ) : null}
      </div>

      {summary.goal || summary.mainStruggle ? (
        <div className="grid overflow-hidden rounded-2xl border border-primary/25 bg-gradient-to-br from-primary/12 via-primary/[0.06] to-transparent md:grid-cols-2">
          {summary.goal ? (
            <div className="p-5">
              <div className="flex items-center gap-2 text-primary">
                <Target size={16} strokeWidth={2.3} />
                <p className="text-[11px] font-bold uppercase tracking-[0.1em]">Primary goal</p>
              </div>
              <p className="mt-3 whitespace-pre-wrap text-lg font-bold leading-snug text-text-primary">
                {summary.goal}
              </p>
            </div>
          ) : null}
          {summary.mainStruggle ? (
            <div className="border-t border-primary/15 bg-black/[0.08] p-5 md:border-l md:border-t-0">
              <p className="text-[11px] font-bold uppercase tracking-[0.1em] text-text-muted">
                What keeps getting in the way
              </p>
              <p className="mt-3 whitespace-pre-wrap text-sm leading-relaxed text-text-primary">
                {summary.mainStruggle}
              </p>
            </div>
          ) : null}
        </div>
      ) : null}

      <TrainingSetup summary={summary} />

      {summary.injuriesLimitations ? (
        <div className="flex gap-3 rounded-xl border border-amber-400/25 bg-amber-400/[0.07] px-4 py-3.5">
          <ShieldAlert className="mt-0.5 shrink-0 text-amber-300" size={18} strokeWidth={2.1} />
          <div>
            <p className="text-[11px] font-bold uppercase tracking-[0.09em] text-amber-200">
              Program around this
            </p>
            <p className="mt-1.5 whitespace-pre-wrap text-sm leading-relaxed text-text-primary">
              {summary.injuriesLimitations}
            </p>
          </div>
        </div>
      ) : null}

      {summary.weakPoints.length > 0 ? (
        <div>
          <p className="mb-2.5 text-[11px] font-bold uppercase tracking-[0.1em] text-text-muted">
            Wants extra focus on
          </p>
          <div className="flex flex-wrap gap-2">
            {summary.weakPoints.map((point) => (
              <span
                key={point}
                className="rounded-full border border-primary/20 bg-primary/10 px-3 py-1 text-xs font-semibold text-primary"
              >
                {point}
              </span>
            ))}
          </div>
        </div>
      ) : null}

      {photos.length > 0 ? (
        <div className="rounded-xl border border-border-soft bg-surface-muted/35 p-4">
          <p className="text-[11px] font-bold uppercase tracking-[0.1em] text-text-muted">
            Starting photos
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
      ) : null}
    </section>
  );
}
