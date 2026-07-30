function parseMessageDate(value: string | null): Date | null {
  if (!value) return null;
  const d = new Date(value);
  return Number.isNaN(d.getTime()) ? null : d;
}

function isSameCalendarDay(a: Date, b: Date): boolean {
  return (
    a.getFullYear() === b.getFullYear() &&
    a.getMonth() === b.getMonth() &&
    a.getDate() === b.getDate()
  );
}

export function formatMessageTime(value: string | null): string {
  const d = parseMessageDate(value);
  if (!d) return "";
  const time = d.toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });
  const today = new Date();
  if (isSameCalendarDay(d, today)) return time;
  const date = d.toLocaleDateString([], {
    month: "short",
    day: "numeric",
    ...(d.getFullYear() !== today.getFullYear() ? { year: "numeric" as const } : {}),
  });
  return `${date} · ${time}`;
}

export function formatMessageDayDivider(value: string | null): string {
  const d = parseMessageDate(value);
  if (!d) return "";
  const today = new Date();
  const yesterday = new Date(today);
  yesterday.setDate(today.getDate() - 1);
  if (isSameCalendarDay(d, today)) return "Today";
  if (isSameCalendarDay(d, yesterday)) return "Yesterday";
  return d.toLocaleDateString([], {
    weekday: "long",
    month: "short",
    day: "numeric",
    ...(d.getFullYear() !== today.getFullYear() ? { year: "numeric" as const } : {}),
  });
}

export function messageDayKey(value: string | null): string {
  const d = parseMessageDate(value);
  if (!d) return "";
  return d.toDateString();
}

export function isChatVideoAttachment(
  attachment: { url: string; content_type?: string },
  messageType?: string,
): boolean {
  return (
    messageType === "video" ||
    (attachment.content_type?.startsWith("video/") ?? false) ||
    /\.(mp4|mov|m4v)(\?|$)/i.test(attachment.url)
  );
}

export function isChatImageAttachment(
  attachment: { url: string; content_type?: string },
  messageType?: string,
): boolean {
  return (
    messageType === "image" ||
    (attachment.content_type?.startsWith("image/") ?? false) ||
    /\.(jpe?g|png|webp|gif|heic|heif)(\?|$)/i.test(attachment.url)
  );
}

/** Voice notes — coach messages synthesized in their cloned voice. */
export function isChatAudioAttachment(
  attachment: { url: string; content_type?: string },
  messageType?: string,
): boolean {
  return (
    messageType === "audio" ||
    (attachment.content_type?.startsWith("audio/") ?? false) ||
    /\.(mp3|m4a|wav|ogg|webm)(\?|$)/i.test(attachment.url)
  );
}

/** Inbox / request preview when the latest client message may be photo-only. */
export function chatMessageListPreview(
  message: {
    content?: string | null;
    message_type?: string | null;
    attachments?: Array<{ url: string; content_type?: string }> | null;
  } | null | undefined,
  maxLen = 240,
): string | null {
  if (!message) return null;
  const text = message.content?.trim() ?? "";
  if (text) return text.slice(0, maxLen);
  const attachments = message.attachments ?? [];
  if (attachments.length === 0) return null;
  const first = attachments[0];
  if (isChatVideoAttachment(first, message.message_type ?? undefined)) {
    return "Sent a video";
  }
  if (isChatAudioAttachment(first, message.message_type ?? undefined)) {
    return "Sent a voice note";
  }
  if (isChatImageAttachment(first, message.message_type ?? undefined)) {
    return "Sent a photo";
  }
  return "Sent an attachment";
}
