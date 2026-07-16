import AsyncStorage from "@react-native-async-storage/async-storage";

import { posthog } from "./posthog";

const STORAGE_KEY = "@fitfo/signup-attribution:v1";
const JOIN_CREATOR_HANDLE_KEY_PREFIX = "@fitfo:signup-creator-handle:";

export type SignupAttribution = {
  referral_code?: string | null;
  signup_creator_id?: string | null;
  creator_handle?: string | null;
  source_link?: string | null;
  utm_source?: string | null;
  utm_campaign?: string | null;
  utm_medium?: string | null;
  captured_at?: string | null;
};

function clean(value: string | null | undefined): string | null {
  const trimmed = (value ?? "").trim();
  return trimmed.length > 0 ? trimmed : null;
}

function mergeAttribution(
  current: SignupAttribution,
  patch: SignupAttribution,
): SignupAttribution {
  const next: SignupAttribution = { ...current };
  for (const [key, value] of Object.entries(patch) as Array<
    [keyof SignupAttribution, SignupAttribution[keyof SignupAttribution]]
  >) {
    if (value != null && String(value).trim().length > 0) {
      next[key] = value;
    }
  }
  if (!next.captured_at) {
    next.captured_at = new Date().toISOString();
  }
  return next;
}

async function readStoredAttribution(): Promise<SignupAttribution> {
  try {
    const raw = await AsyncStorage.getItem(STORAGE_KEY);
    if (!raw) {
      return {};
    }
    const parsed = JSON.parse(raw) as SignupAttribution;
    return typeof parsed === "object" && parsed ? parsed : {};
  } catch {
    return {};
  }
}

async function writeStoredAttribution(next: SignupAttribution): Promise<void> {
  await AsyncStorage.setItem(STORAGE_KEY, JSON.stringify(next));
}

/** Parse creator / campaign params from a universal link or deep link. */
export function parseSignupAttributionFromUrl(
  url: string | null | undefined,
): SignupAttribution | null {
  const raw = clean(url ?? "");
  if (!raw) {
    return null;
  }

  let parsed: URL;
  try {
    parsed = new URL(raw.includes("://") ? raw : `https://${raw}`);
  } catch {
    return null;
  }

  const patch: SignupAttribution = {
    source_link: raw,
    utm_source: clean(parsed.searchParams.get("utm_source")),
    utm_campaign: clean(parsed.searchParams.get("utm_campaign")),
    utm_medium: clean(parsed.searchParams.get("utm_medium")),
    signup_creator_id: clean(parsed.searchParams.get("coach_id")),
    creator_handle: clean(parsed.searchParams.get("handle")),
  };

  const inviteMatch = parsed.pathname.match(/\/i\/([^/?#]+)/i);
  if (inviteMatch?.[1]) {
    patch.referral_code = decodeURIComponent(inviteMatch[1]);
  }

  const handleMatch = parsed.pathname.match(/^\/@?([^/?#]+)/);
  if (!patch.creator_handle && handleMatch?.[1]) {
    const segment = handleMatch[1].toLowerCase();
    if (
      segment &&
      !["app", "launch", "coaching", "admin", "privacy", "terms", "i"].includes(
        segment,
      )
    ) {
      patch.creator_handle = segment.replace(/^@/, "");
    }
  }

  const hasValue = Object.entries(patch).some(
    ([key, value]) => key !== "source_link" && value != null,
  );
  return hasValue || patch.source_link ? patch : null;
}

/** Persist attribution until the account is created. */
export async function captureSignupAttributionFromUrl(
  url: string | null | undefined,
): Promise<void> {
  const parsed = parseSignupAttributionFromUrl(url);
  if (!parsed) {
    return;
  }
  const current = await readStoredAttribution();
  await writeStoredAttribution(mergeAttribution(current, parsed));
}

export async function mergePendingSignupAttribution(
  patch: SignupAttribution,
): Promise<void> {
  const current = await readStoredAttribution();
  await writeStoredAttribution(mergeAttribution(current, patch));
}

function personPropertiesFromAttribution(
  attribution: SignupAttribution,
): Record<string, string> {
  const props: Record<string, string> = {};
  if (attribution.referral_code) props.referral_code = attribution.referral_code;
  if (attribution.signup_creator_id) {
    props.signup_creator_id = attribution.signup_creator_id;
  }
  if (attribution.creator_handle) props.creator_handle = attribution.creator_handle;
  if (attribution.source_link) props.source_link = attribution.source_link;
  if (attribution.utm_source) props.utm_source = attribution.utm_source;
  if (attribution.utm_campaign) props.utm_campaign = attribution.utm_campaign;
  if (attribution.utm_medium) props.utm_medium = attribution.utm_medium;
  return props;
}

/** Keep the creator handle around for the post-join coaching-plans nudge. */
export async function persistJoinCreatorHandle(
  userId: string,
  handle: string | null | undefined,
): Promise<void> {
  const trimmedUserId = userId.trim();
  const trimmedHandle = clean(handle ?? undefined);
  if (!trimmedUserId || !trimmedHandle) {
    return;
  }
  await AsyncStorage.setItem(
    `${JOIN_CREATOR_HANDLE_KEY_PREFIX}${trimmedUserId}`,
    trimmedHandle,
  );
}

export async function readJoinCreatorHandle(userId: string): Promise<string | null> {
  const trimmedUserId = userId.trim();
  if (!trimmedUserId) {
    return null;
  }
  try {
    const raw = await AsyncStorage.getItem(
      `${JOIN_CREATOR_HANDLE_KEY_PREFIX}${trimmedUserId}`,
    );
    return clean(raw ?? undefined);
  } catch {
    return null;
  }
}

/** Attach stored attribution to the PostHog person on signup. */
export async function applySignupAttributionToPostHog(
  userId: string,
  options?: { referralCode?: string | null },
): Promise<void> {
  const stored = await readStoredAttribution();
  const merged = mergeAttribution(stored, {
    referral_code: clean(options?.referralCode ?? undefined),
  });
  const personProps = personPropertiesFromAttribution(merged);
  if (merged.creator_handle) {
    await persistJoinCreatorHandle(userId, merged.creator_handle);
  }
  if (Object.keys(personProps).length === 0) {
    return;
  }

  posthog.identify(userId, {
    $set_once: personProps,
  });
  posthog.capture("signup_attribution_applied", personProps);
  await AsyncStorage.removeItem(STORAGE_KEY);
}

export function trackFirstCreatorSelected(
  userId: string,
  properties: {
    coachId?: string | null;
    handle?: string | null;
    source?: string | null;
  },
) {
  const coachId = clean(properties.coachId ?? undefined);
  const handle = clean(properties.handle ?? undefined);
  const source = clean(properties.source ?? undefined) ?? "unknown";

  posthog.capture("first_creator_selected", {
    coach_id: coachId ?? undefined,
    handle: handle ?? undefined,
    source,
  });

  const setOnce: Record<string, string> = {};
  if (coachId) setOnce.first_creator_selected = coachId;
  if (handle) setOnce.first_creator_handle = handle;
  if (coachId) setOnce.signup_creator_id = coachId;

  if (Object.keys(setOnce).length > 0) {
    posthog.identify(userId, { $set_once: setOnce });
  }
}
