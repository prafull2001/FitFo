export interface CoachSummary {
  id: string;
  name: string | null;
  email: string | null;
  handle: string | null;
  brand_name: string | null;
  active: boolean | null;
  /** When false, coach is a test coach — hidden from mobile Discover. */
  listed_in_discover?: boolean | null;
  created_at: string | null;
  has_password: boolean;
}

/** Test coaches stay active for Hub login but are omitted from Discover. */
export function isTestCoach(c: Pick<CoachSummary, "listed_in_discover">): boolean {
  return c.listed_in_discover === false;
}

export interface CoachDetailCoach extends CoachSummary {
  has_passcode: boolean;
  bio: string | null;
  pitch: string | null;
  photo_url: string | null;
  timezone: string | null;
  onboarded_at: string | null;
  password_set_at: string | null;
  founder_price_cents: number | null;
  steady_price_cents: number | null;
  cohort_cap: number | null;
  one_on_one_capacity: number | null;
  one_on_one_price_cents: number | null;
  is_accepting_one_on_one: boolean | null;
}

export interface CoachOnboarding {
  coach_id: string;
  primary_platform: string | null;
  other_platforms: string[];
  audience_size: string | null;
  audience_asks: string | null;
  specialties: string[];
  experience_level: string | null;
  who_you_help: string | null;
  coaching_style: string | null;
  offer_goal: string | null;
  offer_level: string | null;
  offer_length_weeks: number | null;
  offer_days_per_week: number | null;
  offer_is_paid: boolean | null;
  offer_price_cents: number | null;
  testimonials?: string[] | null;
  primary_result?: string | null;
  one_line_promise?: string | null;
  ideal_client?: string | null;
  best_for?: string[] | null;
  not_best_for?: string[] | null;
  program_name?: string | null;
  program_description?: string | null;
  main_goal?: string | null;
  program_experience_level?: string | null;
  training_days_per_week?: number | null;
  equipment?: string | null;
  workout_length?: string | null;
  split_type?: string | null;
  body_focus?: string[] | null;
  first_program_id?: string | null;
  personalization_enabled?: boolean | null;
  personalization_inputs?: string[] | null;
  allowed_substitutions?: string[] | null;
  progression_style?: string | null;
  check_in_type?: string | null;
  weekly_check_in_questions?: string[] | null;
  client_questions_enabled?: boolean | null;
  broadcasts_enabled?: boolean | null;
  fit_check_config?: Record<string, unknown> | null;
  offer_type?: string | null;
  free_sample_workout_enabled?: boolean | null;
  cta_text?: string | null;
  publish_status?: string | null;
  raw: Record<string, unknown>;
  created_at: string | null;
  updated_at: string | null;
}

export interface CoachStats {
  clients_total: number;
  clients_active: number;
  clients_waitlist: number;
  clients_paused: number;
  clients_cancelled: number;
  programs_count: number;
}

export interface CoachDetail {
  coach: CoachDetailCoach;
  onboarding: CoachOnboarding | null;
  stats: CoachStats;
}

export const COACHES_API_BASE = "/api/admin/coaching/coaches";

export async function coachAdminApi<T>(path: string, init?: RequestInit): Promise<T> {
  const res = await fetch(path, {
    ...init,
    headers: { "Content-Type": "application/json", ...init?.headers },
  });
  const text = await res.text();
  if (!res.ok) {
    let msg = `HTTP ${res.status}`;
    try {
      msg = JSON.parse(text).detail || msg;
    } catch {
      if (text) msg = text;
    }
    throw new Error(msg);
  }
  return (text ? JSON.parse(text) : null) as T;
}

export async function uploadCoachAdminAvatar(
  coachId: string,
  file: File,
): Promise<CoachDetailCoach> {
  const form = new FormData();
  form.append("file", file);
  const res = await fetch(`${COACHES_API_BASE}/${coachId}/avatar`, {
    method: "POST",
    body: form,
  });
  const text = await res.text();
  if (!res.ok) {
    let msg = `HTTP ${res.status}`;
    try {
      msg = JSON.parse(text).detail || msg;
    } catch {
      if (text) msg = text;
    }
    throw new Error(msg);
  }
  return JSON.parse(text) as CoachDetailCoach;
}

export function coachInitials(c: Pick<CoachSummary, "name" | "email" | "handle">): string {
  const source = c.name?.trim() || c.email?.trim() || c.handle?.trim() || "?";
  const parts = source.split(/\s+/).filter(Boolean);
  if (parts.length >= 2) {
    return `${parts[0][0]}${parts[1][0]}`.toUpperCase();
  }
  return source.slice(0, 2).toUpperCase();
}

export function CoachDetailPanel({ detail }: { detail: CoachDetail }) {
  const c = detail.coach;
  const ob = detail.onboarding;
  const stats = detail.stats;

  return (
    <div className="grid gap-5 lg:grid-cols-3">
      <section className="rounded-xl border border-border-soft bg-surface p-5">
        <h3 className="text-xs font-bold uppercase tracking-[0.2em] text-primary">Profile</h3>
        <dl className="mt-4 space-y-3 text-sm">
          <DetailField label="ID" value={c.id} mono />
          <DetailField label="Name" value={c.name} />
          <DetailField label="Email" value={c.email} />
          <DetailField label="Handle" value={c.handle ? `@${c.handle}` : null} />
          <DetailField label="Brand" value={c.brand_name} />
          <DetailField label="Photo" value={c.photo_url ? "Set" : null} />
          <DetailField label="Timezone" value={c.timezone} />
          <DetailField label="Bio" value={c.bio} />
          <DetailField label="Pitch" value={c.pitch} />
          <DetailField label="Created" value={formatDateTime(c.created_at)} />
          <DetailField label="Onboarded" value={formatDateTime(c.onboarded_at)} />
          <DetailField label="Password set" value={formatDateTime(c.password_set_at)} />
          <DetailField
            label="Dashboard password"
            value={c.has_password ? "Set" : "Not set"}
          />
          <DetailField label="Passcode" value={c.has_passcode ? "Set" : "Not set"} />
          <DetailField
            label="Status"
            value={c.active ? "Active" : "Inactive"}
            badge={
              c.active
                ? "border-emerald-500/30 bg-emerald-500/15 text-emerald-400"
                : "border-border-soft bg-surface-muted text-text-muted"
            }
          />
          <DetailField
            label="Test coach"
            value={isTestCoach(c) ? "Yes — hidden from Discover" : "No — shown in Discover"}
            badge={
              isTestCoach(c)
                ? "border-amber-500/30 bg-amber-500/15 text-amber-300"
                : "border-border-soft bg-surface-muted text-text-muted"
            }
          />
        </dl>
      </section>

      <section className="rounded-xl border border-border-soft bg-surface p-5">
        <h3 className="text-xs font-bold uppercase tracking-[0.2em] text-primary">Business</h3>
        <dl className="mt-4 space-y-3 text-sm">
          <DetailField label="Founder price" value={formatCents(c.founder_price_cents)} />
          <DetailField label="Steady price" value={formatCents(c.steady_price_cents)} />
          <DetailField label="Cohort cap" value={formatNumber(c.cohort_cap)} />
          <DetailField label="1:1 capacity" value={formatNumber(c.one_on_one_capacity)} />
          <DetailField label="1:1 price" value={formatCents(c.one_on_one_price_cents)} />
          <DetailField
            label="Accepting 1:1"
            value={
              c.is_accepting_one_on_one == null
                ? null
                : c.is_accepting_one_on_one
                  ? "Yes"
                  : "No"
            }
          />
        </dl>

        <h3 className="mt-6 text-xs font-bold uppercase tracking-[0.2em] text-primary">Stats</h3>
        <dl className="mt-4 space-y-3 text-sm">
          <DetailField label="Total clients" value={String(stats.clients_total)} />
          <DetailField label="Active clients" value={String(stats.clients_active)} />
          <DetailField label="Waitlist" value={String(stats.clients_waitlist)} />
          <DetailField label="Paused" value={String(stats.clients_paused)} />
          <DetailField label="Cancelled" value={String(stats.clients_cancelled)} />
          <DetailField label="Programs" value={String(stats.programs_count)} />
        </dl>
      </section>

      <section className="rounded-xl border border-border-soft bg-surface p-5">
        <h3 className="text-xs font-bold uppercase tracking-[0.2em] text-primary">Onboarding</h3>
        {ob ? (
          <dl className="mt-4 space-y-3 text-sm">
            <DetailField label="One-line promise" value={ob.one_line_promise ?? ob.who_you_help} />
            <DetailField label="Ideal client" value={ob.ideal_client} />
            <DetailField label="Primary result" value={ob.primary_result} />
            <DetailField label="Best for" value={listJoin(ob.best_for ?? [])} />
            <DetailField label="Not best for" value={listJoin(ob.not_best_for ?? [])} />
            <DetailField label="Specialties" value={listJoin(ob.specialties)} />
            <DetailField label="Program name" value={ob.program_name} />
            <DetailField label="Main goal" value={ob.main_goal ?? ob.offer_goal} />
            <DetailField label="Experience" value={ob.program_experience_level ?? ob.offer_level} />
            <DetailField
              label="Program length"
              value={
                ob.offer_length_weeks != null ? `${ob.offer_length_weeks} weeks` : null
              }
            />
            <DetailField
              label="Days per week"
              value={
                (ob.training_days_per_week ?? ob.offer_days_per_week) != null
                  ? String(ob.training_days_per_week ?? ob.offer_days_per_week)
                  : null
              }
            />
            <DetailField label="Equipment" value={ob.equipment} />
            <DetailField label="Split" value={ob.split_type} />
            <DetailField label="Check-ins" value={ob.check_in_type} />
            <DetailField label="Offer type" value={ob.offer_type} />
            <DetailField label="Publish status" value={ob.publish_status} />
            <DetailField label="Audience size" value={ob.audience_size} />
            <DetailField
              label="Paid offer"
              value={ob.offer_is_paid == null ? null : ob.offer_is_paid ? "Yes" : "No"}
            />
            <DetailField label="Offer price" value={formatCents(ob.offer_price_cents)} />
            <DetailField label="Saved" value={formatDateTime(ob.updated_at)} />
          </dl>
        ) : (
          <p className="mt-4 text-sm text-text-muted">No onboarding answers yet.</p>
        )}
      </section>
    </div>
  );
}

function DetailField({
  label,
  value,
  mono = false,
  badge,
}: {
  label: string;
  value: string | null | undefined;
  mono?: boolean;
  badge?: string;
}) {
  return (
    <div className="flex items-start justify-between gap-3">
      <dt className="shrink-0 text-text-muted">{label}</dt>
      {badge && value ? (
        <dd>
          <span
            className={`inline-flex rounded-full border px-2 py-0.5 text-[10px] font-bold uppercase tracking-[0.12em] ${badge}`}
          >
            {value}
          </span>
        </dd>
      ) : (
        <dd
          className={`min-w-0 break-words text-right ${mono ? "font-mono text-xs" : ""} ${
            value ? "text-text-primary" : "text-text-muted"
          }`}
        >
          {value || "—"}
        </dd>
      )}
    </div>
  );
}

function formatDateTime(iso: string | null | undefined): string {
  if (!iso) return "—";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return d.toLocaleString("en-US", {
    month: "short",
    day: "numeric",
    year: "numeric",
    hour: "numeric",
    minute: "2-digit",
  });
}

function formatCents(cents: number | null | undefined): string {
  if (cents == null) return "—";
  return new Intl.NumberFormat("en-US", {
    style: "currency",
    currency: "USD",
  }).format(cents / 100);
}

function formatNumber(value: number | null | undefined): string {
  if (value == null) return "—";
  return String(value);
}

function listJoin(items: string[] | null | undefined): string | null {
  if (!items?.length) return null;
  return items.join(", ");
}

function formatPlatformHandles(
  raw: Record<string, unknown> | null | undefined,
): string | null {
  const handles = raw?.platform_handles;
  if (!handles || typeof handles !== "object" || Array.isArray(handles)) return null;

  const lines = Object.entries(handles as Record<string, string>)
    .filter(([, handle]) => handle?.trim())
    .map(([platform, handle]) => {
      const label =
        platform === "instagram"
          ? "Instagram"
          : platform === "tiktok"
            ? "TikTok"
            : platform === "youtube"
              ? "YouTube"
              : "Other";
      const value =
        platform === "other" ? handle.trim() : `@${handle.trim().replace(/^@/, "")}`;
      return `${label}: ${value}`;
    });

  return lines.length ? lines.join(" · ") : null;
}
