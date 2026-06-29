import type { Creator } from "@/lib/library";

type CreatorType = "type_a" | "type_b" | "hybrid";

interface FitfoMeta {
  creator_type?: CreatorType;
  confidence?: number | null;
  training_profile_completeness?: number;
  missing_fields?: string[];
  demand_clusters?: unknown[];
  enriched_at?: string;
}

function fitfoMeta(creator: Creator): FitfoMeta | null {
  const meta = creator.metadata as Record<string, unknown> | undefined;
  const fitfo = meta?.fitfo;
  return fitfo && typeof fitfo === "object" ? (fitfo as FitfoMeta) : null;
}

const TYPE_BADGE: Record<
  CreatorType,
  { label: string; description: string; className: string }
> = {
  type_a: {
    label: "Type 1 · Extract from content",
    description:
      "Extract training profile from existing instructional posts and videos.",
    className: "border-emerald-700/50 bg-emerald-950/40 text-emerald-300",
  },
  type_b: {
    label: "Type 2 · Demand from comments",
    description:
      "Infer audience demand from comments, then collect missing knowledge from the creator.",
    className: "border-amber-700/50 bg-amber-950/40 text-amber-300",
  },
  hybrid: {
    label: "Type 1 + 2 · Mixed",
    description:
      "Blend instructional extraction with comment-driven demand signals.",
    className: "border-sky-700/50 bg-sky-950/40 text-sky-300",
  },
};

export function CreatorTypeBadge({ creator }: { creator: Creator }) {
  const fitfo = fitfoMeta(creator);
  const type = fitfo?.creator_type;
  if (!type || !TYPE_BADGE[type]) {
    return (
      <span className="inline-flex items-center rounded-full border border-border px-2 py-0.5 text-xs text-text-muted">
        Unclassified
      </span>
    );
  }
  const badge = TYPE_BADGE[type];
  const completeness = fitfo?.training_profile_completeness;
  const missingCount = fitfo?.missing_fields?.length ?? 0;
  const titleParts = [badge.description];
  if (fitfo?.enriched_at) titleParts.push(`Enriched ${fitfo.enriched_at}`);
  if (type === "type_b" && missingCount > 0) {
    titleParts.push(`${missingCount} fields still need creator input`);
  }
  return (
    <span
      className={`inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-xs font-medium ${badge.className}`}
      title={titleParts.join(" · ")}
    >
      {badge.label}
      {typeof completeness === "number" ? (
        <span className="opacity-70">· {Math.round(completeness * 100)}% profile</span>
      ) : null}
    </span>
  );
}
