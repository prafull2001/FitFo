/**
 * Client labels sometimes get seeded with a raw phone (presale/waitlist when
 * the lead never typed a name). Treat those as missing so the UI doesn't show
 * "9568737064" as a person.
 */

export function isPhoneLikeLabel(raw: string | null | undefined): boolean {
  const value = (raw || "").trim();
  if (!value) return false;
  const digits = value.replace(/\D/g, "");
  if (digits.length < 7 || digits.length > 15) return false;
  // Mostly digits / phone punctuation — not a real name.
  const compact = value.replace(/[\s().+\-]/g, "");
  return /^\d+$/.test(compact) && digits.length / value.replace(/\s/g, "").length >= 0.7;
}

export function formatPhoneLabel(raw: string | null | undefined): string | null {
  const digits = (raw || "").replace(/\D/g, "");
  if (digits.length === 10) {
    return `(${digits.slice(0, 3)}) ${digits.slice(3, 6)}-${digits.slice(6)}`;
  }
  if (digits.length === 11 && digits.startsWith("1")) {
    return `+1 (${digits.slice(1, 4)}) ${digits.slice(4, 7)}-${digits.slice(7)}`;
  }
  return null;
}

function emailLabel(email: string | null | undefined): string | null {
  const value = (email || "").trim();
  if (!value || !value.includes("@")) return null;
  const local = value.split("@")[0]?.trim() || "";
  if (!local || isPhoneLikeLabel(local)) return value;
  // "john.doe" → "john doe" for a slightly friendlier label
  if (/^[a-z0-9._+-]+$/i.test(local) && local.length <= 40) {
    return local.replace(/[._+]+/g, " ");
  }
  return value;
}

export function normalizeClientDisplayName(input: {
  preferred_name?: string | null;
  name?: string | null;
  email?: string | null;
  phone?: string | null;
  fallback?: string;
}): string {
  const fallback = input.fallback?.trim() || "Client";
  for (const candidate of [input.preferred_name, input.name]) {
    const value = (candidate || "").trim();
    if (value && !isPhoneLikeLabel(value)) return value;
  }
  const fromEmail = emailLabel(input.email);
  if (fromEmail) return fromEmail;
  // Don't use phone as a display name — it's available on the client profile.
  return fallback;
}
