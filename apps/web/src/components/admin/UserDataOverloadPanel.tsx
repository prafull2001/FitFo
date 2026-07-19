"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { ChevronDown, ChevronRight, Download, Loader2 } from "lucide-react";

import {
  formatPresaleAudienceQuizRows,
} from "@/lib/presaleAudienceQuiz";

type DataDumpPayload = {
  user_id: string;
  generated_at: string;
  sections: Record<string, unknown>;
  section_counts: Record<string, number | string>;
};

const APP_GOAL_LABELS: Record<string, string> = {
  build_muscle: "Build muscle",
  lose_fat: "Lose fat",
  get_stronger: "Get stronger",
  improve_cardio: "Improve cardio",
  stay_active: "Stay active",
  athletic_performance: "Athletic performance",
};

function formatJson(value: unknown): string {
  try {
    return JSON.stringify(value, null, 2);
  } catch {
    return String(value);
  }
}

function SectionBlock({
  title,
  count,
  defaultOpen = false,
  children,
}: {
  title: string;
  count?: number | string;
  defaultOpen?: boolean;
  children: React.ReactNode;
}) {
  const [open, setOpen] = useState(defaultOpen);

  return (
    <div className="rounded-lg border border-border-soft bg-surface">
      <button
        type="button"
        onClick={() => setOpen((prev) => !prev)}
        className="flex w-full items-center justify-between gap-3 px-4 py-3 text-left"
      >
        <span className="inline-flex items-center gap-2 text-sm font-semibold text-text-primary">
          {open ? <ChevronDown size={16} /> : <ChevronRight size={16} />}
          {title}
        </span>
        {count !== undefined ? (
          <span className="rounded-full bg-surface-muted px-2 py-0.5 text-[11px] font-bold text-text-muted">
            {count}
          </span>
        ) : null}
      </button>
      {open ? (
        <div className="border-t border-border-soft px-4 py-3">{children}</div>
      ) : null}
    </div>
  );
}

function QuizHighlights({ sections }: { sections: Record<string, unknown> }) {
  const appQuiz = sections.app_quick_quiz as Record<string, unknown> | null | undefined;
  const coaching = sections.coaching as Record<string, unknown> | undefined;
  const presaleLeads = (coaching?.presale_leads ?? {}) as Record<
    string,
    Array<Record<string, unknown>>
  >;

  const presaleRows = [
    ...(presaleLeads.coaching_presale_leads ?? []),
    ...(presaleLeads.coaching_2on1_presale_leads ?? []),
  ];

  if (!appQuiz && presaleRows.length === 0) {
    return null;
  }

  return (
    <section className="rounded-lg border border-primary/25 bg-primary/5 p-4">
      <h3 className="text-xs font-bold uppercase tracking-[0.2em] text-primary">
        Quiz &amp; ICP signals
      </h3>
      <div className="mt-3 grid gap-4 lg:grid-cols-2">
        {appQuiz ? (
          <div className="rounded-lg border border-border-soft bg-surface p-3">
            <p className="text-[11px] font-bold uppercase tracking-wide text-text-muted">
              In-app fitness profile
            </p>
            <dl className="mt-2 space-y-1.5 text-sm">
              <div>
                <dt className="text-text-muted">Primary goal</dt>
                <dd className="font-semibold text-text-primary">
                  {APP_GOAL_LABELS[String(appQuiz.primary_goal ?? "")] ??
                    String(appQuiz.primary_goal ?? "—")}
                </dd>
              </div>
              {Array.isArray(appQuiz.all_goals) && appQuiz.all_goals.length > 1 ? (
                <div>
                  <dt className="text-text-muted">All goals</dt>
                  <dd>{appQuiz.all_goals.join(", ")}</dd>
                </div>
              ) : null}
              <div>
                <dt className="text-text-muted">Experience</dt>
                <dd>{String(appQuiz.experience_level ?? "—")}</dd>
              </div>
              <div>
                <dt className="text-text-muted">Days / week</dt>
                <dd>{String(appQuiz.days_per_week ?? "—")}</dd>
              </div>
            </dl>
          </div>
        ) : null}

        {presaleRows.length > 0 ? (
          <div className="rounded-lg border border-border-soft bg-surface p-3">
            <p className="text-[11px] font-bold uppercase tracking-wide text-text-muted">
              Presale quick quiz ({presaleRows.length})
            </p>
            <div className="mt-2 space-y-3">
              {presaleRows.slice(0, 3).map((lead) => {
                const quiz = (lead.audience_quiz ?? {}) as Record<string, string>;
                const rows = formatPresaleAudienceQuizRows(quiz);
                return (
                  <dl key={String(lead.id)} className="space-y-1 text-sm">
                    {rows.map((row) => (
                      <div key={row.label}>
                        <dt className="text-text-muted">{row.label}</dt>
                        <dd className="font-medium text-text-primary">{row.value}</dd>
                      </div>
                    ))}
                  </dl>
                );
              })}
            </div>
          </div>
        ) : null}
      </div>
    </section>
  );
}

export function UserDataOverloadPanel({
  userId,
  username,
}: {
  userId: string;
  username?: string | null;
}) {
  const [payload, setPayload] = useState<DataDumpPayload | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await fetch(
        `/api/admin/users/${encodeURIComponent(userId)}/data-dump`,
        { cache: "no-store" },
      );
      if (!res.ok) {
        const body = (await res.json().catch(() => null)) as { detail?: string } | null;
        throw new Error(body?.detail ?? `Failed to load (${res.status})`);
      }
      setPayload((await res.json()) as DataDumpPayload);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to load user data.");
      setPayload(null);
    } finally {
      setLoading(false);
    }
  }, [userId]);

  useEffect(() => {
    void load();
  }, [load]);

  const sectionEntries = useMemo(() => {
    if (!payload?.sections) {
      return [];
    }
    return Object.entries(payload.sections).sort(([a], [b]) => a.localeCompare(b));
  }, [payload]);

  const exportCsv = useCallback(() => {
    const slug = (username ?? "user").replace(/[^a-z0-9_-]+/gi, "-").toLowerCase();
    const href = `/api/admin/users/${encodeURIComponent(userId)}/data-dump?format=csv`;
    const anchor = document.createElement("a");
    anchor.href = href;
    anchor.download = `fitfo-${slug}-${userId.slice(0, 8)}.csv`;
    anchor.click();
  }, [userId, username]);

  if (loading) {
    return (
      <div className="flex items-center gap-2 rounded-lg border border-border bg-surface p-6 text-sm text-text-muted">
        <Loader2 className="animate-spin" size={18} />
        Loading everything we know about this user…
      </div>
    );
  }

  if (error) {
    return (
      <div className="rounded-lg border border-error/30 bg-error/5 p-5 text-sm text-error">
        <p>{error}</p>
        <button
          type="button"
          onClick={() => void load()}
          className="mt-3 rounded-lg border border-border px-3 py-1.5 text-xs font-semibold text-text-primary"
        >
          Retry
        </button>
      </div>
    );
  }

  if (!payload) {
    return null;
  }

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h3 className="text-xs font-bold uppercase tracking-[0.2em] text-primary">
            Data overload
          </h3>
          <p className="mt-1 text-sm text-text-muted">
            Every row we can tie to this profile — app onboarding, presale quiz,
            workouts, billing, coaching, social, and more.
          </p>
          <p className="mt-1 text-xs text-text-muted">
            Generated {new Date(payload.generated_at).toLocaleString()}
          </p>
        </div>
        <button
          type="button"
          onClick={exportCsv}
          className="inline-flex items-center gap-2 rounded-lg border border-border bg-surface px-3 py-2 text-sm font-semibold text-text-primary hover:bg-surface-muted"
        >
          <Download size={16} />
          Export CSV
        </button>
      </div>

      <QuizHighlights sections={payload.sections} />

      <div className="space-y-2">
        {sectionEntries.map(([key, value]) => (
          <SectionBlock
            key={key}
            title={key.replace(/_/g, " ")}
            count={payload.section_counts[key]}
            defaultOpen={key === "profile" || key === "app_quick_quiz"}
          >
            <pre className="max-h-[420px] overflow-auto whitespace-pre-wrap break-all rounded-md bg-surface-muted p-3 text-xs text-text-secondary">
              {formatJson(value)}
            </pre>
          </SectionBlock>
        ))}
      </div>
    </div>
  );
}
