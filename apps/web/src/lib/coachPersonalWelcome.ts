/** Coach playbook — personal welcome is sent automatically in chat. */

export const PERSONAL_WELCOME_HEADLINE = "New clients get welcomed automatically";

export const PERSONAL_WELCOME_NOTE =
  "When someone joins, they get a personal welcome in chat — no copy/paste needed.";

const NEW_CLIENT_WINDOW_MS = 14 * 86400000;

export function clientFirstName(client: {
  preferred_name?: string | null;
  name?: string | null;
}): string {
  const raw = (client.preferred_name || client.name || "").trim();
  if (!raw) return "bro";
  return raw.split(/\s+/)[0] || "bro";
}

export function buildPersonalWelcomeMessage(firstName?: string | null): string {
  const name = (firstName || "bro").trim() || "bro";
  return `Welcome ${name}. We're hyped to have you in here. Fill out the intake, post your starting point, and we'll get you moving this week.`;
}

export function isClientNeedingWelcome(client: { created_at?: string | null; coach_welcome_sent_at?: string | null }): boolean {
  if (client.coach_welcome_sent_at) return false;
  if (!client.created_at) return false;
  const created = new Date(client.created_at).getTime();
  if (!Number.isFinite(created)) return false;
  return Date.now() - created < NEW_CLIENT_WINDOW_MS;
}
