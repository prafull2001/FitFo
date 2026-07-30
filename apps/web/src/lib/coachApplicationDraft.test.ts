import { describe, expect, it } from "vitest";

import {
  deriveRevenueSimulatorFromDraft,
  parseMonthlyPrices,
  REVENUE_SIMULATOR_FALLBACK,
} from "./coachApplicationDraft";

describe("coachApplicationDraft", () => {
  it("parses monthly prices from plan copy", () => {
    expect(parseMonthlyPrices("I'd offer a $99/month group program and a $199/mo 1:1")).toEqual([
      99, 199,
    ]);
    expect(parseMonthlyPrices("12-week transformation ($349)")).toEqual([349]);
  });

  it("defaults to one tier at 70 clients when no draft", () => {
    expect(deriveRevenueSimulatorFromDraft(null)).toEqual(REVENUE_SIMULATOR_FALLBACK);
  });

  it("seeds simulator from application fields", () => {
    const seed = deriveRevenueSimulatorFromDraft({
      monthly_estimate: "50–150",
      plans_offered: "A $99/month group with weekly check-ins.",
    });
    expect(seed.tier1Clients).toBe(70);
    expect(seed.tier2Clients).toBe(0);
    expect(seed.tier1PriceDollars).toBe(99);
    expect(seed.singleTierOffer).toBe(true);
    expect(seed.sourcedFromApplication).toBe(true);
  });

  it("splits clients when two prices are listed", () => {
    const seed = deriveRevenueSimulatorFromDraft({
      monthly_estimate: "150–500",
      plans_offered: "$99/mo group plus $249/month private coaching.",
    });
    expect(seed.tier1PriceDollars).toBe(99);
    expect(seed.tier2PriceDollars).toBe(249);
    expect(seed.tier1Clients + seed.tier2Clients).toBe(200);
    expect(seed.tier2Clients).toBeGreaterThan(0);
  });
});
