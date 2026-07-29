import type { CohortClient } from "@/lib/coachingApi";
import { formatIntakeGoal } from "@/lib/clientIntakeDisplay";
import { normalizeClientDisplayName } from "@/lib/clientDisplayName";

import { DASHBOARD } from "./dashboardTheme";
import { clientHealth } from "./health";
import { waitingOnYou } from "./inboxStatus";

/** Neutral avatar background from the redesign (no fabricated per-client colors). */
export const AVATAR_BG = "#2a2a30";

const MS_MINUTE = 60_000;
const MS_HOUR = MS_MINUTE * 60;
const MS_DAY = MS_HOUR * 24;

export function clientDisplayName(
  c: Pick<CohortClient, "preferred_name" | "name"> &
    Partial<Pick<CohortClient, "email" | "phone" | "username">>,
): string {
  return normalizeClientDisplayName(c);
}

export function clientInitials(
  c: Pick<CohortClient, "preferred_name" | "name"> &
    Partial<Pick<CohortClient, "email" | "phone" | "username">>,
): string {
  const name = clientDisplayName(c);
  const parts = name.split(/\s+/).filter(Boolean);
  if (parts.length >= 2) return `${parts[0]![0]}${parts[1]![0]}`.toUpperCase();
  return (name.slice(0, 2) || "?").toUpperCase();
}

/** "2d ago" / "5m ago" / em dash when unknown. */
export function relativeAgo(iso: string | null | undefined): string {
  if (!iso) return "—";
  const then = new Date(iso).getTime();
  if (!Number.isFinite(then)) return "—";
  const diff = Date.now() - then;
  if (diff < MS_MINUTE) return "just now";
  if (diff < MS_HOUR) return `${Math.round(diff / MS_MINUTE)}m ago`;
  if (diff < MS_DAY) return `${Math.round(diff / MS_HOUR)}h ago`;
  return `${Math.round(diff / MS_DAY)}d ago`;
}

/** Read a numeric field off a client record without coercing missing values. */
function readNumber(c: CohortClient, keys: string[]): number | null {
  const record = c as unknown as Record<string, unknown>;
  for (const key of keys) {
    const value = record[key];
    if (typeof value === "number" && Number.isFinite(value)) return value;
  }
  return null;
}

/** Read a real string field off a client record without faking a value. */
function readString(c: CohortClient, keys: string[]): string | null {
  const record = c as unknown as Record<string, unknown>;
  for (const key of keys) {
    const value = record[key];
    if (typeof value === "string" && value.trim() && value.trim() !== "—") {
      return value.trim();
    }
  }
  return null;
}

/** Client goal, only when the roster payload actually carries one. */
export function goalLabel(c: CohortClient): string {
  const raw = readString(c, [
    "goal_statement",
    "primary_goal",
    "goal",
    "goal_summary",
  ]);
  if (!raw) return "—";
  return formatIntakeGoal(raw) ?? raw.replace(/[_-]+/g, " ").replace(/\b\w/g, (ch) => ch.toUpperCase());
}

/** Program · week, only when present on the payload. */
export function planWeekLabel(c: CohortClient): string {
  return readString(c, ["program_name", "program", "plan_name"]) ?? "—";
}

function latestCheckInIso(c: CohortClient): string | null {
  const checkins = c.weekly_check_ins ?? [];
  const latest = checkins[0];
  if (!latest) return null;
  const raw =
    (typeof latest.submitted_at === "string" && latest.submitted_at) ||
    (typeof latest.week_start_date === "string" && latest.week_start_date) ||
    (typeof latest.week_start === "string" && latest.week_start) ||
    null;
  return raw || null;
}

export interface CheckInStatus {
  label: string;
  color: string;
}

/** Check-in recency derived from the client's weekly check-ins. */
export function checkInStatus(c: CohortClient): CheckInStatus {
  const iso = latestCheckInIso(c);
  if (!iso) return { label: "—", color: DASHBOARD.textMuted };
  const then = new Date(iso).getTime();
  if (!Number.isFinite(then)) return { label: "—", color: DASHBOARD.textMuted };
  const days = Math.floor((Date.now() - then) / MS_DAY);
  if (days <= 1) return { label: "Done", color: DASHBOARD.green };
  if (days <= 6) return { label: relativeAgo(iso), color: DASHBOARD.textSecondary };
  return { label: "Overdue", color: DASHBOARD.red };
}

function readNutritionMacros(c: CohortClient): { calories: number | null; protein_g: number | null } {
  const record = c as unknown as Record<string, unknown>;
  for (const key of ["nutrition_targets", "nutrition_target", "diet_targets", "diet", "nutrition"]) {
    const nested = record[key];
    if (!nested || typeof nested !== "object") continue;
    const obj = nested as Record<string, unknown>;
    const targets =
      obj.targets && typeof obj.targets === "object"
        ? (obj.targets as Record<string, unknown>)
        : obj;
    const calories = typeof targets.calories === "number" ? targets.calories : null;
    const protein_g = typeof targets.protein_g === "number" ? targets.protein_g : null;
    if (calories != null || protein_g != null) return { calories, protein_g };
  }
  return { calories: null, protein_g: null };
}

/** Daily nutrition target summary when present on the roster payload. */
export function nutritionTargetLabel(c: CohortClient): string {
  const preformatted = readString(c, ["nutrition_target", "nutrition_summary", "nutrition"]);
  if (preformatted) return preformatted;

  const nested = readNutritionMacros(c);
  const calories =
    readNumber(c, ["target_calories", "nutrition_calories", "calories"]) ?? nested.calories;
  const protein =
    readNumber(c, ["target_protein_g", "nutrition_protein_g", "protein_g"]) ?? nested.protein_g;

  if (calories == null && protein == null) return "—";

  const parts: string[] = [];
  if (calories != null) parts.push(`${Math.round(calories).toLocaleString()} kcal`);
  if (protein != null) parts.push(`${Math.round(protein)}g P`);
  return parts.length > 0 ? parts.join(" · ") : "—";
}

/** Injuries / restrictions summary from real review flags. */
export function injuriesLabel(c: CohortClient): { label: string; color: string } {
  const injury = c.review_flags.find((f) => /injur|pain|restrict/i.test(f.flag_kind));
  if (injury) {
    return { label: injury.flag_reason?.trim() || "Flagged", color: DASHBOARD.red };
  }
  return { label: "None reported", color: DASHBOARD.textSecondary };
}

/** Billing status from launch billing, when present. */
export function billingLabel(c: CohortClient): { label: string; color: string } {
  const status = c.launch_billing?.status;
  if (!status) return { label: "—", color: DASHBOARD.textSecondary };
  if (status === "lapsed") return { label: "Payment failed", color: DASHBOARD.red };
  if (status === "active" || status === "paid") {
    return { label: "Active · paid", color: DASHBOARD.green };
  }
  return { label: status.replace(/_/g, " "), color: DASHBOARD.textSecondary };
}

export type NextActionKind =
  | "billing"
  | "message"
  | "flag"
  | "nudge"
  | "intake"
  | "code"
  | "resume"
  | "none";

export interface NextAction {
  label: string;
  kind: NextActionKind;
  /** true when the action is a real to-do (drives accent colour). */
  active: boolean;
}

/**
 * Suggested next action for a client, mirroring the attention-queue priority
 * (billing → message → flag → at-risk nudge → onboarding intake).
 */
export function nextAction(c: CohortClient): NextAction {
  if (c.launch_billing?.status === "lapsed") {
    return { label: "Review billing", kind: "billing", active: true };
  }
  if (waitingOnYou(c)) {
    return { label: "Reply", kind: "message", active: true };
  }
  if (c.review_flags.length > 0) {
    return { label: "Review", kind: "flag", active: true };
  }
  const health = clientHealth(c).key;
  if (health === "code_sent") {
    return { label: "Awaiting unlock", kind: "code", active: false };
  }
  if (health === "pending") {
    return { label: "Send access code", kind: "code", active: true };
  }
  if (health === "at_risk" || health === "needs_attention") {
    return { label: "Send nudge", kind: "nudge", active: true };
  }
  if (health === "new") {
    return { label: "View profile", kind: "intake", active: false };
  }
  if (health === "paused") {
    return { label: "Resume", kind: "resume", active: false };
  }
  return { label: "—", kind: "none", active: false };
}

/** Workouts logged this week, or em dash when there is nothing to show. */
export function workoutsLabel(c: CohortClient): string {
  const n = c.workouts_this_week;
  return n != null && n > 0 ? String(n) : "—";
}
