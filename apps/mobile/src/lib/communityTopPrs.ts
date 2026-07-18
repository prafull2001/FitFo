/**
 * Pure ranking for sticky Top PRs on the Wins feed.
 * Kept free of RN / API imports so unit tests stay lightweight.
 *
 * Ranked by how much the athlete improved (weight added over their prior max),
 * not by absolute load. Legacy posts without a stored delta still appear so
 * the strip doesn't go blank — they rank below any known improvements.
 */

export type RankablePrPost = {
  id: string;
  kind: string;
  created_at: string;
  body?: string | null;
  workout_summary?: {
    pr?: string | null;
    volume?: number | null;
    /** Pounds added vs prior max for the featured PR. */
    pr_delta_lbs?: number | null;
    /** Prior max (lbs) for the featured PR — used for % improvement. */
    pr_prior_lbs?: number | null;
  } | null;
};

const KG_TO_LB = 2.20462262;

/** Resolve a displayable PR chip (summary.pr, or parse from post body). */
export function resolvePrChip(post: RankablePrPost): string | null {
  const fromSummary = post.workout_summary?.pr?.trim();
  if (fromSummary) {
    return fromSummary.replace(/\u00d7/g, "x");
  }
  const body = (post.body || "").trim();
  if (!body) return null;
  // "New PR: Bench 225 lb x 3"
  const newPr = body.match(/^New PR:\s*(.+)$/im);
  if (newPr?.[1]?.trim()) {
    return newPr[1].trim().replace(/\u00d7/g, "x");
  }
  // Multi-PR body: "• Bench: 225 lb x 3"
  const bullet = body.match(/^[•\-]\s*(.+)$/m);
  if (bullet?.[1]?.trim()) {
    return bullet[1].trim().replace(/\u00d7/g, "x");
  }
  return null;
}

export function isCommunityPrPost(post: RankablePrPost): boolean {
  return (
    post.kind === "pr" ||
    Boolean(post.workout_summary?.pr?.trim()) ||
    Boolean(resolvePrChip(post))
  );
}

/** Parse weight/reps from a Wins PR chip like "Sldls 135 lb x 6". */
export function parsePrLift(
  pr: string | null | undefined,
): { weightLbs: number; reps: number } | null {
  if (!pr?.trim()) return null;
  const withReps = pr.match(
    /(\d+(?:\.\d+)?)\s*(lb|lbs|kg)?\s*[x×]\s*(\d+)/i,
  );
  if (withReps) {
    const raw = parseFloat(withReps[1]);
    const unit = (withReps[2] || "lb").toLowerCase();
    const weightLbs = unit.startsWith("kg") ? raw * KG_TO_LB : raw;
    return {
      weightLbs,
      reps: Math.max(1, parseInt(withReps[3], 10) || 1),
    };
  }
  const weightOnly = pr.match(/(\d+(?:\.\d+)?)\s*(lb|lbs|kg)\b/i);
  if (!weightOnly) return null;
  const raw = parseFloat(weightOnly[1]);
  const unit = (weightOnly[2] || "lb").toLowerCase();
  const weightLbs = unit.startsWith("kg") ? raw * KG_TO_LB : raw;
  return { weightLbs, reps: 1 };
}

/** Absolute pounds gained over the athlete's prior max. */
export function prImprovementLbs(post: RankablePrPost): number {
  const stored = post.workout_summary?.pr_delta_lbs;
  if (typeof stored === "number" && Number.isFinite(stored) && stored > 0) {
    return stored;
  }
  return 0;
}

/** Percent gained over prior max (0 when unknown). */
export function prImprovementPct(post: RankablePrPost): number {
  const delta = prImprovementLbs(post);
  const prior = post.workout_summary?.pr_prior_lbs;
  if (delta <= 0 || typeof prior !== "number" || !(prior > 0)) {
    return 0;
  }
  return (delta / prior) * 100;
}

function prPostScore(post: RankablePrPost): number {
  const deltaLbs = prImprovementLbs(post);
  const pct = prImprovementPct(post);
  const created = Date.parse(post.created_at) || 0;
  // Known improvements always outrank legacy posts (delta=0).
  // Among legacy, prefer a readable PR chip, then recency — never raw load.
  const hasChip = resolvePrChip(post) ? 1 : 0;
  return (
    deltaLbs * 1_000_000_000 +
    pct * 1_000_000 +
    hasChip * 1_000 +
    created / 1e12
  );
}

/** Rank PR wins by improvement size, not absolute weight. */
export function rankTopPrPosts<T extends RankablePrPost>(
  posts: T[],
  limit = 3,
): T[] {
  const withImprovement = posts.filter(
    (post) => isCommunityPrPost(post) && prImprovementLbs(post) > 0,
  );
  const pool =
    withImprovement.length > 0
      ? withImprovement
      : posts.filter(
          (post) => isCommunityPrPost(post) && Boolean(resolvePrChip(post)),
        );

  return pool
    .slice()
    .sort((a, b) => {
      const diff = prPostScore(b) - prPostScore(a);
      if (diff !== 0) return diff;
      return (Date.parse(b.created_at) || 0) - (Date.parse(a.created_at) || 0);
    })
    .slice(0, Math.max(0, limit));
}

/** Sticky top PRs + chronological feed without those IDs duplicated. */
export function splitWinsFeedWithTopPrs<T extends RankablePrPost>(
  posts: T[],
  limit = 3,
): { topPrs: T[]; feed: T[] } {
  const topPrs = rankTopPrPosts(posts, limit);
  if (topPrs.length === 0) {
    return { topPrs: [], feed: posts };
  }
  const pinned = new Set(topPrs.map((p) => p.id));
  return {
    topPrs,
    feed: posts.filter((p) => !pinned.has(p.id)),
  };
}

/** Display helper: "+25 lb" / "+5 kg" style chip from stored delta. */
export function formatPrImprovement(
  post: RankablePrPost,
  opts?: { preferKg?: boolean },
): string | null {
  const deltaLbs = prImprovementLbs(post);
  if (deltaLbs <= 0) return null;
  if (opts?.preferKg) {
    const kg = Math.round((deltaLbs / KG_TO_LB) * 10) / 10;
    const text = Number.isInteger(kg) ? String(kg) : kg.toFixed(1);
    return `+${text} kg`;
  }
  return `+${Math.round(deltaLbs)} lb`;
}
