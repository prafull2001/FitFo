/** Discord-style grouping: consecutive messages from the same author within a window. */
export const MESSAGE_GROUP_WINDOW_MS = 7 * 60 * 1000;

export type MessageGroupAuthor = {
  id: string;
  created_at: string | null;
};

export function shouldStartMessageGroup(
  previous: MessageGroupAuthor | null | undefined,
  current: MessageGroupAuthor,
  windowMs = MESSAGE_GROUP_WINDOW_MS,
): boolean {
  if (!previous) return true;
  if (previous.id !== current.id) return true;

  const prevTime = previous.created_at ? new Date(previous.created_at).getTime() : NaN;
  const currTime = current.created_at ? new Date(current.created_at).getTime() : NaN;
  if (!Number.isFinite(prevTime) || !Number.isFinite(currTime)) return true;

  return currTime - prevTime > windowMs;
}

export function replyPreviewText(content: string, maxLength = 120): string {
  const normalized = content.replace(/\s+/g, " ").trim();
  if (normalized.length <= maxLength) return normalized;
  return `${normalized.slice(0, maxLength - 1)}…`;
}
