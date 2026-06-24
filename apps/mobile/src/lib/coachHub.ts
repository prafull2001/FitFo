/**
 * Presentation helpers for the Coach Hub cards. Pure functions so the badge /
 * countdown logic can be unit-tested without rendering.
 */

import type { CoachingHubLive } from "./api";

export function checkInBadgeLabel(checkIn: {
  submittedThisWeek: boolean;
  daysLeft: number | null;
}): string {
  if (checkIn.submittedThisWeek) {
    return "Submitted";
  }
  const days = checkIn.daysLeft;
  if (days == null) {
    return "Due this week";
  }
  if (days <= 1) {
    return "Due today";
  }
  return `Due in ${days} days`;
}

/** "Thu 8:00 PM" style short label for a scheduled live. */
export function formatLiveTime(iso?: string | null): string | null {
  if (!iso) {
    return null;
  }
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) {
    return null;
  }
  try {
    return new Intl.DateTimeFormat(undefined, {
      weekday: "short",
      hour: "numeric",
      minute: "2-digit",
    }).format(date);
  } catch {
    return date.toLocaleString();
  }
}

export function liveBadgeLabel(live: Pick<CoachingHubLive, "status" | "scheduledStartAt">): string {
  switch (live.status) {
    case "live":
      return "Live now";
    case "replay":
      return "Replay available";
    case "scheduled": {
      const when = formatLiveTime(live.scheduledStartAt);
      return when ? `Next: ${when}` : "Upcoming live";
    }
    default:
      return "No live scheduled";
  }
}
