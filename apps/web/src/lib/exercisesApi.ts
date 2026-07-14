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

const _EQUIP_EXPAND: Record<string, string> = {
  db: "dumbbell",
  bb: "barbell",
  kb: "kettlebell",
};

const _ANGLE_HINTS = new Set([
  "incline",
  "decline",
  "flat",
  "seated",
  "standing",
  "low",
  "high",
]);

function _tokens(value: string): string[] {
  return value
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, " ")
    .trim()
    .split(/\s+/)
    .filter(Boolean)
    .map((t) => _EQUIP_EXPAND[t] || t);
}

/**
 * Best catalog match for a free-text program row, folding notes (e.g. "Low incline")
 * into the name so "DB Press" + incline cue → Incline Dumbbell Press.
 */
export function matchCatalogExercise(
  catalog: CatalogExercise[],
  name: string,
  notes?: string | null,
): CatalogExercise | null {
  const nameToks = _tokens(name);
  if (!nameToks.length || !catalog.length) return null;
  const noteToks = _tokens(notes || "");
  const angleFromNotes = noteToks.filter((t) => _ANGLE_HINTS.has(t));
  const query = [...angleFromNotes, ...nameToks];
  const qSet = new Set(query);

    let best: CatalogExercise | null = null;
  let bestScore = 0;
  for (const ex of catalog) {
    const cand = _tokens(ex.name);
    if (!cand.length) continue;
    const cSet = new Set(cand);
    const overlap = [...qSet].filter((t) => cSet.has(t)).length;
    if (!overlap) continue;
    const union = new Set([...qSet, ...cSet]).size;
    const jaccard = overlap / union;
    // Prefer candidates that keep incline/decline/flat agreement with notes.
    let bonus = 0;
    if (angleFromNotes.includes("incline") && cSet.has("incline")) bonus += 0.35;
    if (angleFromNotes.includes("decline") && cSet.has("decline")) bonus += 0.35;
    if (angleFromNotes.includes("flat") && (cSet.has("flat") || (!cSet.has("incline") && !cSet.has("decline")))) {
      bonus += 0.3;
    }
    // Penalize angle mismatches (e.g. flat notes → incline catalog name).
    if (angleFromNotes.includes("flat") && (cSet.has("incline") || cSet.has("decline"))) bonus -= 0.5;
    if (angleFromNotes.includes("incline") && cSet.has("decline")) bonus -= 0.4;
    if (angleFromNotes.includes("decline") && cSet.has("incline")) bonus -= 0.4;
    if (nameToks.includes("dumbbell") && cSet.has("dumbbell")) bonus += 0.1;
    if (nameToks.includes("press") && cSet.has("press")) bonus += 0.05;
    const score = jaccard + bonus;
    if (score > bestScore) {
      bestScore = score;
      best = ex;
    }
  }
  return bestScore >= 0.45 ? best : null;
}
