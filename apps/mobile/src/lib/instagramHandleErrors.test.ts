import { describe, expect, it } from "vitest";

import { ApiError, instagramHandleSaveErrorMessage } from "./api";

describe("instagramHandleSaveErrorMessage", () => {
  it("maps 409 responses to a friendly taken message", () => {
    expect(
      instagramHandleSaveErrorMessage(
        new ApiError(
          409,
          "That Instagram handle is already linked to another Fitfo account.",
        ),
      ),
    ).toBe("That Instagram handle is already linked to another Fitfo account.");
  });

  it("maps raw postgres duplicate key errors to a friendly taken message", () => {
    expect(
      instagramHandleSaveErrorMessage(
        new ApiError(
          500,
          'duplicate key value violates unique constraint "profiles_instagram_handle_lower_key"',
        ),
      ),
    ).toBe("That Instagram handle is already linked to another Fitfo account.");
  });
});
