/**
 * Creator pass codes that unlock Fitfo Pro without a subscription.
 * Must match API CREATOR_PASS_CODES / EXPO_PUBLIC_CREATOR_PASS_CODES.
 */
const PASS_CODES_RAW: string =
  process.env.EXPO_PUBLIC_CREATOR_PASS_CODES ?? "FREEFORYOU";

function passCodeSet(): Set<string> {
  return new Set(
    PASS_CODES_RAW.replace(/\r/g, ",")
      .replace(/\n/g, ",")
      .replace(/;/g, ",")
      .split(",")
      .map((part) => part.trim().toUpperCase())
      .filter(Boolean),
  );
}

export function normalizeCreatorPassCode(code: string): string {
  return code.trim().toUpperCase();
}

export function isCreatorPassCode(code: string): boolean {
  const normalized = normalizeCreatorPassCode(code);
  return normalized.length > 0 && passCodeSet().has(normalized);
}
