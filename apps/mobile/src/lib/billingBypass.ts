import type { UserProfile } from "../types";

/**
 * Client-side billing bypass allowlist.
 *
 * This is for team / founder QA accounts only. Production bypass should still
 * be configured on the API with FITFO_PRO_BYPASS_* so protected backend routes
 * agree with the client.
 */
const bypassUserIds = process.env.EXPO_PUBLIC_BILLING_BYPASS_USER_IDS ?? "";
const bypassEmails = process.env.EXPO_PUBLIC_BILLING_BYPASS_EMAILS ?? "";
const bypassPhones = process.env.EXPO_PUBLIC_BILLING_BYPASS_PHONES ?? "";

function envList(rawValue: string): string[] {
  const raw = rawValue.trim();
  if (!raw) {
    return [];
  }
  return raw
    .replace(/\r/g, ",")
    .replace(/\n/g, ",")
    .replace(/;/g, ",")
    .split(",")
    .map((part) => part.trim())
    .filter(Boolean);
}

function phoneVariants(value: string | null | undefined): Set<string> {
  const digits = (value ?? "").replace(/\D/g, "");
  const variants = new Set<string>();
  if (!digits) {
    return variants;
  }
  variants.add(digits);
  if (digits.length === 10) {
    variants.add(`1${digits}`);
  }
  if (digits.length === 11 && digits.startsWith("1")) {
    variants.add(digits.slice(1));
  }
  return variants;
}

export function hasBillingBypassForUser(profile: UserProfile | null): boolean {
  if (!profile) {
    return false;
  }

  const userId = profile.id.trim();
  if (userId && envList(bypassUserIds).includes(userId)) {
    return true;
  }

  const email = profile.email?.trim().toLowerCase();
  if (
    email &&
    envList(bypassEmails)
      .map((value) => value.toLowerCase())
      .includes(email)
  ) {
    return true;
  }

  const profilePhones = phoneVariants(profile.phone);
  if (!profilePhones.size) {
    return false;
  }

  return envList(bypassPhones).some((phone) => {
    for (const variant of phoneVariants(phone)) {
      if (profilePhones.has(variant)) {
        return true;
      }
    }
    return false;
  });
}
