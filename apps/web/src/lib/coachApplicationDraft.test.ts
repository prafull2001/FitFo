import { describe, expect, it } from "vitest";

import {
  deriveRevenueSimulatorFromDraft,
  deriveSandboxEconomicsFromDraft,
  parseMonthlyPrices,
  REVENUE_SIMULATOR_FALLBACK,
  SANDBOX_PLATFORM_FEE_PCT,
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

describe("deriveSandboxEconomicsFromDraft", () => {
  it("applies exactly the 30% platform fee to collected MRR", () => {
    const economics = deriveSandboxEconomicsFromDraft({
      monthly_estimate: "50–150",
      plans_offered: "A $100/month group program.",
    });
    expect(SANDBOX_PLATFORM_FEE_PCT).toBe(30);
    expect(economics.platformFeePct).toBe(30);
    expect(economics.platformFeeCents).toBe(
      Math.round(economics.collectedMrrCents * 0.3),
    );
    expect(economics.takeHomeMonthlyCents).toBe(
      economics.collectedMrrCents - economics.platformFeeCents,
    );
  });

  it("projects MRR from the applicant's estimate and price", () => {
    const economics = deriveSandboxEconomicsFromDraft({
      monthly_estimate: "50–150", // 70 clients
      plans_offered: "One plan at $100/month.",
    });
    expect(economics.projectedMrrCents).toBe(70 * 100 * 100);
    expect(economics.monthlyPriceCents).toBe(100 * 100);
    // Collected is the paid share of projected — always between 0 and projected.
    expect(economics.collectedMrrCents).toBeGreaterThan(0);
    expect(economics.collectedMrrCents).toBeLessThanOrEqual(economics.projectedMrrCents);
    expect(economics.launch.paid).toBeLessThanOrEqual(economics.launch.total);
    expect(economics.launch.joined).toBeLessThanOrEqual(economics.launch.paid);
  });

  it("clamps huge estimates to the simulator slider bounds", () => {
    const economics = deriveSandboxEconomicsFromDraft({
      monthly_estimate: "1,500+", // raw mapping is 1500 clients
      plans_offered: "Coaching at $150/mo.",
    });
    expect(economics.seed.tier1Clients).toBeLessThanOrEqual(200);
    expect(economics.seed.tier2Clients).toBeLessThanOrEqual(200);
  });

  it("keeps history and payouts consistent with the headline numbers", () => {
    const economics = deriveSandboxEconomicsFromDraft({
      monthly_estimate: "10–50",
      plans_offered: "$79/month membership.",
    });
    expect(economics.revenueHistoryCents).toHaveLength(6);
    expect(economics.revenueHistoryCents.at(-1)).toBe(economics.collectedMrrCents);
    // History always ramps upward.
    for (let i = 1; i < economics.revenueHistoryCents.length; i += 1) {
      expect(economics.revenueHistoryCents[i]).toBeGreaterThanOrEqual(
        economics.revenueHistoryCents[i - 1]!,
      );
    }
    expect(economics.payoutHistoryCents).toHaveLength(4);
    expect(economics.nextPayoutCents).toBe(
      Math.round(economics.takeHomeMonthlyCents / 4),
    );
  });

  it("still produces sane numbers with no draft at all", () => {
    const economics = deriveSandboxEconomicsFromDraft(null);
    expect(economics.projectedMrrCents).toBe(
      REVENUE_SIMULATOR_FALLBACK.tier1Clients *
        REVENUE_SIMULATOR_FALLBACK.tier1PriceDollars *
        100,
    );
    expect(economics.takeHomeMonthlyCents).toBeGreaterThan(0);
  });
});
