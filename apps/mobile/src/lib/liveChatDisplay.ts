const UUID_RE =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Never show raw profile ids in live chat — API should resolve names, this is a safety net. */
export function liveChatAuthorLabel(message: {
  display_name?: string | null;
  sender_role?: string | null;
}): string {
  const stored = (message.display_name || "").trim();
  if (stored && !UUID_RE.test(stored)) return stored;
  return message.sender_role === "coach" ? "Coach" : "Member";
}
