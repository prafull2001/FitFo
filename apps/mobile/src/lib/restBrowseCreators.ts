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
  avatarUrl: "https://www.fitfo.app/assets/team/jesse.jpg",
  profileUrls: [
    "https://www.tiktok.com/@jesse_wilson7",
    "https://www.instagram.com/jesse_wilson7",
  ],
  workouts: [],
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
