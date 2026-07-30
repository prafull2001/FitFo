type FastApiValidationError = {
  type?: string;
  loc?: (string | number)[];
  msg?: string;
  input?: unknown;
};

/** Turn a FastAPI error body into human-readable copy (never "[object Object]"). */
export function parseFastApiDetail(body: string, fallback: string): string {
  const trimmed = body.trim();
  if (!trimmed) {
    return fallback;
  }

  try {
    const parsed = JSON.parse(trimmed) as { detail?: unknown; message?: unknown };
    const detail = parsed.detail ?? parsed.message;

    if (typeof detail === "string" && detail.trim()) {
      return detail;
    }

    if (Array.isArray(detail)) {
      const messages = detail
        .map((item) => {
          if (typeof item === "string" && item.trim()) {
            return item;
          }
          if (item && typeof item === "object" && "msg" in item) {
            const issue = item as FastApiValidationError;
            const loc = Array.isArray(issue.loc)
              ? issue.loc.filter((part) => part !== "body" && part !== "query").join(".")
              : "";
            const msg = issue.msg?.trim() || "Invalid value";
            return loc ? `${loc}: ${msg}` : msg;
          }
          return "";
        })
        .filter(Boolean);
      if (messages.length) {
        return messages.join("; ");
      }
    }

    if (detail && typeof detail === "object" && "msg" in detail) {
      const msg = (detail as FastApiValidationError).msg?.trim();
      if (msg) {
        return msg;
      }
    }
  } catch {
    if (trimmed.length <= 300) {
      return trimmed;
    }
  }

  return fallback;
}
