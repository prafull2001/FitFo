import type { ClientDeepDive, CoachRoomChatMessage, CohortClient } from "./coachingApi";
import { buildClientIntakeSummary } from "./clientIntakeDisplay";

export type ClientQuestionTopic = {
  id: string;
  label: string;
  hint: string;
};

export type ClientMessageHighlight = {
  id: string;
  body: string;
  created_at: string | null;
  topics: ClientQuestionTopic[];
};

const TOPIC_RULES: { id: string; label: string; hint: string; re: RegExp }[] = [
  {
    id: "program",
    label: "Training plan",
    hint: "Wants to know when they can start training or what's programmed.",
    re: /\b(program|plan|ready|get started|workout|week\s*\d|session)\b/i,
  },
  {
    id: "nutrition",
    label: "Meal plan / nutrition",
    hint: "Asking about macros, meal plan, or diet guidance.",
    re: /\b(meal plan|meal|nutrition|macro|calorie|diet|food plan|protein|eating)\b/i,
  },
  {
    id: "checkin",
    label: "Check-in",
    hint: "Weekly check-in, progress update, or how they're feeling.",
    re: /\b(check[\s-]?in|weigh[\s-]?in|progress photo|how did the week)\b/i,
  },
  {
    id: "pain",
    label: "Pain / injury",
    hint: "Mentioning pain, injury, or exercise limitations.",
    re: /\b(pain|hurt|injur|sore|limit|can't do|cannot do)\b/i,
  },
  {
    id: "billing",
    label: "Billing / access",
    hint: "Payment, subscription, or app access question.",
    re: /\b(pay|payment|charge|subscription|billing|access code|login)\b/i,
  },
];

export function topicsForMessageText(text: string): ClientQuestionTopic[] {
  const hits: ClientQuestionTopic[] = [];
  for (const rule of TOPIC_RULES) {
    if (rule.re.test(text)) {
      hits.push({ id: rule.id, label: rule.label, hint: rule.hint });
    }
  }
  return hits;
}

export function analyzeClientMessages(
  messages: CoachRoomChatMessage[],
  meId: string,
): { highlights: ClientMessageHighlight[]; topics: ClientQuestionTopic[] } {
  const fromClient = messages.filter(
    (m) => m.author.id !== meId && !m.author.is_coach,
  );
  const recent = fromClient.slice(-6).reverse();
  const highlights: ClientMessageHighlight[] = recent.map((m) => ({
    id: m.id,
    body: m.content?.trim() || "",
    created_at: m.created_at ?? null,
    topics: topicsForMessageText(m.content || ""),
  }));

  const seen = new Set<string>();
  const topics: ClientQuestionTopic[] = [];
  for (const msg of recent) {
    for (const topic of topicsForMessageText(msg.content || "")) {
      if (seen.has(topic.id)) continue;
      seen.add(topic.id);
      topics.push(topic);
    }
  }

  return { highlights, topics };
}

export type ClientPlanStatus = {
  headline: string;
  detail: string;
  tone: "ok" | "warn" | "muted";
};

export function deriveClientPlanStatus(deep: ClientDeepDive | null): ClientPlanStatus {
  const program = deep?.program;
  if (!program) {
    return {
      headline: "No program assigned",
      detail: "Build or approve a program in Programs.",
      tone: "warn",
    };
  }

  const weeks = Array.isArray(program.weeks) ? program.weeks : [];
  const unlocked = weeks.filter((week) => {
    const w = week as { status?: string; workouts?: unknown[] };
    if (w.status === "locked") return false;
    return (w.workouts?.length ?? 0) > 0 || w.status === "generated";
  }).length;

  if (weeks.length === 0) {
    return {
      headline: "Program shell only",
      detail: "Program record exists but has no weeks yet.",
      tone: "warn",
    };
  }

  if (unlocked === 0) {
    return {
      headline: "Not generated yet",
      detail: "Week 0 is locked — client may need a check-in or your approval.",
      tone: "warn",
    };
  }

  const name = typeof program.name === "string" && program.name.trim() ? program.name.trim() : "Program";
  return {
    headline: name,
    detail: `${unlocked} of ${weeks.length} week${weeks.length === 1 ? "" : "s"} unlocked for training`,
    tone: "ok",
  };
}

export function deriveNutritionStatus(deep: ClientDeepDive | null): string | null {
  const intake = deep?.intake;
  const extra = intake?.extra;
  const support =
    (typeof extra?.nutrition_support === "string" && extra.nutrition_support.trim()) ||
    (typeof extra?.nutrition_approach === "string" && extra.nutrition_approach.trim()) ||
    null;
  if (support) return support.replace(/_/g, " ");
  const approach =
    typeof deep?.program?.nutrition_approach === "string"
      ? deep.program.nutrition_approach.trim()
      : null;
  return approach ? approach.replace(/_/g, " ") : null;
}

export function formatHeightInches(value: string | number | null | undefined): string | null {
  if (value == null || String(value).trim() === "") return null;
  const n = Number(value);
  if (!Number.isFinite(n)) return String(value).trim();
  if (n <= 0) return null;
  const inches = Math.round(n);
  return `${Math.floor(inches / 12)}'${inches % 12}"`;
}

function statAge(deep: ClientDeepDive | null): string | null {
  const bodyData = deep?.intake?.extra?.body_data;
  const fromIntake = bodyData?.age;
  if (fromIntake != null && String(fromIntake).trim()) return String(fromIntake).trim();
  const fromMobile = deep?.mobile?.onboarding?.age;
  if (typeof fromMobile === "number" && Number.isFinite(fromMobile)) return String(fromMobile);
  return null;
}

function statHeight(deep: ClientDeepDive | null): string | null {
  const bodyData = deep?.intake?.extra?.body_data;
  return (
    formatHeightInches(bodyData?.height_inches) ??
    formatHeightInches(deep?.mobile?.onboarding?.height_inches)
  );
}

export function buildDirectMessageProfileSummary(
  deep: ClientDeepDive | null,
  cohort: CohortClient | null,
) {
  const intake = deep?.intake ?? null;
  const mobile = deep?.mobile ?? null;
  const summary = buildClientIntakeSummary(intake, mobile, deep?.weight);
  const client = deep?.client ?? null;

  const weightToday = cohort?.weight_today?.weight_lbs ?? null;

  return {
    age: statAge(deep),
    height: statHeight(deep),
    weight: weightToday != null ? `${Math.round(weightToday)} lb` : summary.currentBodyweight,
    summary,
    displayName:
      cohort?.preferred_name?.trim() ||
      cohort?.name?.trim() ||
      (typeof client?.preferred_name === "string" ? client.preferred_name : null) ||
      (typeof client?.name === "string" ? client.name : null) ||
      "Client",
    email: cohort?.email?.trim() || null,
    phone: cohort?.phone?.trim() || null,
    status: cohort?.status?.replace(/_/g, " ") || null,
    tier: cohort?.tier?.replace(/_/g, " ") || null,
    workoutsThisWeek: cohort?.workouts_this_week ?? null,
    lastActivityAt: cohort?.last_activity_at ?? null,
    weightToday: cohort?.weight_today?.weight_lbs ?? null,
    adherencePct: cohort?.adherence?.workout_adherence_pct ?? null,
  };
}

export function fmtMessageTime(iso: string | null): string {
  if (!iso) return "";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "";
  return d.toLocaleString(undefined, {
    month: "short",
    day: "numeric",
    hour: "numeric",
    minute: "2-digit",
  });
}
