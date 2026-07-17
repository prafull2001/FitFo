/** Coach playbook — personal welcome is sent automatically in chat. */

export const PERSONAL_WELCOME_HEADLINE = "New clients get personalized welcome drafts";

export const PERSONAL_WELCOME_NOTE =
  "When someone joins, they get a personal welcome in chat — no copy/paste needed.";

const NEW_CLIENT_WINDOW_MS = 14 * 86400000;

export function clientFirstName(client: {
  preferred_name?: string | null;
  name?: string | null;
}): string {
  const raw = (client.preferred_name || client.name || "").trim();
  if (!raw) return "bro";
  const parts = raw.split(/\s+/).filter(Boolean);
  const first = parts[0] || "bro";
  // Avoid drafts like "Yo Fitfo" for placeholder names ("Fitfo User").
  if (/^(fitfo|test|client|user|athlete)$/i.test(first) && parts[1]) {
    return parts[1];
  }
  if (/^(fitfo|test|client|user|athlete)$/i.test(first)) {
    return "bro";
  }
  return first;
}

export function buildPersonalWelcomeMessage(firstName?: string | null): string {
  const name = (firstName || "bro").trim() || "bro";
  return `Welcome ${name}. We're hyped to have you in here. Fill out the intake, and we'll get you moving this week.`;
}

export function isClientNeedingWelcome(client: { created_at?: string | null; coach_welcome_sent_at?: string | null }): boolean {
  if (client.coach_welcome_sent_at) return false;
  if (!client.created_at) return false;
  const created = new Date(client.created_at).getTime();
  if (!Number.isFinite(created)) return false;
  return Date.now() - created < NEW_CLIENT_WINDOW_MS;
}

function normalizePersonName(raw?: string | null): string {
  return (raw || "").trim().toLowerCase().replace(/\s+/g, " ");
}

export function clientDedupeKey(client: {
  id: string;
  profile_id?: string | null;
  email?: string | null;
  phone?: string | null;
  preferred_name?: string | null;
  name?: string | null;
}): string {
  const profileId = client.profile_id?.trim();
  if (profileId) return `profile:${profileId}`;
  const email = client.email?.trim().toLowerCase();
  if (email) return `email:${email}`;
  const phone = client.phone?.trim();
  if (phone) return `phone:${phone}`;
  const personName = normalizePersonName(client.preferred_name || client.name);
  if (personName) return `name:${personName}`;
  return `id:${client.id}`;
}

/** Collapse duplicate roster rows (e.g. Jacob + Nuno 2:1) for welcome UI. */
export function dedupeWelcomeClients<T extends {
  id: string;
  profile_id?: string | null;
  email?: string | null;
  phone?: string | null;
  preferred_name?: string | null;
  name?: string | null;
  coach_welcome_sent_at?: string | null;
}>(clients: T[]): T[] {
  const byKey = new Map<string, T>();
  for (const client of clients) {
    const key = clientDedupeKey(client);
    const prev = byKey.get(key);
    if (!prev) {
      byKey.set(key, client);
      continue;
    }
    const welcomed = prev.coach_welcome_sent_at || client.coach_welcome_sent_at;
    byKey.set(key, welcomed ? { ...prev, coach_welcome_sent_at: welcomed } : prev);
  }
  return Array.from(byKey.values());
}

type ClientIdentity = {
  id: string;
  profile_id?: string | null;
  email?: string | null;
  phone?: string | null;
  preferred_name?: string | null;
  name?: string | null;
};

/** Match any roster row that shares identity with the given client snapshot. */
export function findRosterClientMatch<T extends ClientIdentity>(
  clients: T[],
  identity: ClientIdentity,
): T | undefined {
  const direct = clients.find((client) => client.id === identity.id);
  if (direct) return direct;
  const key = clientDedupeKey(identity);
  return clients.find((client) => clientDedupeKey(client) === key);
}

/** Mark welcomed on all roster rows that share identity with sent client ids. */
export function applyWelcomeSentToClients<T extends {
  id: string;
  profile_id?: string | null;
  email?: string | null;
  phone?: string | null;
  preferred_name?: string | null;
  name?: string | null;
  coach_welcome_sent_at?: string | null;
}>(
  clients: T[],
  sentClientIds: string[],
  sentAt = new Date().toISOString(),
): T[] {
  if (sentClientIds.length === 0) return clients;
  const touchedKeys = new Set<string>();
  for (const id of sentClientIds) {
    const row = clients.find((client) => client.id === id);
    touchedKeys.add(row ? clientDedupeKey(row) : `id:${id}`);
  }
  return clients.map((client) => {
    if (client.coach_welcome_sent_at) return client;
    if (touchedKeys.has(clientDedupeKey(client)) || sentClientIds.includes(client.id)) {
      return { ...client, coach_welcome_sent_at: sentAt };
    }
    return client;
  });
}

/** One-line status for coaches while auto-welcome is in flight. */
export function formatWelcomePendingLabel(
  clients: { preferred_name?: string | null; name?: string | null }[],
): string {
  const names = [...new Set(clients.map((client) => clientFirstName(client)))];
  if (names.length === 1) return `Welcoming ${names[0]} in chat…`;
  if (names.length === 2) return `Welcoming ${names[0]} and ${names[1]} in chat…`;
  return `Welcoming ${names.length} new clients in chat…`;
}
