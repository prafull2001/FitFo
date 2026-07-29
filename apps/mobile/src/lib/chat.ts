/**
 * Mobile client for the /chat endpoint.
 *
 * Same shape as the web client, but mobile sends a structured `workout`
 * snapshot of the user's current/queued session so the in-app coach can
 * answer questions about THIS workout (e.g. "what's my next set?",
 * "should I bump bench?") without needing to retrieve a chunk for every
 * fact.
 */

import { coerceCoachAnswerText, formatApiDetail } from "./formatApiDetail";

const API_BASE = process.env.EXPO_PUBLIC_API_URL || "http://localhost:8000";

export type ChatRole = "user" | "assistant";

export interface ChatTurn {
  role: ChatRole;
  content: string;
}

export interface ChatCitation {
  index: number;
  chunk_id: string;
  source_url: string;
  snippet: string;
}

export interface RetrievedChunk {
  chunk_id: string;
  source_id: string;
  source_url: string;
  chunk_text: string;
  chunk_type: string | null;
  exercise: string[];
  muscle_group: string[];
  equipment: string[];
  goal: string[];
  similarity: number;
}

export interface WorkoutLoggedSetContext {
  set_number: number;
  weight?: string | null;
  weight_unit?: "lb" | "kg" | null;
  reps?: string | null;
  duration_sec?: number | null;
  rir?: string | null;
  notes?: string | null;
  completed?: boolean | null;
  skipped?: boolean | null;
}

export interface WorkoutRecentCompletedSetContext {
  exercise_name: string;
  set_number: number;
  summary: string;
}

export interface WorkoutExerciseContext {
  name: string;
  sets?: number | null;
  reps?: number | null;
  duration_sec?: number | null;
  rest_sec?: number | null;
  notes?: string | null;
  /** Completed sets within this lift (coach sees lift-level progress). */
  sets_completed?: number | null;
  /** Per-set log for this lift (weight, reps, RIR, notes). */
  logged_sets?: WorkoutLoggedSetContext[] | null;
}

export interface WorkoutContext {
  title?: string | null;
  description?: string | null;
  workout_type?: string | null;
  muscle_groups?: string[] | null;
  equipment?: string[] | null;
  exercises?: WorkoutExerciseContext[] | null;
  /** Millis since epoch when this training session began (same as active session identity). */
  session_started_at_ms?: number | null;
  elapsed_sec?: number | null;
  timer_paused?: boolean | null;
  completed_set_count?: number | null;
  total_set_count?: number | null;
  /** 1-based exercise index within this workout session. */
  current_exercise_index?: number | null;
  /** Exercise the athlete is treating as primary focus (expanded or next incomplete work). */
  current_exercise_name?: string | null;
  /** 1-based set within the focus exercise (selected row, else next incomplete set). */
  current_set_number?: number | null;
  current_set_target_summary?: string | null;
  /** Typed weight/reps while logging (not necessarily marked complete yet). */
  current_set_logged_summary?: string | null;
  /** Most recently completed set (weight/reps) for progression cues. */
  last_completed_set_summary?: string | null;
  /** Last two completed sets in session order (most recent last). */
  recent_completed_sets?: WorkoutRecentCompletedSetContext[] | null;
  /** Compact string of the last two completed sets for the coach prompt. */
  last_2_completed_sets_summary?: string | null;
  /** True when the athlete still has an incomplete set on the focus lift. */
  has_pending_set_on_focus_exercise?: boolean | null;
  /** True when every planned set in the session is logged or skipped. */
  workout_complete?: boolean | null;
  /** Deterministic next-set target derived from logged sets (e.g. "170 lb x 5 reps"). */
  suggested_next_set_summary?: string | null;
  /** Saved/template workout id when the session originated from the library (optional). */
  source_workout_id?: string | null;
  /** Import/job id when the session came from TikTok ingest (optional). */
  source_job_id?: string | null;
  /** Original shared link for this workout (TikTok, Instagram, etc.); drives coach “reference” taps. */
  source_url?: string | null;
}

export interface ChatRequestBody {
  message: string;
  history?: ChatTurn[];
  creator_id?: string;
  muscle_groups?: string[];
  goals?: string[];
  workout?: WorkoutContext | null;
  top_k?: number;
}

export interface ChatResponse {
  answer: string;
  /** Maps to `[N]` in `answer`; use `snippet`/`source_url` for reference UI. */
  citations: ChatCitation[];
  retrieval: RetrievedChunk[];
  model: string;
}

export class ChatApiError extends Error {
  status: number;
  constructor(status: number, message: string) {
    const safe =
      typeof message === "string" && message.trim() && message !== "[object Object]"
        ? message.trim()
        : `HTTP ${status}`;
    super(safe);
    this.name = "ChatApiError";
    this.status = status;
  }
}

/** Client-side ceiling so the coach UI can't sit on "One sec…" forever. */
const CHAT_REQUEST_TIMEOUT_MS = 45_000;

export async function sendChatMessage(
  body: ChatRequestBody,
  accessToken?: string | null,
): Promise<ChatResponse> {
  const controller = new AbortController();
  const timeoutId = setTimeout(() => controller.abort(), CHAT_REQUEST_TIMEOUT_MS);

  // Drop empty / invalid turns so FastAPI history validation doesn't 422.
  const history = (body.history ?? [])
    .map((turn) => ({
      role: turn.role,
      content: (turn.content || "").trim(),
    }))
    .filter(
      (turn) =>
        (turn.role === "user" || turn.role === "assistant") &&
        turn.content.length > 0,
    )
    .slice(-20);

  try {
    const res = await fetch(`${API_BASE}/chat`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        ...(accessToken ? { Authorization: `Bearer ${accessToken}` } : {}),
      },
      body: JSON.stringify({ ...body, history }),
      signal: controller.signal,
    });
    if (!res.ok) {
      const raw = await res.text().catch(() => "");
      let message = `HTTP ${res.status}`;
      try {
        const parsed = JSON.parse(raw) as { detail?: unknown };
        message = formatApiDetail(parsed.detail, message);
      } catch {
        if (raw) message = raw;
      }
      throw new ChatApiError(res.status, message);
    }
    const payload = (await res.json()) as Partial<ChatResponse>;
    const answer = coerceCoachAnswerText(payload.answer).trim();
    if (!answer) {
      throw new ChatApiError(502, "Coach returned an empty reply. Try again.");
    }
    return {
      answer,
      citations: Array.isArray(payload.citations) ? payload.citations : [],
      retrieval: Array.isArray(payload.retrieval) ? payload.retrieval : [],
      model: typeof payload.model === "string" ? payload.model : "",
    };
  } catch (exc) {
    if (
      exc instanceof Error &&
      (exc.name === "AbortError" || /aborted/i.test(exc.message))
    ) {
      throw new ChatApiError(
        504,
        "Coach is taking too long. Try again in a moment.",
      );
    }
    throw exc;
  } finally {
    clearTimeout(timeoutId);
  }
}
