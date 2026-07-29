/**
 * FastAPI `detail` can be a string, a validation-error array, or a structured
 * object. Never pass the raw value into `Error` / React text — arrays of
 * objects stringify as "[object Object]".
 */
export function formatApiDetail(detail: unknown, fallback: string): string {
  if (typeof detail === "string") {
    const trimmed = detail.trim();
    return trimmed || fallback;
  }

  if (Array.isArray(detail)) {
    const parts = detail
      .map((entry) => {
        if (typeof entry === "string" && entry.trim()) return entry.trim();
        if (!entry || typeof entry !== "object") return null;
        const msg = (entry as { msg?: unknown }).msg;
        return typeof msg === "string" && msg.trim() ? msg.trim() : null;
      })
      .filter((value): value is string => Boolean(value));
    if (parts.length > 0) return parts.slice(0, 3).join(". ");
  }

  if (detail && typeof detail === "object") {
    const record = detail as Record<string, unknown>;
    for (const key of ["message", "msg", "detail", "error"] as const) {
      const value = record[key];
      if (typeof value === "string" && value.trim()) return value.trim();
    }
  }

  return fallback;
}

/** Coerce coach/LLM answer payloads into display text. */
export function coerceCoachAnswerText(answer: unknown): string {
  if (typeof answer === "string") return answer;
  if (answer == null) return "";
  if (typeof answer === "number" || typeof answer === "boolean") {
    return String(answer);
  }
  if (typeof answer === "object") {
    const record = answer as Record<string, unknown>;
    for (const key of ["text", "answer", "content", "message"] as const) {
      const value = record[key];
      if (typeof value === "string") return value;
    }
  }
  return "";
}
