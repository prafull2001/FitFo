import { matchCatalogExercise } from "./exerciseSubstitutions";

function normalizeName(name: string): string {
  return name
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, " ")
    .trim();
}

function stripMarkdown(text: string): string {
  return text.replace(/\*\*/g, "").replace(/\*/g, "");
}

export function isSwapRelatedUserMessage(message: string): boolean {
  const trimmed = message.trim();
  if (!trimmed) return false;
  return (
    /\b(swap|substitut(?:e|ion)?|replace(?:ment)?|alternative)\b/i.test(trimmed) ||
    /\binstead\b/i.test(trimmed) ||
    /\bisn'?t available\b/i.test(trimmed) ||
    /\bnot available\b/i.test(trimmed) ||
    /\bgood swap\b/i.test(trimmed)
  );
}

function trimSwapExerciseClause(raw: string): string {
  let text = stripMarkdown(raw).trim();
  text = (text.split(/[.;]/)[0] ?? text).trim();
  text = text.replace(/\s+for\s+.+$/i, "");
  text = text.replace(/\s+keeping\s+.+$/i, "");
  text = text.replace(/\s+to\s+(?:keep|maintain|hit|target).+$/i, "");
  return text.trim();
}

function catalogCandidatesFromPhrase(phrase: string): string[] {
  const trimmed = trimSwapExerciseClause(phrase);
  if (!trimmed) return [];

  const candidates: string[] = [];
  const inclineMatch = trimmed.match(/^(.+?)\s+on\s+an?\s+incline\s+bench/i);
  if (inclineMatch?.[1]) {
    candidates.push(`Incline ${inclineMatch[1].trim()}`);
  }
  const declineMatch = trimmed.match(/^(.+?)\s+on\s+an?\s+decline\s+bench/i);
  if (declineMatch?.[1]) {
    candidates.push(`Decline ${declineMatch[1].trim()}`);
  }
  const flatMatch = trimmed.match(/^(.+?)\s+on\s+an?\s+flat\s+bench/i);
  if (flatMatch?.[1]) {
    candidates.push(flatMatch[1].trim());
  }
  candidates.push(trimmed);

  return candidates;
}

function resolveSwapExerciseName(
  raw: string,
  fromExerciseName?: string | null,
): string | null {
  const fromNorm = fromExerciseName ? normalizeName(fromExerciseName) : null;

  for (const candidate of catalogCandidatesFromPhrase(raw)) {
    const catalog = matchCatalogExercise(candidate);
    if (!catalog) continue;
    const toNorm = normalizeName(catalog.name);
    if (fromNorm && toNorm && fromNorm === toNorm) {
      continue;
    }
    return catalog.name;
  }

  const fallback = trimSwapExerciseClause(raw);
  if (!fallback) return null;
  const toNorm = normalizeName(fallback);
  if (fromNorm && toNorm && fromNorm === toNorm) {
    return null;
  }
  return fallback;
}

export function parseCoachSwapSuggestion(
  assistantAnswer: string,
  fromExerciseName?: string | null,
): string | null {
  const text = stripMarkdown(assistantAnswer).trim();
  if (!text) return null;

  const cleaned = text.replace(/\[\d+\]/g, "").trim();
  const patterns: RegExp[] = [
    /\b(?:swap|substitute|replace)\s+(?:it\s+)?with\s+(.+)/i,
    /\btry\s+(.+?)\s+instead\b/i,
    /\buse\s+(.+?)\s+instead\b/i,
    /\ba\s+good\s+(?:swap|substitute|alternative)\s+(?:is|would be)\s+(.+)/i,
  ];

  for (const pattern of patterns) {
    const match = cleaned.match(pattern);
    if (!match?.[1]) continue;
    const resolved = resolveSwapExerciseName(match[1], fromExerciseName);
    if (resolved) return resolved;
  }

  return null;
}

export function buildCoachSwapSuggestionMessage(input: {
  userMessage: string;
  assistantAnswer: string;
  fromExerciseName?: string | null;
}): { swapExerciseName: string } | null {
  if (!isSwapRelatedUserMessage(input.userMessage)) {
    return null;
  }
  const swapExerciseName = parseCoachSwapSuggestion(
    input.assistantAnswer,
    input.fromExerciseName,
  );
  if (!swapExerciseName) return null;
  return { swapExerciseName };
}
