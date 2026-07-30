/**
 * Fetch side of the rest-browse feed, split from restBrowseCreators so that
 * module stays pure (importing ./api drags in react-native, which the vitest
 * setup can't parse — see the other suites that already hit this).
 */

import { request } from "./api";
import {
  restBrowseHandles,
  type ServerRestClip,
} from "./restBrowseCreators";
import type { CreatorWorkoutCatalog } from "./creatorWorkouts";

/**
 * Real creator posts from `/coaching/rest-clips` (creator-brain ingested
 * TikToks). Best-effort: any failure resolves to [] and the bundled cards
 * render instead.
 */
export async function fetchServerRestClips(
  creators: CreatorWorkoutCatalog[],
): Promise<ServerRestClip[]> {
  const handles = restBrowseHandles(creators);
  if (handles.length === 0) {
    return [];
  }
  try {
    const data = await request<{ clips: ServerRestClip[] }>(
      `/coaching/rest-clips?handles=${encodeURIComponent(handles.join(","))}&limit=30`,
    );
    return (data.clips ?? []).filter((clip) => Boolean(clip?.id && clip?.url));
  } catch {
    return [];
  }
}
