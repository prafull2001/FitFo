import { describe, expect, it } from "vitest";

import { replaceEmDashes } from "./replaceEmDashes";

describe("replaceEmDashes", () => {
  it("replaces em dashes with commas", () => {
    expect(replaceEmDashes("Hit 165 — add weight next set.")).toBe(
      "Hit 165, add weight next set.",
    );
  });

  it("replaces en dashes in non-chat titles with commas", () => {
    expect(replaceEmDashes("Hit 165 – add weight next set.")).toBe(
      "Hit 165, add weight next set.",
    );
  });

  it("turns a lone em dash placeholder into a hyphen", () => {
    expect(replaceEmDashes("—")).toBe("-");
  });
});
