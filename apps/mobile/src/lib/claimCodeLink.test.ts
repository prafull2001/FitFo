import { describe, expect, it } from "vitest";

import {
  isClaimCodeRedeemUrl,
  parseClaimCodeFromUrl,
  parseClaimUsernameFromUrl,
} from "./claimCodeLink";

describe("claimCodeLink", () => {
  it("reads an access code and username from the universal link", () => {
    const url = "https://www.fitfo.app/app/redeem?code=8XMRFVQC&username=lift_with_lee";

    expect(isClaimCodeRedeemUrl(url)).toBe(true);
    expect(parseClaimCodeFromUrl(url)).toBe("8XMRFVQC");
    expect(parseClaimUsernameFromUrl(url)).toBe("lift_with_lee");
  });

  it("normalizes valid usernames and ignores invalid ones", () => {
    expect(
      parseClaimUsernameFromUrl("fitfo://redeem?code=ABCD1234&username=Jesse_1"),
    ).toBe("jesse_1");
    expect(
      parseClaimUsernameFromUrl("fitfo://redeem?code=ABCD1234&username=_taken"),
    ).toBeNull();
  });
});
