export type LiveCalendarLinkInput = {
  startsAt: string | Date;
  title: string;
  details?: string | null;
  location?: string | null;
  uidSeed?: string;
  /** Default 1 hour when no end time is provided. */
  durationMs?: number;
};

export type LiveCalendarLinks = {
  appleHref: string;
  googleHref: string;
  icsText: string;
};

const DEFAULT_DURATION_MS = 60 * 60 * 1000;

/** UTC stamp for calendar links / ICS: 20260721T193000Z. */
export function toCalendarStamp(d: Date): string {
  return d.toISOString().replace(/[-:]/g, "").replace(/\.\d{3}Z$/, "Z");
}

/** Escape free text for an ICS field (RFC 5545). */
export function escapeIcsText(v: string): string {
  return v
    .replace(/\\/g, "\\\\")
    .replace(/;/g, "\\;")
    .replace(/,/g, "\\,")
    .replace(/\r?\n/g, "\\n");
}

export function parseUpcomingLiveStart(
  startsAt: string | Date | null | undefined,
): Date | null {
  if (!startsAt) return null;
  const start = startsAt instanceof Date ? startsAt : new Date(startsAt);
  if (Number.isNaN(start.getTime())) return null;
  if (start.getTime() < Date.now()) return null;
  return start;
}

export function buildLiveCalendarLinks(
  input: LiveCalendarLinkInput,
): LiveCalendarLinks | null {
  const start = parseUpcomingLiveStart(input.startsAt);
  if (!start) return null;

  const end = new Date(start.getTime() + (input.durationMs ?? DEFAULT_DURATION_MS));
  const startStamp = toCalendarStamp(start);
  const endStamp = toCalendarStamp(end);
  const title = input.title.trim() || "FitFo live call";
  const details = (input.details || "").trim();
  const location = (input.location || "").trim();
  const uidSeed = (input.uidSeed || "live").trim() || "live";

  const google = new URL("https://calendar.google.com/calendar/render");
  google.searchParams.set("action", "TEMPLATE");
  google.searchParams.set("text", title);
  google.searchParams.set("dates", `${startStamp}/${endStamp}`);
  if (details) google.searchParams.set("details", details);
  if (location) google.searchParams.set("location", location);

  const icsText = [
    "BEGIN:VCALENDAR",
    "VERSION:2.0",
    "PRODID:-//FitFo//Live//EN",
    "CALSCALE:GREGORIAN",
    "METHOD:PUBLISH",
    "BEGIN:VEVENT",
    `UID:${startStamp}-${uidSeed}@fitfo.app`,
    `DTSTAMP:${toCalendarStamp(new Date())}`,
    `DTSTART:${startStamp}`,
    `DTEND:${endStamp}`,
    `SUMMARY:${escapeIcsText(title)}`,
    details ? `DESCRIPTION:${escapeIcsText(details)}` : null,
    location ? `LOCATION:${escapeIcsText(location)}` : null,
    "END:VEVENT",
    "END:VCALENDAR",
  ]
    .filter(Boolean)
    .join("\r\n");

  return {
    appleHref: `data:text/calendar;charset=utf-8,${encodeURIComponent(icsText)}`,
    googleHref: google.toString(),
    icsText,
  };
}

export function liveCalendarPromptStorageKey(seed: string): string {
  return `fitfo-live-cal-prompt:${seed}`;
}

export function hasSeenLiveCalendarPrompt(seed: string): boolean {
  if (typeof window === "undefined") return true;
  try {
    return window.sessionStorage.getItem(liveCalendarPromptStorageKey(seed)) === "1";
  } catch {
    return false;
  }
}

export function markLiveCalendarPromptSeen(seed: string): void {
  if (typeof window === "undefined") return;
  try {
    window.sessionStorage.setItem(liveCalendarPromptStorageKey(seed), "1");
  } catch {
    /* ignore */
  }
}
