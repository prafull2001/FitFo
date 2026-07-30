import type { ImageSourcePropType } from "react-native";

import type { PublicChallengeSummary } from "../types";

/**
 * Challenge of the week host — Jacob. Same persona as the welcome facepile.
 */
export type CreatorChallengeId = "jacob";

export interface CreatorChallengePersona {
  id: CreatorChallengeId;
  name: string;
  handle: string;
  avatar: ImageSourcePropType;
  /** Prefer matching this seed_key from the public challenges API. */
  seedKey: string;
  /** Title fallbacks when seed_key isn't on the payload yet. */
  titleMatches: readonly string[];
}

export const CREATOR_CHALLENGE_ROSTER: readonly CreatorChallengePersona[] = [
  {
    id: "jacob",
    name: "Jacob",
    handle: "@jacoboestreichercoaching",
    avatar: require("../../assets/team/jacob.jpg"),
    seedKey: "public_million_pound_month",
    titleMatches: ["4 Workouts This Week"],
  },
] as const;

export type CreatorChallengeCard = PublicChallengeSummary & {
  persona: CreatorChallengePersona;
};

function matchChallenge(
  persona: CreatorChallengePersona,
  challenges: PublicChallengeSummary[],
): PublicChallengeSummary | null {
  const bySeed = challenges.find(
    (c) => (c as { seed_key?: string | null }).seed_key === persona.seedKey,
  );
  if (bySeed) return bySeed;
  const titles = new Set(persona.titleMatches.map((t) => t.toLowerCase()));
  return (
    challenges.find((c) => titles.has((c.title || "").trim().toLowerCase())) ??
    null
  );
}

/** Featured Challenge of the week card (Jacob), or empty if not seeded yet. */
export function buildCreatorChallengeShelf(
  challenges: PublicChallengeSummary[],
): CreatorChallengeCard[] {
  const out: CreatorChallengeCard[] = [];
  const used = new Set<string>();

  for (const persona of CREATOR_CHALLENGE_ROSTER) {
    const challenge = matchChallenge(persona, challenges);
    if (!challenge || used.has(challenge.id)) continue;
    used.add(challenge.id);
    out.push({
      ...challenge,
      persona,
      creator: {
        host_id: persona.id,
        display_name: persona.name,
        handle: persona.handle.replace(/^@+/, ""),
        avatar_url: null,
        is_coach: true,
      },
    });
  }

  return out;
}
