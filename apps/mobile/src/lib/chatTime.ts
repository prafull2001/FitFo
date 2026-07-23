/**
 * Timestamp shown next to a chat message.
 *
 * Messages only showed the time, which is ambiguous once a conversation spans
 * more than a day. We keep today's messages time-only (the common case, stays
 * uncluttered) and prefix older ones with a date so it's always clear when a
 * message was sent:
 *   - today:            "3:45 PM"
 *   - yesterday:        "Yesterday, 3:45 PM"
 *   - earlier this year "Jul 22, 3:45 PM"
 *   - a previous year:  "Jul 22, 2025, 3:45 PM"
 */
export function formatChatTimestamp(value: string | null): string {
  if (!value) return "";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "";

  const time = date.toLocaleTimeString([], {
    hour: "numeric",
    minute: "2-digit",
  });

  const now = new Date();
  const startOfDay = (d: Date) =>
    new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();
  const dayDiff = Math.round(
    (startOfDay(now) - startOfDay(date)) / 86_400_000,
  );

  if (dayDiff === 0) return time;
  if (dayDiff === 1) return `Yesterday, ${time}`;

  const dateLabel = date.toLocaleDateString([], {
    month: "short",
    day: "numeric",
    ...(date.getFullYear() === now.getFullYear() ? {} : { year: "numeric" }),
  });
  return `${dateLabel}, ${time}`;
}
