import AsyncStorage from "@react-native-async-storage/async-storage";

import { getApiBaseUrl, request } from "./api";

export interface RestCoachTipCoach {
  id: string;
  name: string;
  handle: string | null;
  avatar_url?: string | null;
  community_name?: string | null;
}

export interface RestCoachTipPayload {
  tip: string;
  coach: RestCoachTipCoach;
  checkout_url: string;
  cta_label: string;
  date: string;
}

const CACHE_PREFIX = "fitfo:rest_coach_tip:";

function cacheKey(args: {
  profileId?: string | null;
  restSeed?: string | null;
  date: string;
}): string {
  const user = (args.profileId || "anon").trim();
  const seed = (args.restSeed || "default").trim();
  return `${CACHE_PREFIX}${args.date}:${user}:${seed}`;
}

function todayEt(): string {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: "America/New_York",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(new Date());
}

export async function fetchRestCoachTip(args?: {
  profileId?: string | null;
  restSeed?: string | null;
}): Promise<RestCoachTipPayload | null> {
  const date = todayEt();
  const key = cacheKey({ profileId: args?.profileId, restSeed: args?.restSeed, date });
  try {
    const cached = await AsyncStorage.getItem(key);
    if (cached) {
      const parsed = JSON.parse(cached) as RestCoachTipPayload;
      if (parsed?.tip && parsed?.checkout_url) {
        return parsed;
      }
    }
  } catch {
    // ignore cache read errors
  }

  const params = new URLSearchParams();
  if (args?.profileId) {
    params.set("profile_id", args.profileId);
  }
  if (args?.restSeed) {
    params.set("rest_seed", args.restSeed);
  }
  const qs = params.toString();
  const path = `/coaching/rest-tip${qs ? `?${qs}` : ""}`;

  try {
    const res = await request<{ tip: RestCoachTipPayload | null }>(path);
    const tip = res?.tip;
    if (!tip?.tip || !tip.checkout_url) {
      return null;
    }
    await AsyncStorage.setItem(key, JSON.stringify(tip)).catch(() => undefined);
    return tip;
  } catch {
    return null;
  }
}

export function absolutizeRestTipAvatar(url: string | null | undefined): string | null {
  if (!url?.trim()) {
    return null;
  }
  if (/^https?:\/\//i.test(url)) {
    return url;
  }
  return `${getApiBaseUrl().replace(/\/$/, "")}${url.startsWith("/") ? url : `/${url}`}`;
}
