const JACOB_NUNO_COMMUNITY = "Jacob & Nuno";

function mentionsJacob(text: string): boolean {
  const lower = text.toLowerCase();
  return lower.includes("jacob") || lower.includes("jacoboestreicher");
}

function mentionsNuno(text: string): boolean {
  const lower = text.toLowerCase();
  return lower.includes("nuno") || lower.includes("nunoliftz");
}

function isJacobOrNunoCommunity(...parts: Array<string | null | undefined>): boolean {
  const combined = parts
    .map((part) => part?.trim())
    .filter(Boolean)
    .join(" ");
  if (!combined) {
    return false;
  }
  return mentionsJacob(combined) || mentionsNuno(combined);
}

export function isJacobNunoDuoIdentity(input: {
  coachName?: string | null;
  brandName?: string | null;
  handle?: string | null;
  communityName?: string | null;
}): boolean {
  return isJacobOrNunoCommunity(
    input.communityName,
    input.brandName,
    input.coachName,
    input.handle,
  );
}

/**
 * True for a 2:1 / equal-duo coaching relationship (vs a single coach).
 * Prefer hub signals (`directCoachCount`, `duoAvatarUrls`) over name heuristics.
 */
export function isDuoCoachingIdentity(input: {
  coachName?: string | null;
  brandName?: string | null;
  handle?: string | null;
  communityName?: string | null;
  duoAvatarUrls?: string[] | null;
  /** Length of entitlement.directCoaches when present. */
  directCoachCount?: number | null;
}): boolean {
  if ((input.directCoachCount ?? 0) >= 2) return true;
  if ((input.duoAvatarUrls?.length ?? 0) >= 2) return true;
  if (isJacobNunoDuoIdentity(input)) return true;
  const name = input.coachName?.trim() ?? "";
  const community = input.communityName?.trim() ?? "";
  return /&/.test(name) || /&/.test(community);
}

export function formatCoachingCommunityName(input: {
  coachName?: string | null;
  brandName?: string | null;
  handle?: string | null;
  communityName?: string | null;
}): string {
  const fields = [input.communityName, input.brandName, input.coachName, input.handle];
  if (isJacobOrNunoCommunity(...fields)) {
    return JACOB_NUNO_COMMUNITY;
  }
  return (
    input.communityName?.trim() ||
    input.brandName?.trim() ||
    input.coachName?.trim() ||
    "Your community"
  );
}

/** Display name for hub header, chips, chat, plan cards, etc. */
export function formatCoachDisplayName(input: {
  coachName?: string | null;
  brandName?: string | null;
  handle?: string | null;
  communityName?: string | null;
  fallback?: string;
}): string {
  if (isJacobNunoDuoIdentity(input)) {
    return JACOB_NUNO_COMMUNITY;
  }
  // Prefer the person name over brand so athlete-facing copy ("Send to Gabe")
  // never inherits another coach's brand label.
  return (
    input.coachName?.trim() ||
    input.brandName?.trim() ||
    input.communityName?.trim() ||
    input.fallback ||
    "Your coach"
  );
}

/**
 * Short label for intake / conversational copy.
 * Duo → "Jacob & Nuno"; solo → first name.
 */
export function formatCoachCopyLabel(input: {
  coachName?: string | null;
  brandName?: string | null;
  handle?: string | null;
  communityName?: string | null;
}): { label: string; isDuo: boolean; eyebrow: string } {
  if (isJacobNunoDuoIdentity(input)) {
    return {
      label: JACOB_NUNO_COMMUNITY,
      isDuo: true,
      eyebrow: "YOUR COACHES",
    };
  }
  const full =
    input.coachName?.trim() ||
    input.brandName?.trim() ||
    input.communityName?.trim() ||
    "your coach";
  const first = full.split(/\s+/)[0] || "your coach";
  return {
    label: first,
    isDuo: false,
    eyebrow: "YOUR COACH",
  };
}
