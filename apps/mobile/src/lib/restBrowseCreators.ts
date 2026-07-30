import {
  CREATOR_WORKOUT_CATALOG,
  formatCreatorHandle,
  getCreatorWorkoutCatalog,
  type CreatorWorkoutCatalog,
  type CreatorWorkoutCatalogEntry,
} from "./creatorWorkouts";

const REST_BROWSE_CREATOR_IDS = ["jacob", "nuno"] as const;

const JESSE_REST_BROWSE: CreatorWorkoutCatalog = {
  id: "jesse",
  name: "Jesse",
  specialty: "Physique",
  handle: "@jesse_wilson7",
  accent: "#5B8CFF",
  tagline: "Train with intent.",
  bio: "Jesse's training content is coming to FitFo soon.",
  avatar: { uri: "https://www.fitfo.app/assets/team/jesse.jpg" },
  avatarUrl: "https://www.fitfo.app/assets/team/jesse.jpg",
  profileUrls: [
    "https://www.tiktok.com/@jesse_wilson7",
    "https://www.instagram.com/jesse_wilson7",
  ],
  workouts: [],
};

export type RestBrowseClip = {
  id: string;
  creator: CreatorWorkoutCatalog;
  title: string;
  subtitle: string;
  openUrl: string | null;
  tikTokVideoId: string | null;
  /** Direct playable media (.mp4/.m3u8/.mov/.webm) for the in-app player. */
  videoUrl: string | null;
  thumbnailUrl: string | null;
  comingSoon: boolean;
};

/** Jacob, Nuno, and Jesse — the launch roster users can browse during rest. */
export function getRestBrowseCreators(): CreatorWorkoutCatalog[] {
  const fromCatalog = REST_BROWSE_CREATOR_IDS.map((id) =>
    getCreatorWorkoutCatalog(id),
  ).filter((creator): creator is CreatorWorkoutCatalog => creator != null);

  const merged = new Map<string, CreatorWorkoutCatalog>();
  for (const creator of [...fromCatalog, JESSE_REST_BROWSE]) {
    merged.set(creator.id, creator);
  }

  // Prefer API-enriched catalog entries when the parent passes a live list.
  for (const creator of CREATOR_WORKOUT_CATALOG) {
    if (
      creator.id === "jacob" ||
      creator.id === "nuno" ||
      creator.handle?.toLowerCase().includes("jesse")
    ) {
      merged.set(creator.id, creator);
    }
  }

  return [
    merged.get("jacob"),
    merged.get("nuno"),
    merged.get("jesse") ?? JESSE_REST_BROWSE,
  ].filter((creator): creator is CreatorWorkoutCatalog => creator != null);
}

function normalizeHandle(handle: string | null | undefined): string {
  return (handle ?? "").replace(/^@/, "").trim().toLowerCase();
}

function isRestBrowseCreator(creator: CreatorWorkoutCatalog): boolean {
  const id = creator.id.toLowerCase();
  if (id === "jacob" || id === "nuno" || id === "jesse") {
    return true;
  }
  // Exact handle match against the bundled roster — substring matching used to
  // pull in any unrelated coach whose handle merely contained "jacob".
  const handle = normalizeHandle(creator.handle);
  if (!handle) {
    return false;
  }
  const rosterHandles = new Set(
    getRestBrowseCreators()
      .map((rosterCreator) => normalizeHandle(rosterCreator.handle))
      .filter(Boolean),
  );
  return rosterHandles.has(handle);
}

/**
 * Prefer live catalog workouts (real TikTok source URLs + thumbnails) while
 * keeping the stable Jacob → Nuno → Jesse rest roster order.
 */
export function mergeRestBrowseCreators(
  liveCreators?: CreatorWorkoutCatalog[] | null,
): CreatorWorkoutCatalog[] {
  const base = getRestBrowseCreators();
  if (!liveCreators?.length) {
    return base;
  }

  const byHandle = new Map<string, CreatorWorkoutCatalog>();
  const byId = new Map<string, CreatorWorkoutCatalog>();
  for (const creator of liveCreators) {
    if (!isRestBrowseCreator(creator)) {
      continue;
    }
    byId.set(creator.id.toLowerCase(), creator);
    const handle = normalizeHandle(creator.handle);
    if (handle) {
      byHandle.set(handle, creator);
    }
  }

  return base.map((bundled) => {
    const live =
      byId.get(bundled.id.toLowerCase()) ??
      byHandle.get(normalizeHandle(bundled.handle)) ??
      null;
    if (!live) {
      return bundled;
    }

    const liveWorkouts = live.workouts.filter((workout) =>
      Boolean(workout.sourceUrl?.trim() || workout.thumbnailUrl?.trim()),
    );
    return {
      ...bundled,
      ...live,
      id: bundled.id,
      name: bundled.name || live.name,
      specialty: bundled.specialty || live.specialty,
      handle: bundled.handle || live.handle,
      accent: bundled.accent ?? live.accent,
      tagline: bundled.tagline ?? live.tagline,
      bio: bundled.bio ?? live.bio,
      avatar: bundled.avatar ?? live.avatar,
      avatarUrl: live.avatarUrl ?? bundled.avatarUrl,
      profileUrls:
        live.profileUrls?.length > 0 ? live.profileUrls : bundled.profileUrls,
      workouts: liveWorkouts.length > 0 ? liveWorkouts : bundled.workouts,
    };
  });
}

export function restBrowseOpenUrl(entry: CreatorWorkoutCatalogEntry): string | null {
  const url = entry.sourceUrl?.trim();
  return url || null;
}

export function restBrowseProfileUrl(creator: CreatorWorkoutCatalog): string | null {
  for (const url of creator.profileUrls ?? []) {
    if (url.trim()) {
      return url.trim();
    }
  }
  const handle = formatCreatorHandle(creator.handle ?? "");
  const clean = handle.replace(/^@/, "");
  return clean ? `https://www.tiktok.com/@${clean}` : null;
}

/**
 * Direct media URL (mp4/HLS/etc.) the in-app expo-video player can handle.
 * Returns null for web-page links (TikTok posts, profiles) so those keep the
 * embed/deep-link paths.
 */
export function extractDirectVideoUrl(url: string | null | undefined): string | null {
  const raw = url?.trim();
  if (!raw) {
    return null;
  }
  try {
    const parsed = new URL(raw);
    if (parsed.protocol !== "https:" && parsed.protocol !== "http:") {
      return null;
    }
    const path = parsed.pathname.toLowerCase();
    if (/\.(mp4|m3u8|mov|webm|m4v)$/.test(path)) {
      return raw;
    }
    return null;
  } catch {
    return null;
  }
}

/** Extract a TikTok post id from a canonical `/@user/video/<id>` URL. */
export function extractTikTokVideoId(url: string | null | undefined): string | null {
  const raw = url?.trim();
  if (!raw) {
    return null;
  }
  try {
    const parsed = new URL(raw);
    const host = parsed.hostname.toLowerCase().replace(/^www\./, "");
    if (!(host === "tiktok.com" || host.endsWith(".tiktok.com"))) {
      return null;
    }
    const match = parsed.pathname.match(/\/video\/(\d+)/i);
    return match?.[1] ?? null;
  } catch {
    const match = raw.match(/tiktok\.com\/@[^/]+\/video\/(\d+)/i);
    return match?.[1] ?? null;
  }
}

export function tikTokPlayerEmbedUrl(videoId: string, autoplay: boolean): string {
  const params = new URLSearchParams({
    autoplay: autoplay ? "1" : "0",
    loop: "1",
    music_info: "0",
    description: "0",
    controls: "0",
    progress_bar: "1",
    play_button: "1",
    volume_control: "0",
    fullscreen_button: "0",
    timestamp: "0",
    rel: "0",
    native_context_menu: "0",
    closed_caption: "0",
  });
  return `https://www.tiktok.com/player/v1/${encodeURIComponent(videoId)}?${params.toString()}`;
}

/** One creator video from the server's ingested TikTok library. */
export interface ServerRestClip {
  id: string;
  handle: string;
  url: string | null;
  caption: string | null;
  thumbnail_url: string | null;
  posted_at: string | null;
  like_count: number | null;
  view_count: number | null;
  duration_seconds: number | null;
}

/** Handles the server fetch expects, from the creator roster. */
export function restBrowseHandles(creators: CreatorWorkoutCatalog[]): string[] {
  return creators
    .map((creator) => normalizeHandle(creator.handle))
    .filter(Boolean);
}

function formatCount(value: number | null | undefined): string | null {
  if (value == null || !Number.isFinite(value) || value <= 0) {
    return null;
  }
  if (value >= 1_000_000) {
    return `${(value / 1_000_000).toFixed(1).replace(/\.0$/, "")}M`;
  }
  if (value >= 1_000) {
    return `${(value / 1_000).toFixed(1).replace(/\.0$/, "")}k`;
  }
  return String(Math.round(value));
}

/** Map server posts onto feed clips, keyed back to the bundled roster. */
export function buildClipsFromServer(
  creators: CreatorWorkoutCatalog[],
  serverClips: ServerRestClip[],
): RestBrowseClip[] {
  const byHandle = new Map<string, CreatorWorkoutCatalog>();
  for (const creator of creators) {
    const handle = normalizeHandle(creator.handle);
    if (handle) {
      byHandle.set(handle, creator);
    }
  }

  const clips: RestBrowseClip[] = [];
  for (const clip of serverClips) {
    const creator = byHandle.get(normalizeHandle(clip.handle));
    const url = clip.url?.trim();
    if (!creator || !url) {
      continue;
    }
    const videoId = extractTikTokVideoId(url);
    if (!videoId) {
      continue;
    }
    const caption = clip.caption?.trim().split("\n")[0]?.trim() ?? "";
    const likes = formatCount(clip.like_count);
    clips.push({
      id: `${creator.id}:tt:${clip.id}`,
      creator,
      title: caption.length > 2 ? caption.slice(0, 80) : `${creator.name} on TikTok`,
      subtitle: likes ? `♥ ${likes} · @${normalizeHandle(clip.handle)}` : `@${normalizeHandle(clip.handle)}`,
      openUrl: url,
      tikTokVideoId: videoId,
      videoUrl: extractDirectVideoUrl(url),
      thumbnailUrl: clip.thumbnail_url?.trim() || null,
      comingSoon: false,
    });
  }
  return clips;
}

export function buildRestBrowseClips(
  creators: CreatorWorkoutCatalog[],
): RestBrowseClip[] {
  const clips: RestBrowseClip[] = [];

  for (const creator of creators) {
    if (creator.workouts.length === 0) {
      clips.push({
        id: `${creator.id}-coming-soon`,
        creator,
        title: `${creator.name}'s workouts`,
        subtitle: "Videos rolling in soon — follow on TikTok",
        openUrl: restBrowseProfileUrl(creator),
        tikTokVideoId: null,
        videoUrl: null,
        thumbnailUrl: creator.avatarUrl?.trim() || null,
        comingSoon: true,
      });
      continue;
    }

    for (const workout of creator.workouts) {
      const openUrl =
        restBrowseOpenUrl(workout) ?? restBrowseProfileUrl(creator);
      clips.push({
        id: `${creator.id}:${workout.id}`,
        creator,
        title: workout.title,
        subtitle:
          workout.description?.trim() ||
          `${creator.name} · TikTok workout`,
        openUrl,
        tikTokVideoId: extractTikTokVideoId(workout.sourceUrl),
        videoUrl: extractDirectVideoUrl(workout.sourceUrl),
        thumbnailUrl: workout.thumbnailUrl?.trim() || null,
        comingSoon: false,
      });
    }
  }

  return clips;
}
