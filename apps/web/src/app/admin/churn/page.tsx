"use client";

import Link from "next/link";
import { useCallback, useEffect, useMemo, useState } from "react";

import { AdminPageHeader, ADMIN_PAGE_MAIN_CLASS } from "@/components/admin/AdminPageHeader";
import { AdminLoginGate } from "@/components/admin/AdminLoginGate";

const API = "/api/admin/churn";

type ProductFilter = "all" | "pro" | "coaching" | "feedback";
type DaysFilter = 30 | 90 | 180 | 365;

interface ChurnHistory {
  hint: string;
  workout_count: number;
  last_active_at: string | null;
  last_workout_at: string | null;
  days_since_active: number | null;
  days_since_workout: number | null;
  tenure_days: number | null;
  product_id: string | null;
  period_end: string | null;
  granted_at: string | null;
  last_event_type: string | null;
  signed_up_at: string | null;
}

interface ChurnFeedback {
  id: string;
  cancel_reason: string | null;
  wants_cancellation: boolean;
  created_at: string | null;
  answers: Record<string, { question?: string; value?: string; values?: string[]; other?: string }> | null;
}

interface ChurnItem {
  id: string;
  product: "pro" | "coaching" | "feedback";
  churn_stage: "cancelled" | "expired" | "pending" | "feedback";
  churned_at: string | null;
  reason: string | null;
  reason_code: string | null;
  reason_label: string | null;
  reason_source: string | null;
  canceled_by: string | null;
  user_id: string | null;
  display_name: string;
  email: string | null;
  phone: string | null;
  username: string | null;
  instagram_handle: string | null;
  avatar_url: string | null;
  coach_name: string | null;
  history: ChurnHistory;
  feedback: ChurnFeedback | null;
}

interface ReasonBreakdown {
  code: string;
  label: string;
  count: number;
  pro: number;
  coaching: number;
  feedback: number;
}

interface TrendBucket {
  period: string;
  pro: number;
  coaching: number;
  feedback: number;
  total: number;
}

interface ChurnSummary {
  days: number;
  pro_churned: number;
  coaching_churned: number;
  pending_cancel: number;
  feedback_submissions: number;
  with_reason: number;
  reason_coverage_pct: number;
  reason_tally: { reason: string; count: number }[];
  reason_breakdown: ReasonBreakdown[];
  trend: TrendBucket[];
}

function fmtDate(iso: string | null | undefined): string {
  if (!iso) return "—";
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? iso : d.toLocaleString();
}

function fmtDays(n: number | null | undefined): string {
  if (n == null) return "—";
  return `${n}d`;
}

function fmtWeek(iso: string): string {
  const d = new Date(`${iso}T00:00:00Z`);
  return Number.isNaN(d.getTime())
    ? iso
    : d.toLocaleDateString(undefined, { month: "short", day: "numeric" });
}

function pctOf(part: number, total: number): number {
  if (!total) return 0;
  return (part / total) * 100;
}

function stageLabel(stage: ChurnItem["churn_stage"]): string {
  switch (stage) {
    case "pending":
      return "Canceling";
    case "expired":
      return "Expired";
    case "feedback":
      return "Form";
    default:
      return "Cancelled";
  }
}

function productLabel(product: ChurnItem["product"]): string {
  switch (product) {
    case "pro":
      return "FitFo Pro";
    case "coaching":
      return "Coaching";
    default:
      return "Cancel form";
  }
}

function stageClass(stage: ChurnItem["churn_stage"]): string {
  switch (stage) {
    case "pending":
      return "bg-amber-500/15 text-amber-700 dark:text-amber-300";
    case "expired":
      return "bg-zinc-500/15 text-zinc-600 dark:text-zinc-300";
    case "feedback":
      return "bg-sky-500/15 text-sky-700 dark:text-sky-300";
    default:
      return "bg-rose-500/15 text-rose-700 dark:text-rose-300";
  }
}

function answerLines(feedback: ChurnFeedback | null): string[] {
  if (!feedback?.answers) return [];
  const lines: string[] = [];
  for (const [key, a] of Object.entries(feedback.answers)) {
    const parts: string[] = [];
    if (a.values?.length) parts.push(a.values.join(", "));
    if (a.value) parts.push(a.value);
    if (a.other) parts.push(`“${a.other}”`);
    if (!parts.length) continue;
    lines.push(`${a.question || key}: ${parts.join(" · ")}`);
  }
  return lines.slice(0, 4);
}

export default function AdminChurnPage() {
  const [items, setItems] = useState<ChurnItem[]>([]);
  const [summary, setSummary] = useState<ChurnSummary | null>(null);
  const [total, setTotal] = useState(0);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [needsLogin, setNeedsLogin] = useState(false);
  const [product, setProduct] = useState<ProductFilter>("all");
  const [days, setDays] = useState<DaysFilter>(90);
  const [includePending, setIncludePending] = useState(true);
  const [expandedId, setExpandedId] = useState<string | null>(null);
  const [page, setPage] = useState(0);
  const pageSize = 50;

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const params = new URLSearchParams({
        product,
        days: String(days),
        limit: String(pageSize),
        offset: String(page * pageSize),
        include_pending: includePending ? "true" : "false",
      });
      const res = await fetch(`${API}?${params}`, { cache: "no-store" });
      if (res.status === 401) {
        setNeedsLogin(true);
        return;
      }
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const data = await res.json();
      setItems(data.items ?? []);
      setSummary(data.summary ?? null);
      setTotal(data.total ?? 0);
      setNeedsLogin(false);
    } catch (exc) {
      setError(exc instanceof Error ? exc.message : String(exc));
    } finally {
      setLoading(false);
    }
  }, [product, days, includePending, page]);

  useEffect(() => {
    void load();
  }, [load]);

  useEffect(() => {
    setPage(0);
  }, [product, days, includePending]);

  const pageCount = Math.max(1, Math.ceil(total / pageSize));

  const reasonBreakdown = useMemo(
    () => summary?.reason_breakdown ?? [],
    [summary],
  );
  const maxReasonCount = useMemo(
    () => Math.max(1, ...reasonBreakdown.map((r) => r.count)),
    [reasonBreakdown],
  );
  const trend = useMemo(() => summary?.trend ?? [], [summary]);
  const maxTrend = useMemo(
    () => Math.max(1, ...trend.map((t) => t.total)),
    [trend],
  );

  if (needsLogin) return <AdminLoginGate />;

  return (
    <main className={ADMIN_PAGE_MAIN_CLASS}>
      <AdminPageHeader
        title="Churn"
        description="Who left FitFo Pro or coaching, what they did before leaving, and any cancel reason we captured."
        actions={
          <button
            type="button"
            onClick={() => void load()}
            disabled={loading}
            className="rounded-lg border border-border px-3 py-1.5 text-sm text-text-secondary hover:text-text-primary disabled:opacity-50"
          >
            {loading ? "Loading…" : "Refresh"}
          </button>
        }
      >
        <Link
          href="/admin/users"
          className="mt-2 inline-block text-sm text-text-muted hover:text-text-primary"
        >
          ← Users
        </Link>
      </AdminPageHeader>

      <div className="mb-4 flex flex-wrap items-center gap-2">
        {(
          [
            ["all", "All"],
            ["pro", "FitFo Pro"],
            ["coaching", "Coaching"],
            ["feedback", "Cancel form"],
          ] as const
        ).map(([id, label]) => (
          <button
            key={id}
            type="button"
            onClick={() => setProduct(id)}
            className={`rounded-lg px-3 py-1.5 text-sm ${
              product === id
                ? "bg-primary text-white"
                : "border border-border text-text-secondary hover:text-text-primary"
            }`}
          >
            {label}
          </button>
        ))}
        <span className="mx-1 h-5 w-px bg-border-soft" />
        {([30, 90, 180, 365] as const).map((d) => (
          <button
            key={d}
            type="button"
            onClick={() => setDays(d)}
            className={`rounded-lg px-3 py-1.5 text-sm ${
              days === d
                ? "bg-surface-muted text-text-primary"
                : "text-text-muted hover:text-text-primary"
            }`}
          >
            {d}d
          </button>
        ))}
        <label className="ml-2 flex items-center gap-2 text-sm text-text-secondary">
          <input
            type="checkbox"
            checked={includePending}
            onChange={(e) => setIncludePending(e.target.checked)}
          />
          Include pending cancels
        </label>
      </div>

      {error ? (
        <p className="mb-4 rounded-lg border border-rose-500/30 bg-rose-500/10 px-3 py-2 text-sm text-rose-700">
          {error}
        </p>
      ) : null}

      {summary ? (
        <div className="mb-6 grid gap-3 sm:grid-cols-2 lg:grid-cols-5">
          {[
            ["Pro churned", summary.pro_churned],
            ["Coaching churned", summary.coaching_churned],
            ["Pending cancel", summary.pending_cancel],
            ["Form submissions", summary.feedback_submissions],
            ["Gave a reason", `${summary.reason_coverage_pct}%`],
          ].map(([label, value]) => (
            <div
              key={String(label)}
              className="rounded-xl border border-border-soft bg-surface px-4 py-3"
            >
              <p className="text-[11px] font-semibold uppercase tracking-wide text-text-muted">
                {label}
              </p>
              <p className="mt-1 text-2xl font-semibold tabular-nums text-text-primary">
                {value}
              </p>
            </div>
          ))}
        </div>
      ) : null}

      {reasonBreakdown.length > 0 ? (
        <section className="mb-6 rounded-xl border border-border-soft bg-surface p-4">
          <div className="mb-3 flex items-baseline justify-between">
            <h2 className="text-sm font-semibold text-text-primary">
              Why they left (last {days}d)
            </h2>
            <div className="flex items-center gap-3 text-[11px] text-text-muted">
              <span className="flex items-center gap-1">
                <span className="inline-block h-2 w-2 rounded-sm bg-rose-500/70" />
                Pro
              </span>
              <span className="flex items-center gap-1">
                <span className="inline-block h-2 w-2 rounded-sm bg-violet-500/70" />
                Coaching
              </span>
              <span className="flex items-center gap-1">
                <span className="inline-block h-2 w-2 rounded-sm bg-sky-500/70" />
                Form
              </span>
            </div>
          </div>
          <ul className="space-y-2">
            {reasonBreakdown.map((r) => (
              <li key={r.code} className="flex items-center gap-3">
                <span className="w-44 shrink-0 truncate text-xs text-text-secondary">
                  {r.label}
                </span>
                <div className="flex h-4 flex-1 overflow-hidden rounded bg-surface-muted">
                  <div
                    className="h-full bg-rose-500/70"
                    style={{ width: `${(r.pro / maxReasonCount) * 100}%` }}
                    title={`Pro: ${r.pro}`}
                  />
                  <div
                    className="h-full bg-violet-500/70"
                    style={{ width: `${(r.coaching / maxReasonCount) * 100}%` }}
                    title={`Coaching: ${r.coaching}`}
                  />
                  <div
                    className="h-full bg-sky-500/70"
                    style={{ width: `${(r.feedback / maxReasonCount) * 100}%` }}
                    title={`Form: ${r.feedback}`}
                  />
                </div>
                <span className="w-8 shrink-0 text-right text-xs font-semibold tabular-nums text-text-primary">
                  {r.count}
                </span>
              </li>
            ))}
          </ul>
        </section>
      ) : null}

      {trend.length > 1 ? (
        <section className="mb-6 rounded-xl border border-border-soft bg-surface p-4">
          <h2 className="mb-3 text-sm font-semibold text-text-primary">
            Churn over time (weekly)
          </h2>
          <div className="flex items-end gap-1.5" style={{ height: 120 }}>
            {trend.map((t) => (
              <div
                key={t.period}
                className="flex flex-1 flex-col items-center justify-end gap-1"
                title={`Week of ${fmtWeek(t.period)} — Pro ${t.pro}, Coaching ${t.coaching}, Form ${t.feedback}`}
              >
                <div
                  className="flex w-full max-w-7 flex-col-reverse overflow-hidden rounded-t"
                  style={{ height: `${(t.total / maxTrend) * 90}%` }}
                >
                  <div
                    className="w-full bg-rose-500/70"
                    style={{ height: `${pctOf(t.pro, t.total)}%` }}
                  />
                  <div
                    className="w-full bg-violet-500/70"
                    style={{ height: `${pctOf(t.coaching, t.total)}%` }}
                  />
                  <div
                    className="w-full bg-sky-500/70"
                    style={{ height: `${pctOf(t.feedback, t.total)}%` }}
                  />
                </div>
                <span className="text-[9px] text-text-muted">{fmtWeek(t.period)}</span>
              </div>
            ))}
          </div>
        </section>
      ) : null}

      <div className="overflow-hidden rounded-xl border border-border-soft bg-surface">
        <div className="border-b border-border-soft px-4 py-2 text-xs text-text-muted">
          {loading ? "Loading…" : `${total} churn event${total === 1 ? "" : "s"}`}
        </div>
        {items.length === 0 && !loading ? (
          <p className="px-4 py-8 text-sm text-text-secondary">
            No churn in this window. Try expanding the date range or including pending cancels.
          </p>
        ) : (
          <ul className="divide-y divide-border-soft">
            {items.map((item) => {
              const open = expandedId === item.id;
              const answers = answerLines(item.feedback);
              const userHref = item.user_id
                ? `/admin/users?user=${encodeURIComponent(item.user_id)}`
                : item.email
                  ? `/admin/users?q=${encodeURIComponent(item.email)}`
                  : null;
              return (
                <li key={item.id}>
                  <button
                    type="button"
                    onClick={() => setExpandedId(open ? null : item.id)}
                    className="flex w-full items-start gap-3 px-4 py-3 text-left hover:bg-surface-muted/60"
                  >
                    <div className="min-w-0 flex-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="font-medium text-text-primary">
                          {item.display_name}
                        </span>
                        <span
                          className={`rounded px-1.5 py-0.5 text-[10px] font-semibold uppercase tracking-wide ${stageClass(item.churn_stage)}`}
                        >
                          {stageLabel(item.churn_stage)}
                        </span>
                        <span className="text-[11px] text-text-muted">
                          {productLabel(item.product)}
                          {item.coach_name ? ` · ${item.coach_name}` : ""}
                        </span>
                      </div>
                      <p className="mt-0.5 text-sm text-text-secondary">
                        {item.history.hint}
                        {item.reason ? (
                          <>
                            {" "}
                            · <span className="text-text-primary">“{item.reason}”</span>
                          </>
                        ) : (
                          <span className="text-text-muted"> · no reason on file</span>
                        )}
                      </p>
                      <p className="mt-1 text-xs text-text-muted">
                        {fmtDate(item.churned_at)}
                        {" · "}
                        {item.history.workout_count} workouts
                        {" · "}
                        last active {fmtDays(item.history.days_since_active)} ago
                        {item.history.tenure_days != null
                          ? ` · tenure ${item.history.tenure_days}d`
                          : ""}
                      </p>
                    </div>
                    <span className="shrink-0 text-xs text-text-muted">
                      {open ? "Hide" : "Details"}
                    </span>
                  </button>
                  {open ? (
                    <div className="space-y-3 border-t border-border-soft bg-surface-muted/40 px-4 py-3 text-sm">
                      <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
                        <Field label="Email" value={item.email || "—"} />
                        <Field label="Phone" value={item.phone || "—"} />
                        <Field label="Username" value={item.username || "—"} />
                        <Field
                          label="Canceled by"
                          value={item.canceled_by || "—"}
                        />
                        <Field
                          label="Reason source"
                          value={item.reason_source || "—"}
                        />
                        <Field
                          label="Product / offer"
                          value={item.history.product_id || "—"}
                        />
                        <Field
                          label="Signed up"
                          value={fmtDate(item.history.signed_up_at)}
                        />
                        <Field
                          label="Access started"
                          value={fmtDate(item.history.granted_at)}
                        />
                        <Field
                          label="Period end"
                          value={fmtDate(item.history.period_end)}
                        />
                        <Field
                          label="Last workout"
                          value={fmtDate(item.history.last_workout_at)}
                        />
                        <Field
                          label="Last active"
                          value={fmtDate(item.history.last_active_at)}
                        />
                        <Field
                          label="Last billing event"
                          value={item.history.last_event_type || "—"}
                        />
                      </div>

                      {answers.length > 0 ? (
                        <div>
                          <p className="mb-1 text-xs font-semibold uppercase tracking-wide text-text-muted">
                            Form answers
                          </p>
                          <ul className="space-y-1 text-text-secondary">
                            {answers.map((line) => (
                              <li key={line}>• {line}</li>
                            ))}
                          </ul>
                        </div>
                      ) : null}

                      <div className="flex flex-wrap gap-2 pt-1">
                        {userHref ? (
                          <Link
                            href={userHref}
                            className="rounded-lg bg-primary px-3 py-1.5 text-sm font-medium text-white hover:opacity-90"
                          >
                            Open full history
                          </Link>
                        ) : null}
                        {item.instagram_handle ? (
                          <a
                            href={`https://instagram.com/${item.instagram_handle.replace(/^@/, "")}`}
                            target="_blank"
                            rel="noreferrer"
                            className="rounded-lg border border-border px-3 py-1.5 text-sm text-text-secondary hover:text-text-primary"
                          >
                            Instagram
                          </a>
                        ) : null}
                        <Link
                          href="/admin/cancellations"
                          className="rounded-lg border border-border px-3 py-1.5 text-sm text-text-secondary hover:text-text-primary"
                        >
                          All cancel forms
                        </Link>
                      </div>
                    </div>
                  ) : null}
                </li>
              );
            })}
          </ul>
        )}
      </div>

      {total > pageSize ? (
        <div className="mt-4 flex items-center justify-between text-sm text-text-secondary">
          <button
            type="button"
            disabled={page <= 0 || loading}
            onClick={() => setPage((p) => Math.max(0, p - 1))}
            className="rounded-lg border border-border px-3 py-1.5 disabled:opacity-40"
          >
            Previous
          </button>
          <span>
            Page {page + 1} / {pageCount}
          </span>
          <button
            type="button"
            disabled={page + 1 >= pageCount || loading}
            onClick={() => setPage((p) => p + 1)}
            className="rounded-lg border border-border px-3 py-1.5 disabled:opacity-40"
          >
            Next
          </button>
        </div>
      ) : null}
    </main>
  );
}

function Field({ label, value }: { label: string; value: string }) {
  return (
    <div>
      <p className="text-[11px] font-semibold uppercase tracking-wide text-text-muted">
        {label}
      </p>
      <p className="mt-0.5 break-all text-text-primary">{value}</p>
    </div>
  );
}
