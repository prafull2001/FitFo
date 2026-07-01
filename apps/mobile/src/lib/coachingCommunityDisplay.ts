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
