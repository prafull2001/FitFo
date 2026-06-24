/**
 * Thin client for the app's shared exercise catalog (FastAPI `/exercises`).
 *
 * The same catalog that powers the mobile workout experience — each entry can
 * carry a demo `poster_url` / `animation_url` (served from R2). We reuse it so
 * coaching programs reference real exercises with media instead of free text.
 */

const API_BASE = process.env.NEXT_PUBLIC_API_URL || "http://localhost:8000";

export interface CatalogExercise {
  id: string;
  name: string;
  coarse_group: string;
  equipment: string[];
  primary_muscles: string[];
  default_sets: number;
  default_reps: number;
  poster_url: string | null;
  animation_url: string | null;
}

interface RawExercise {
  id: string;
  name: string;
  coarse_group?: string;
  equipment?: string[];
  primary_muscles?: string[];
  default_sets?: number;
  default_reps?: number;
  poster_url?: string | null;
  animation_url?: string | null;
}

let catalogPromise: Promise<CatalogExercise[]> | null = null;

/**
 * Fetch the full approved, catalog-visible exercise list once and cache it for
 * the session (≈200 rows). Callers filter client-side for autocomplete.
 */
export function loadExerciseCatalog(): Promise<CatalogExercise[]> {
  if (!catalogPromise) {
    catalogPromise = fetch(`${API_BASE}/exercises`)
      .then((res) => {
        if (!res.ok) throw new Error(`Failed to load exercises (${res.status})`);
        return res.json() as Promise<RawExercise[]>;
      })
      .then((rows) =>
        rows.map(
          (e): CatalogExercise => ({
            id: e.id,
            name: e.name,
            coarse_group: e.coarse_group ?? "",
            equipment: e.equipment ?? [],
            primary_muscles: e.primary_muscles ?? [],
            default_sets: e.default_sets ?? 3,
            default_reps: e.default_reps ?? 10,
            poster_url: e.poster_url ?? null,
            animation_url: e.animation_url ?? null,
          }),
        ),
      )
      .catch((err) => {
        // Allow a later retry rather than caching the failure forever.
        catalogPromise = null;
        throw err;
      });
  }
  return catalogPromise;
}

/** Rank catalog matches for a query: name-prefix first, then substring. */
export function searchExerciseCatalog(
  catalog: CatalogExercise[],
  query: string,
  limit = 8,
): CatalogExercise[] {
  const q = query.trim().toLowerCase();
  if (!q) return catalog.slice(0, limit);
  const starts: CatalogExercise[] = [];
  const includes: CatalogExercise[] = [];
  for (const ex of catalog) {
    const name = ex.name.toLowerCase();
    if (name.startsWith(q)) starts.push(ex);
    else if (name.includes(q)) includes.push(ex);
  }
  return [...starts, ...includes].slice(0, limit);
}
