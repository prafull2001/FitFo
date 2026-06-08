import { redeemCreatorPass as redeemCreatorPassApi } from "./api";
import { isCreatorPassCode, normalizeCreatorPassCode } from "./creatorPassCodes";

export { isCreatorPassCode, normalizeCreatorPassCode };

export async function redeemCreatorPass(
  accessToken: string,
  code: string,
): Promise<{ code: string; ok: true } | { code: string; ok: false; reason: string }> {
  const normalizedCode = normalizeCreatorPassCode(code);
  const result = await redeemCreatorPassApi(accessToken, { code: normalizedCode });
  if (!result.ok) {
    return {
      code: result.code,
      ok: false,
      reason: result.reason ?? "unknown",
    };
  }
  return { code: result.code, ok: true };
}
