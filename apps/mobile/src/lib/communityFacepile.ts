import type { ImageSourcePropType } from "react-native";

import type { CreatorWorkoutCatalog } from "./creatorWorkouts";
import { isDuoCommunityCreator, resolveDuoAvatarUrls } from "./creatorWorkouts";

const WEB_BASE_URL = (process.env.EXPO_PUBLIC_WEB_URL || "https://fitfo.app").replace(
  /\/+$/,
  "",
);

const LOCAL_AVATAR_BY_PATH_SUFFIX: Record<string, ImageSourcePropType> = {
  "/assets/team/nuno1.jpeg": require("../../assets/team/nuno.png"),
  "/assets/team/jacob1.jpeg": require("../../assets/team/jacob.jpg"),
  "/assets/team/nirv.png": require("../../assets/team/nirv.png"),
};

/** Curated member-style photos so communities feel populated before live API avatars exist. */
const MEMBER_AVATAR_POOL = [
  `${WEB_BASE_URL}/assets/team/justin.jpeg`,
  `${WEB_BASE_URL}/assets/team/jesse.jpg`,
  `${WEB_BASE_URL}/assets/team/suraj.jpg`,
  `${WEB_BASE_URL}/assets/team/nirv.png`,
  `${WEB_BASE_URL}/assets/team/justin.jpg`,
] as const;

function absolutizePublicAssetUrl(url: string | null | undefined): string {
  const trimmed = (url ?? "").trim();
  if (!trimmed) {
    return "";
  }
  if (/^https?:\/\//i.test(trimmed)) {
    return trimmed;
  }
  const path = trimmed.startsWith("/") ? trimmed : `/${trimmed}`;
  return `${WEB_BASE_URL}${path}`;
}

function normalizeAvatarKey(url: string): string {
  const trimmed = url.trim().toLowerCase();
  const suffix = trimmed.includes("/assets/team/")
    ? trimmed.slice(trimmed.indexOf("/assets/team/"))
    : trimmed;
  return suffix;
}

function hashString(value: string): number {
  let hash = 0;
  for (let index = 0; index < value.length; index += 1) {
    hash = (hash * 31 + value.charCodeAt(index)) >>> 0;
  }
  return hash;
}

export function resolveCommunityAvatarSource(url: string): ImageSourcePropType {
  const suffix = url.includes("/assets/team/")
    ? url.slice(url.indexOf("/assets/team/"))
    : url;
  return LOCAL_AVATAR_BY_PATH_SUFFIX[suffix] ?? { uri: url };
}

export function buildCoachAvatarUrls(creator: CreatorWorkoutCatalog): string[] {
  const urls: string[] = [];
  const seen = new Set<string>();

  const pushUrl = (raw: string | null | undefined) => {
    const resolved = absolutizePublicAssetUrl(raw);
    if (!resolved) {
      return;
    }
    const key = normalizeAvatarKey(resolved);
    if (seen.has(key)) {
      return;
    }
    seen.add(key);
    urls.push(resolved);
  };

  const communityLabel =
    creator.communityName?.trim() ||
    creator.name?.trim() ||
    "";

  const resolvedDuo = resolveDuoAvatarUrls({
    apiUrls: creator.duoAvatarUrls,
    communityName: communityLabel,
    avatarUrl: creator.avatarUrl,
    handle: creator.handle,
  });

  const sourceUrls =
    resolvedDuo ??
    (creator.duoAvatarUrls?.length ? creator.duoAvatarUrls : null);

  if (sourceUrls?.length) {
    for (const url of sourceUrls) {
      pushUrl(url);
      if (urls.length >= 2) {
        break;
      }
    }
  }

  if (urls.length === 0) {
    pushUrl(creator.avatarUrl);
  }

  if (urls.length === 1 && isDuoCommunityCreator(creator)) {
    const fallbackDuo = resolveDuoAvatarUrls({
      apiUrls: null,
      communityName: communityLabel,
      avatarUrl: creator.avatarUrl,
      handle: creator.handle,
    });
    for (const url of fallbackDuo ?? []) {
      pushUrl(url);
      if (urls.length >= 2) {
        break;
      }
    }
  }

  return urls.slice(0, 2);
}

export function buildMemberFacepileUrls(
  creator: CreatorWorkoutCatalog,
  maxVisible = 4,
): string[] {
  const coachKeys = new Set(
    buildCoachAvatarUrls(creator).map((url) => normalizeAvatarKey(url)),
  );
  const urls: string[] = [];
  const seen = new Set<string>();

  const pushUrl = (raw: string | null | undefined) => {
    const resolved = absolutizePublicAssetUrl(raw);
    if (!resolved) {
      return;
    }
    const key = normalizeAvatarKey(resolved);
    if (seen.has(key) || coachKeys.has(key)) {
      return;
    }
    seen.add(key);
    urls.push(resolved);
  };

  for (const raw of creator.memberAvatarUrls ?? []) {
    pushUrl(raw);
    if (urls.length >= maxVisible) {
      return urls.slice(0, maxVisible);
    }
  }

  const seed = hashString(creator.id || creator.communityName || creator.name);
  let poolIndex = seed % MEMBER_AVATAR_POOL.length;

  while (urls.length < maxVisible) {
    pushUrl(MEMBER_AVATAR_POOL[poolIndex]);
    poolIndex = (poolIndex + 1) % MEMBER_AVATAR_POOL.length;
    if (seen.size >= MEMBER_AVATAR_POOL.length) {
      break;
    }
  }

  return urls.slice(0, maxVisible);
}

/** @deprecated Use buildCoachAvatarUrls + buildMemberFacepileUrls instead. */
export function buildCommunityFacepileUrls(
  creator: CreatorWorkoutCatalog,
  maxVisible = 5,
): string[] {
  return [
    ...buildCoachAvatarUrls(creator),
    ...buildMemberFacepileUrls(creator, Math.max(0, maxVisible - 2)),
  ].slice(0, maxVisible);
}
