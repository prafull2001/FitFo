import { describe, expect, it } from "vitest";

import { barcodeLookupQueries } from "./normalizeFoodBarcode";

describe("barcodeLookupQueries", () => {
  it("adds EAN-13 variant for 12-digit UPC", () => {
    expect(barcodeLookupQueries("123456789012")).toEqual(["123456789012", "0123456789012"]);
  });

  it("adds UPC-A variant for 13-digit EAN starting with zero", () => {
    expect(barcodeLookupQueries("0123456789012")).toEqual(["0123456789012", "123456789012"]);
  });

  it("strips non-digits before lookup", () => {
    expect(barcodeLookupQueries("0 12345-67890 5")).toEqual(["012345678905", "0012345678905"]);
  });
});
