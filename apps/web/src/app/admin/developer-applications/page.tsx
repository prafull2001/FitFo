"use client";

import Link from "next/link";
import {
  Camera,
  CheckCircle2,
  Clock3,
  ExternalLink,
  FileText,
  GitBranch,
  RefreshCw,
  Search,
  Sparkles,
  UserRound,
  UserRoundCheck,
  Video,
  XCircle,
} from "lucide-react";
import {
  useCallback,
  useEffect,
  useMemo,
  useState,
  type ReactNode,
} from "react";

import { AdminLoginGate } from "@/components/admin/AdminLoginGate";
import {
  ADMIN_PAGE_MAIN_CLASS,
  AdminPageHeader,
} from "@/components/admin/AdminPageHeader";

const API = "/api/admin/developer-applications";

type ApplicationStatus = "new" | "reviewing" | "interview" | "rejected";
type StatusFilter = ApplicationStatus | "all";

type DeveloperApplication = {
  id: string;
  full_name: string;
  email: string;
  phone: string | null;
  age: number;
  school: string;
  github_url: string | null;
  portfolio_url: string | null;
  linkedin_url: string | null;
  instagram_url: string | null;
  video_url: string | null;
  video_file_url: string | null;
  video_filename: string | null;
  video_size_bytes: number | null;
  video_uploaded_at: string | null;
  video_upload_status:
    | "ready"
    | "link"
    | "pending"
    | "failed"
    | "not_submitted";
  resume_url: string | null;
  resume_filename: string;
  status: ApplicationStatus;
  admin_notes: string | null;
  reviewed_at: string | null;
  reviewed_by: string | null;
  ai_score: number | null;
  ai_recommendation: string | null;
  ai_summary: string | null;
  ai_strengths: string[] | null;
  ai_concerns: string[] | null;
  ai_model: string | null;
  ai_reviewed_at: string | null;
  created_at: string;
};

const FILTERS: { id: StatusFilter; label: string }[] = [
  { id: "all", label: "All" },
  { id: "new", label: "New" },
  { id: "reviewing", label: "Reviewing" },
  { id: "interview", label: "Interview" },
  { id: "rejected", label: "Rejected" },
];

function formatDate(value: string | null): string {
  if (!value) return "—";
  const date = new Date(value);
  return Number.isNaN(date.getTime())
    ? value
    : date.toLocaleString(undefined, {
        month: "short",
        day: "numeric",
        hour: "numeric",
        minute: "2-digit",
      });
}

function formatBytes(value: number | null): string {
  if (!value) return "";
  if (value >= 1024 * 1024 * 1024) {
    return `${(value / 1024 / 1024 / 1024).toFixed(2)} GB`;
  }
  return `${(value / 1024 / 1024).toFixed(1)} MB`;
}

function statusClass(status: ApplicationStatus): string {
  if (status === "interview") {
    return "border-emerald-500/30 bg-emerald-500/10 text-emerald-300";
  }
  if (status === "rejected") {
    return "border-red-500/30 bg-red-500/10 text-red-300";
  }
  if (status === "reviewing") {
    return "border-amber-500/30 bg-amber-500/10 text-amber-300";
  }
  return "border-primary/30 bg-primary-soft text-primary-soft-text";
}

export default function DeveloperApplicationsPage() {
  const [items, setItems] = useState<DeveloperApplication[]>([]);
  const [loading, setLoading] = useState(true);
  const [needsLogin, setNeedsLogin] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [filter, setFilter] = useState<StatusFilter>("new");
  const [query, setQuery] = useState("");
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [notes, setNotes] = useState("");
  const [reviewedBy, setReviewedBy] = useState("");
  const [saving, setSaving] = useState(false);
  const [analyzing, setAnalyzing] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const response = await fetch(`${API}?limit=1000`, { cache: "no-store" });
      if (response.status === 401) {
        setNeedsLogin(true);
        return;
      }
      if (!response.ok) throw new Error(`Could not load applications (${response.status}).`);
      const data = await response.json();
      const applications = (data.applications ?? []) as DeveloperApplication[];
      setItems(applications);
      setNeedsLogin(false);
      setSelectedId((current) => current ?? applications[0]?.id ?? null);
    } catch (exception) {
      setError(exception instanceof Error ? exception.message : String(exception));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const counts = useMemo(
    () =>
      FILTERS.reduce<Record<StatusFilter, number>>(
        (result, item) => {
          result[item.id] =
            item.id === "all"
              ? items.length
              : items.filter((application) => application.status === item.id).length;
          return result;
        },
        { all: 0, new: 0, reviewing: 0, interview: 0, rejected: 0 },
      ),
    [items],
  );

  const visible = useMemo(() => {
    const needle = query.trim().toLowerCase();
    return items.filter((application) => {
      if (filter !== "all" && application.status !== filter) return false;
      if (!needle) return true;
      return [
        application.full_name,
        application.email,
        application.school,
        application.github_url,
        application.portfolio_url,
      ]
        .filter(Boolean)
        .some((value) => String(value).toLowerCase().includes(needle));
    });
  }, [filter, items, query]);

  const selected = useMemo(
    () => items.find((application) => application.id === selectedId) ?? null,
    [items, selectedId],
  );

  useEffect(() => {
    if (!selected) return;
    setNotes(selected.admin_notes ?? "");
    setReviewedBy(selected.reviewed_by ?? "");
  }, [selected]);

  useEffect(() => {
    if (visible.length && !visible.some((item) => item.id === selectedId)) {
      setSelectedId(visible[0].id);
    } else if (!visible.length) {
      setSelectedId(null);
    }
  }, [selectedId, visible]);

  const updateApplication = async (status: ApplicationStatus) => {
    if (!selected || saving) return;
    setSaving(true);
    setError(null);
    try {
      const response = await fetch(`${API}/${selected.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          status,
          admin_notes: notes.trim() || null,
          reviewed_by: reviewedBy.trim() || null,
        }),
      });
      if (!response.ok) {
        const payload = await response.json().catch(() => null);
        throw new Error(payload?.detail || `Could not save (${response.status}).`);
      }
      const payload = await response.json();
      const updated = payload.application as DeveloperApplication;
      setItems((current) =>
        current.map((application) =>
          application.id === updated.id ? updated : application,
        ),
      );
    } catch (exception) {
      setError(exception instanceof Error ? exception.message : String(exception));
    } finally {
      setSaving(false);
    }
  };

  const runAiReview = async () => {
    if (!selected || analyzing) return;
    setAnalyzing(true);
    setError(null);
    try {
      const response = await fetch(`${API}/${selected.id}/ai-review`, {
        method: "POST",
      });
      if (!response.ok) {
        const payload = await response.json().catch(() => null);
        throw new Error(payload?.detail || `AI review failed (${response.status}).`);
      }
      const payload = await response.json();
      const updated = payload.application as DeveloperApplication;
      setItems((current) =>
        current.map((application) =>
          application.id === updated.id ? updated : application,
        ),
      );
    } catch (exception) {
      setError(exception instanceof Error ? exception.message : String(exception));
    } finally {
      setAnalyzing(false);
    }
  };

  if (needsLogin) return <AdminLoginGate />;

  return (
    <main className={ADMIN_PAGE_MAIN_CLASS}>
      <AdminPageHeader
        title="Applications"
        description="Review every applicant, open their materials, leave internal notes, and build the interview list."
        actions={
          <div className="flex gap-2">
            <Link
              href="/developer-application"
              target="_blank"
              className="rounded-lg border border-border px-3 py-2 text-sm text-text-secondary transition hover:text-text-primary"
            >
              Open public form
            </Link>
            <button
              type="button"
              onClick={() => void load()}
              disabled={loading}
              className="inline-flex items-center gap-2 rounded-lg border border-border px-3 py-2 text-sm text-text-secondary transition hover:text-text-primary disabled:opacity-50"
            >
              <RefreshCw size={14} className={loading ? "animate-spin" : ""} />
              Refresh
            </button>
          </div>
        }
      />

      <div className="mt-5 grid gap-3 sm:grid-cols-4">
        <Metric label="Total" value={counts.all} />
        <Metric label="Needs review" value={counts.new} tone="orange" />
        <Metric label="In review" value={counts.reviewing} tone="amber" />
        <Metric label="Interviews" value={counts.interview} tone="green" />
      </div>

      <div className="mt-5 flex flex-col gap-3 rounded-xl border border-border-soft bg-surface p-3 sm:flex-row sm:items-center sm:justify-between">
        <div className="flex flex-wrap gap-2">
          {FILTERS.map((item) => (
            <button
              key={item.id}
              type="button"
              onClick={() => setFilter(item.id)}
              className={`rounded-lg border px-3 py-1.5 text-xs font-semibold transition ${
                filter === item.id
                  ? "border-primary/40 bg-primary-soft text-primary-soft-text"
                  : "border-border bg-surface-muted text-text-secondary hover:text-text-primary"
              }`}
            >
              {item.label}
              <span className="ml-1.5 text-[10px] opacity-60">{counts[item.id]}</span>
            </button>
          ))}
        </div>
        <label className="relative block min-w-0 sm:w-64">
          <Search
            size={15}
            className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-text-muted"
          />
          <input
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            placeholder="Search name, school, GitHub…"
            className="w-full rounded-lg border border-border bg-bg py-2 pl-9 pr-3 text-sm text-text-primary outline-none placeholder:text-text-muted focus:border-primary"
          />
        </label>
      </div>

      {error ? (
        <p className="mt-4 rounded-xl border border-red-500/30 bg-red-500/10 px-4 py-3 text-sm text-red-200">
          {error}
        </p>
      ) : null}

      <div className="mt-5 grid min-h-[620px] gap-5 lg:grid-cols-[350px_minmax(0,1fr)]">
        <section className="overflow-hidden rounded-2xl border border-border bg-surface">
          <div className="flex items-center justify-between border-b border-border px-4 py-3">
            <p className="text-sm font-semibold text-text-primary">Applicant queue</p>
            <p className="text-xs text-text-muted">{visible.length} shown</p>
          </div>
          <div className="max-h-[75vh] divide-y divide-border overflow-y-auto">
            {loading && !items.length ? (
              <p className="p-5 text-sm text-text-muted">Loading applications…</p>
            ) : !visible.length ? (
              <p className="p-5 text-sm text-text-muted">
                No applicants match this view.
              </p>
            ) : (
              visible.map((application) => {
                const linkCount = [
                  application.github_url,
                  application.portfolio_url,
                  application.linkedin_url,
                  application.instagram_url,
                ].filter(Boolean).length;
                return (
                  <button
                    key={application.id}
                    type="button"
                    onClick={() => setSelectedId(application.id)}
                    className={`w-full px-4 py-3.5 text-left transition hover:bg-surface-muted ${
                      application.id === selectedId ? "bg-surface-muted" : ""
                    }`}
                  >
                    <div className="flex items-start justify-between gap-3">
                      <div className="min-w-0">
                        <p className="truncate text-sm font-semibold text-text-primary">
                          {application.full_name}
                        </p>
                        <p className="mt-0.5 truncate text-xs text-text-muted">
                          {application.school}
                        </p>
                      </div>
                      <span
                        className={`shrink-0 rounded-full border px-2 py-0.5 text-[9px] font-bold uppercase tracking-wide ${statusClass(
                          application.status,
                        )}`}
                      >
                        {application.status}
                      </span>
                    </div>
                    <div className="mt-2 flex items-center justify-between text-[11px] text-text-muted">
                      <span>{formatDate(application.created_at)}</span>
                      <span>{linkCount}/4 profiles</span>
                    </div>
                  </button>
                );
              })
            )}
          </div>
        </section>

        <section className="rounded-2xl border border-border bg-surface p-4 sm:p-6">
          {!selected ? (
            <div className="flex min-h-[420px] items-center justify-center text-sm text-text-muted">
              Select an application to review.
            </div>
          ) : (
            <div className="space-y-6">
              <div className="flex flex-col gap-4 border-b border-border pb-5 sm:flex-row sm:items-start sm:justify-between">
                <div>
                  <div className="flex flex-wrap items-center gap-2">
                    <h2 className="text-2xl font-bold tracking-tight text-text-primary">
                      {selected.full_name}
                    </h2>
                    <span
                      className={`rounded-full border px-2.5 py-1 text-[10px] font-bold uppercase ${statusClass(
                        selected.status,
                      )}`}
                    >
                      {selected.status}
                    </span>
                  </div>
                  <p className="mt-1 text-sm text-text-secondary">
                    {selected.age} years old · {selected.school}
                  </p>
                  <a
                    href={`mailto:${selected.email}`}
                    className="mt-1 inline-block text-sm text-primary-bright hover:underline"
                  >
                    {selected.email}
                  </a>
                  {selected.phone ? (
                    <a
                      href={`tel:${selected.phone}`}
                      className="ml-3 inline-block text-sm text-text-secondary hover:text-text-primary hover:underline"
                    >
                      {selected.phone}
                    </a>
                  ) : null}
                </div>
                <div className="flex gap-2">
                  <MaterialButton
                    href={selected.resume_url}
                    icon={<FileText size={15} />}
                    label="Resume"
                    disabledLabel="Resume unavailable"
                  />
                  <MaterialButton
                    href={selected.video_file_url || selected.video_url}
                    icon={<Video size={15} />}
                    label={
                      selected.video_file_url || selected.video_url
                        ? "Watch video"
                        : selected.video_upload_status === "failed"
                          ? "Upload failed"
                          : selected.video_upload_status === "pending"
                            ? "Upload pending"
                            : "No video submitted"
                    }
                    primary
                  />
                </div>
              </div>

              <div>
                <p className="mb-3 text-[11px] font-semibold uppercase tracking-[0.16em] text-text-muted">
                  Profiles & work
                </p>
                <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
                  <ProfileLink
                    href={selected.github_url}
                    label="GitHub"
                    icon={<GitBranch size={16} />}
                  />
                  <ProfileLink
                    href={selected.portfolio_url}
                    label="Portfolio"
                    icon={<ExternalLink size={16} />}
                  />
                  <ProfileLink
                    href={selected.linkedin_url}
                    label="LinkedIn"
                    icon={<UserRound size={16} />}
                  />
                  <ProfileLink
                    href={selected.instagram_url}
                    label="Instagram"
                    icon={<Camera size={16} />}
                  />
                </div>
              </div>

              <div className="rounded-xl border border-border bg-surface-muted p-4">
                <div className="flex items-center justify-between gap-3">
                  <div>
                    <p className="text-sm font-semibold text-text-primary">
                      One-minute introduction
                    </p>
                    <p className="mt-0.5 text-xs text-text-muted">
                      {selected.video_filename
                        ? `${selected.video_filename} · ${formatBytes(
                            selected.video_size_bytes,
                          )}`
                        : selected.video_url
                          ? "Public video link · applicant, experience, and why FitFo"
                          : "Optional video not submitted"}
                    </p>
                  </div>
                  {selected.video_file_url || selected.video_url ? (
                    <a
                      href={selected.video_file_url || selected.video_url || undefined}
                      target="_blank"
                      rel="noreferrer"
                      className="inline-flex items-center gap-1.5 text-sm font-semibold text-primary-bright hover:underline"
                    >
                        Open video <ExternalLink size={13} />
                    </a>
                  ) : selected.video_upload_status === "failed" ? (
                    <a
                      href={`mailto:${selected.email}?subject=${encodeURIComponent(
                        "FitFo application video",
                      )}&body=${encodeURIComponent(
                        `Hi ${selected.full_name}, your application and resume are saved, but your video file did not reach us. Please reply with a public YouTube, Loom, Google Drive, or Dropbox link if you would like us to review it.`,
                      )}`}
                      className="text-sm font-semibold text-red-300 hover:underline"
                    >
                      Request a link
                    </a>
                  ) : selected.video_upload_status === "pending" ? (
                    <span className="text-sm font-semibold text-amber-300">
                      Upload pending
                    </span>
                  ) : (
                    <span className="text-sm text-text-muted">Not submitted</span>
                  )}
                </div>
              </div>

              <div className="rounded-xl border border-violet-500/20 bg-violet-500/[0.055] p-4">
                <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
                  <div>
                    <div className="flex items-center gap-2">
                      <Sparkles size={15} className="text-violet-300" />
                      <p className="text-sm font-semibold text-text-primary">
                        AI reviewer assist
                      </p>
                      <span className="rounded-full border border-violet-400/20 px-2 py-0.5 text-[9px] font-bold uppercase tracking-wide text-violet-300">
                        Advisory only
                      </span>
                    </div>
                    <p className="mt-1 text-xs text-text-muted">
                      Evidence-based summary from the resume and submitted context.
                      Never changes applicant status.
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => void runAiReview()}
                    disabled={analyzing}
                    className="inline-flex shrink-0 items-center justify-center gap-2 rounded-lg border border-violet-400/25 bg-violet-400/10 px-3 py-2 text-xs font-semibold text-violet-200 transition hover:bg-violet-400/15 disabled:opacity-50"
                  >
                    <Sparkles size={13} className={analyzing ? "animate-pulse" : ""} />
                    {analyzing
                      ? "Analyzing…"
                      : selected.ai_summary
                        ? "Regenerate"
                        : "Analyze applicant"}
                  </button>
                </div>

                {selected.ai_summary ? (
                  <div className="mt-4 border-t border-violet-400/15 pt-4">
                    <div className="grid gap-3 sm:grid-cols-[90px_180px_1fr]">
                      <div className="rounded-lg border border-white/[0.06] bg-bg/50 p-3">
                        <p className="text-2xl font-bold text-violet-200">
                          {selected.ai_score ?? "—"}
                        </p>
                        <p className="text-[10px] uppercase tracking-wide text-text-muted">
                          Evidence score
                        </p>
                      </div>
                      <div className="rounded-lg border border-white/[0.06] bg-bg/50 p-3">
                        <p className="text-sm font-semibold capitalize text-text-primary">
                          {(selected.ai_recommendation || "Further review").replaceAll(
                            "_",
                            " ",
                          )}
                        </p>
                        <p className="mt-1 text-[10px] uppercase tracking-wide text-text-muted">
                          Suggested next step
                        </p>
                      </div>
                      <p className="rounded-lg border border-white/[0.06] bg-bg/50 p-3 text-sm leading-6 text-text-secondary">
                        {selected.ai_summary}
                      </p>
                    </div>

                    <div className="mt-3 grid gap-3 sm:grid-cols-2">
                      <AiList
                        title="Evidence & strengths"
                        items={selected.ai_strengths}
                        tone="good"
                      />
                      <AiList
                        title="Gaps & follow-ups"
                        items={selected.ai_concerns}
                        tone="neutral"
                      />
                    </div>
                    <p className="mt-3 text-[10px] text-text-muted">
                      Generated {formatDate(selected.ai_reviewed_at)}
                      {selected.ai_model ? ` · ${selected.ai_model}` : ""}. Verify
                      against the original materials before making a decision.
                    </p>
                  </div>
                ) : (
                  <p className="mt-4 rounded-lg border border-dashed border-violet-400/15 px-3 py-4 text-center text-xs text-text-muted">
                    No AI review generated yet.
                  </p>
                )}
              </div>

              <div className="rounded-xl border border-border bg-surface-muted p-4">
                <p className="text-[11px] font-semibold uppercase tracking-[0.16em] text-text-muted">
                  Internal review
                </p>
                <div className="mt-3 grid gap-3 sm:grid-cols-[180px_1fr]">
                  <label className="text-xs text-text-secondary">
                    Reviewer
                    <input
                      value={reviewedBy}
                      onChange={(event) => setReviewedBy(event.target.value)}
                      placeholder="Your name"
                      className="mt-1.5 w-full rounded-lg border border-border bg-bg px-3 py-2.5 text-sm text-text-primary outline-none focus:border-primary"
                    />
                  </label>
                  <label className="text-xs text-text-secondary">
                    Notes
                    <textarea
                      value={notes}
                      onChange={(event) => setNotes(event.target.value)}
                      placeholder="Strengths, concerns, follow-up questions…"
                      className="mt-1.5 min-h-24 w-full resize-y rounded-lg border border-border bg-bg px-3 py-2.5 text-sm leading-6 text-text-primary outline-none focus:border-primary"
                    />
                  </label>
                </div>
                {selected.reviewed_at ? (
                  <p className="mt-2 text-[11px] text-text-muted">
                    Last updated {formatDate(selected.reviewed_at)}
                    {selected.reviewed_by ? ` by ${selected.reviewed_by}` : ""}
                  </p>
                ) : null}
              </div>

              <div className="flex flex-wrap items-center gap-2 border-t border-border pt-5">
                <ReviewButton
                  label="Keep reviewing"
                  icon={<Clock3 size={15} />}
                  disabled={saving}
                  onClick={() => void updateApplication("reviewing")}
                />
                <ReviewButton
                  label="Move to interview"
                  icon={<UserRoundCheck size={15} />}
                  tone="good"
                  disabled={saving}
                  onClick={() => void updateApplication("interview")}
                />
                <ReviewButton
                  label="Reject"
                  icon={<XCircle size={15} />}
                  tone="bad"
                  disabled={saving}
                  onClick={() => void updateApplication("rejected")}
                />
                <button
                  type="button"
                  disabled={saving}
                  onClick={() => void updateApplication(selected.status)}
                  className="ml-auto inline-flex items-center gap-1.5 rounded-lg bg-primary px-3.5 py-2 text-sm font-semibold text-white transition hover:bg-primary-bright disabled:opacity-50"
                >
                  <CheckCircle2 size={15} />
                  {saving ? "Saving…" : "Save notes"}
                </button>
              </div>
            </div>
          )}
        </section>
      </div>
    </main>
  );
}

function Metric({
  label,
  value,
  tone = "neutral",
}: {
  label: string;
  value: number;
  tone?: "neutral" | "orange" | "amber" | "green";
}) {
  const color =
    tone === "orange"
      ? "text-primary-bright"
      : tone === "amber"
        ? "text-amber-300"
        : tone === "green"
          ? "text-emerald-300"
          : "text-text-primary";
  return (
    <div className="rounded-xl border border-border-soft bg-surface px-4 py-3">
      <p className={`text-2xl font-bold ${color}`}>{value}</p>
      <p className="mt-0.5 text-xs text-text-muted">{label}</p>
    </div>
  );
}

function MaterialButton({
  href,
  icon,
  label,
  disabledLabel,
  primary,
}: {
  href: string | null;
  icon: ReactNode;
  label: string;
  disabledLabel?: string;
  primary?: boolean;
}) {
  if (!href) {
    return (
      <span
        title={disabledLabel}
        className="inline-flex items-center gap-2 rounded-lg border border-border px-3 py-2 text-sm text-text-muted opacity-50"
      >
        {icon} {label}
      </span>
    );
  }
  return (
    <a
      href={href}
      target="_blank"
      rel="noreferrer"
      className={`inline-flex items-center gap-2 rounded-lg border px-3 py-2 text-sm font-semibold transition ${
        primary
          ? "border-primary bg-primary text-white hover:bg-primary-bright"
          : "border-border text-text-secondary hover:border-border-soft hover:text-text-primary"
      }`}
    >
      {icon} {label}
    </a>
  );
}

function ProfileLink({
  href,
  label,
  icon,
}: {
  href: string | null;
  label: string;
  icon: ReactNode;
}) {
  if (!href) {
    return (
      <div className="rounded-xl border border-border bg-bg/40 p-3 opacity-45">
        <div className="flex items-center gap-2 text-text-muted">
          {icon}
          <span className="text-xs font-semibold">{label}</span>
        </div>
        <p className="mt-2 text-[11px] text-text-muted">Not provided</p>
      </div>
    );
  }
  return (
    <a
      href={href}
      target="_blank"
      rel="noreferrer"
      className="group rounded-xl border border-border bg-bg/40 p-3 transition hover:border-primary/40"
    >
      <div className="flex items-center justify-between text-text-secondary group-hover:text-primary-bright">
        <div className="flex items-center gap-2">
          {icon}
          <span className="text-xs font-semibold">{label}</span>
        </div>
        <ExternalLink size={12} />
      </div>
      <p className="mt-2 truncate text-[11px] text-text-muted">{href}</p>
    </a>
  );
}

function AiList({
  title,
  items,
  tone,
}: {
  title: string;
  items: string[] | null;
  tone: "good" | "neutral";
}) {
  return (
    <div className="rounded-lg border border-white/[0.06] bg-bg/50 p-3">
      <p
        className={`text-[10px] font-semibold uppercase tracking-wide ${
          tone === "good" ? "text-emerald-300" : "text-amber-300"
        }`}
      >
        {title}
      </p>
      {items?.length ? (
        <ul className="mt-2 space-y-1.5">
          {items.map((item, index) => (
            <li
              key={`${index}-${item}`}
              className="flex gap-2 text-xs leading-5 text-text-secondary"
            >
              <span className="mt-[7px] h-1 w-1 shrink-0 rounded-full bg-current opacity-50" />
              <span>{item}</span>
            </li>
          ))}
        </ul>
      ) : (
        <p className="mt-2 text-xs text-text-muted">None returned.</p>
      )}
    </div>
  );
}

function ReviewButton({
  label,
  icon,
  onClick,
  disabled,
  tone = "neutral",
}: {
  label: string;
  icon: ReactNode;
  onClick: () => void;
  disabled?: boolean;
  tone?: "neutral" | "good" | "bad";
}) {
  const color =
    tone === "good"
      ? "border-emerald-500/35 text-emerald-300 hover:bg-emerald-500/10"
      : tone === "bad"
        ? "border-red-500/35 text-red-300 hover:bg-red-500/10"
        : "border-border text-text-secondary hover:text-text-primary";
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={disabled}
      className={`inline-flex items-center gap-1.5 rounded-lg border px-3 py-2 text-sm font-medium transition disabled:opacity-50 ${color}`}
    >
      {icon} {label}
    </button>
  );
}
