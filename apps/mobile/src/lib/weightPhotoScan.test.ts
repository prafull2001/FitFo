import { describe, expect, it } from "vitest";

import { formatScannedWeightForDisplay } from "./weightPhotoScanFormat";

describe("formatScannedWeightForDisplay", () => {
  it("keeps lb when display unit is lb", () => {
    expect(formatScannedWeightForDisplay(225, "lb", "lb")).toBe("225");
  });

  it("converts kg scan into lb display", () => {
    expect(formatScannedWeightForDisplay(100, "kg", "lb")).toBe("220");
  });

  it("converts lb scan into kg display", () => {
    expect(formatScannedWeightForDisplay(225, "lb", "kg")).toBe("102.1");
  });
});
