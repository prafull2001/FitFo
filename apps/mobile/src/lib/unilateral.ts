/**
 * Detects unilateral (single-arm / single-leg) exercises by name so the live
 * session can split each working set into independent left / right rows.
 *
 * The backend exercise catalog carries a `unilateral` flag, but that flag isn't
 * present in the mobile seed catalog (nor on custom / imported exercises), so we
 * mirror the catalog's knowledge here as name patterns. This keeps detection
 * working across every source (catalog picks, plan imports, voice, custom).
 */

const UNILATERAL_PATTERNS: RegExp[] = [
  /\bsingle[-\s]?arm\b/i,
  /\bone[-\s]?arm\b/i,
  /\bsingle[-\s]?leg\b/i,
  /\bone[-\s]?leg\b/i,
  /\bunilateral\b/i,
  /\bsplit squat\b/i, // incl. "bulgarian split squat"
  /\blunges?\b/i, // walking / reverse / forward / dumbbell lunge
  /\bstep[-\s]?ups?\b/i,
  /\bconcentration curl\b/i,
  /\bpistol squat\b/i,
  /\bskater squat\b/i,
  /\bb[-\s]?stance\b/i,
  /\bstaggered stance\b/i,
];

/**
 * Returns true when an exercise should be logged one side at a time. Matching
 * is intentionally conservative: it targets movements that are almost always
 * performed per-limb rather than any exercise that merely mentions an arm/leg.
 */
export function isUnilateralExerciseName(
  name: string | null | undefined,
): boolean {
  if (!name) {
    return false;
  }
  const normalized = name.toLowerCase();
  return UNILATERAL_PATTERNS.some((pattern) => pattern.test(normalized));
}

/** Human label for a set's side, e.g. "Left" / "Right". */
export function sideLabel(side: "left" | "right" | null | undefined): string {
  if (side === "left") {
    return "Left";
  }
  if (side === "right") {
    return "Right";
  }
  return "";
}
