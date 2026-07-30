/**
 * Coach application draft — persisted in localStorage so the sandbox demo
 * can prefill from what the applicant typed on /coaching/applications.
 */

export const COACH_APPLICATION_DRAFT_KEY = "fitfo.coach_application_draft";

export type CoachApplicationAccountMode = "guest" | "account";

export type CoachApplicationDraft = {
  full_name?: string;
  email?: string;
  phone?: string;
  handle?: string;
  other_handles?: string;
  combined_following?: string;
  interest_level?: string;
  monthly_estimate?: string;
  plans_offered?: string;
  unique_value?: string;
  anything_else?: string;
  updated_at?: string;
  /** Wizard progress (1–4). */
  wizard_step?: 1 | 2 | 3 | 4;
  account_mode?: CoachApplicationAccountMode;
  coach_handle?: string;
  coach_id?: string;
  sandbox_visited?: boolean;
  intro_call_email?: string;
  wants_intro_call?: boolean;
};

export type RevenueSimulatorSeed = {
  tier1Clients: number;
  tier2Clients: number;
  tier1PriceDollars: number;
  tier2PriceDollars: number;
  /** True when plans_offered looked like a single paid tier. */
  singleTierOffer: boolean;
  sourcedFromApplication: boolean;
};

export const REVENUE_SIMULATOR_FALLBACK: RevenueSimulatorSeed = {
  tier1Clients: 70,
  tier2Clients: 0,
  tier1PriceDollars: 99,
  tier2PriceDollars: 199,
  singleTierOffer: true,
  sourcedFromApplication: false,
};

const MONTHLY_ESTIMATE_CLIENTS: Record<string, number> = {
  "Under 10": 8,
  "10–50": 30,
  "50–150": 70,
  "150–500": 200,
  "500–1,500": 800,
  "1,500+": 1500,
};

function storage(): Storage | null {
  if (typeof window === "undefined") return null;
  try {
    return window.localStorage;
  } catch {
    return null;
  }
}

export function loadCoachApplicationDraft(): CoachApplicationDraft | null {
  const raw = storage()?.getItem(COACH_APPLICATION_DRAFT_KEY);
  if (!raw) return null;
  try {
    const parsed = JSON.parse(raw) as CoachApplicationDraft;
    return parsed && typeof parsed === "object" ? parsed : null;
  } catch {
    return null;
  }
}

export function saveCoachApplicationDraft(draft: CoachApplicationDraft): void {
  const store = storage();
  if (!store) return;
  store.setItem(
    COACH_APPLICATION_DRAFT_KEY,
    JSON.stringify({ ...draft, updated_at: new Date().toISOString() }),
  );
}

export function patchCoachApplicationDraft(
  patch: Partial<CoachApplicationDraft>,
): CoachApplicationDraft {
  const current = loadCoachApplicationDraft() ?? {};
  const next = { ...current, ...patch };
  saveCoachApplicationDraft(next);
  return next;
}

export const WIZARD_STEPS = [
  { id: 1 as const, label: "Account", short: "Create account or continue as guest" },
  { id: 2 as const, label: "Application", short: "Tell us about your audience and offer" },
  { id: 3 as const, label: "Live sandbox", short: "Explore the coach dashboard demo" },
  { id: 4 as const, label: "Submit", short: "Send your application" },
];

export function isCoachApplicationDraftComplete(draft: CoachApplicationDraft | null): boolean {
  if (!draft) return false;
  return (
    Boolean(draft.full_name?.trim()) &&
    /\S+@\S+\.\S+/.test(draft.email ?? "") &&
    Boolean(draft.handle?.trim()) &&
    Boolean(draft.combined_following?.trim()) &&
    Boolean(draft.interest_level?.trim()) &&
    Boolean(draft.monthly_estimate?.trim()) &&
    (draft.plans_offered?.trim().length ?? 0) >= 20 &&
    (draft.unique_value?.trim().length ?? 0) >= 20
  );
}

/** Pull $XX or $XX/mo style prices from free-text plan descriptions. */
export function parseMonthlyPrices(text: string): number[] {
  const found = new Set<number>();
  const patterns = [
    /\$\s*(\d{1,4}(?:\.\d{2})?)\s*(?:\/\s*(?:mo|month|wk|week))?/gi,
    /(\d{2,4})\s*(?:\/\s*(?:mo|month))/gi,
  ];
  for (const pattern of patterns) {
    for (const match of text.matchAll(pattern)) {
      const dollars = Number(match[1]);
      if (Number.isFinite(dollars) && dollars >= 9 && dollars <= 9999) {
        found.add(Math.round(dollars));
      }
    }
  }
  return [...found].sort((a, b) => a - b);
}

export function monthlyEstimateToClients(estimate: string | undefined): number {
  if (!estimate) return REVENUE_SIMULATOR_FALLBACK.tier1Clients;
  return MONTHLY_ESTIMATE_CLIENTS[estimate] ?? REVENUE_SIMULATOR_FALLBACK.tier1Clients;
}

export function deriveRevenueSimulatorFromDraft(
  draft: CoachApplicationDraft | null,
): RevenueSimulatorSeed {
  if (!draft) return { ...REVENUE_SIMULATOR_FALLBACK };

  const plans = (draft.plans_offered ?? "").trim();
  const hasSignal =
    plans.length > 0 || Boolean(draft.monthly_estimate?.trim());
  if (!hasSignal) return { ...REVENUE_SIMULATOR_FALLBACK };

  const prices = parseMonthlyPrices(plans);
  const totalClients = monthlyEstimateToClients(draft.monthly_estimate);
  const tier1PriceDollars = prices[0] ?? REVENUE_SIMULATOR_FALLBACK.tier1PriceDollars;
  const tier2PriceDollars =
    prices[1] ?? Math.max(tier1PriceDollars + 50, REVENUE_SIMULATOR_FALLBACK.tier2PriceDollars);
  const singleTierOffer = prices.length <= 1;

  let tier1Clients = totalClients;
  let tier2Clients = 0;
  if (!singleTierOffer && totalClients > 1) {
    tier2Clients = Math.max(1, Math.round(totalClients * 0.3));
    tier1Clients = totalClients - tier2Clients;
  }

  return {
    tier1Clients,
    tier2Clients,
    tier1PriceDollars,
    tier2PriceDollars,
    singleTierOffer,
    sourcedFromApplication: true,
  };
}

/**
 * The platform economics every sandbox surface must agree on. Matches the
 * real product default: platform_fee_bps = 3000 (sql/172), i.e. coaches keep
 * 70% of every sale.
 */
export const SANDBOX_PLATFORM_FEE_PCT = 30;

/** Mirror of sandboxData's slider bounds — the derived seed must fit them. */
const SEED_LIMITS = {
  clients: { min: 0, max: 200 },
  priceDollars: { min: 19, max: 999 },
};

function clampSeedToLimits(seed: RevenueSimulatorSeed): RevenueSimulatorSeed {
  const clampClients = (n: number) =>
    Math.min(SEED_LIMITS.clients.max, Math.max(SEED_LIMITS.clients.min, Math.round(n)));
  const clampPrice = (n: number) =>
    Math.min(SEED_LIMITS.priceDollars.max, Math.max(SEED_LIMITS.priceDollars.min, Math.round(n)));
  return {
    ...seed,
    tier1Clients: clampClients(seed.tier1Clients),
    tier2Clients: clampClients(seed.tier2Clients),
    tier1PriceDollars: clampPrice(seed.tier1PriceDollars),
    tier2PriceDollars: clampPrice(seed.tier2PriceDollars),
  };
}

export type SandboxEconomics = {
  seed: RevenueSimulatorSeed;
  /** Primary tier price, cents — powers price labels + profile defaults. */
  monthlyPriceCents: number;
  /** Everyone from the estimate paying: launch.projected_mrr_cents. */
  projectedMrrCents: number;
  /** The "collected so far" story: launch.collected_mrr_cents. */
  collectedMrrCents: number;
  platformFeePct: number;
  /** 30% of collected — what FitFo keeps. */
  platformFeeCents: number;
  /** 70% of collected — what the coach keeps each month. */
  takeHomeMonthlyCents: number;
  /** One week of take-home — the next-payout figure. */
  nextPayoutCents: number;
  launch: { total: number; paid: number; joined: number };
  /** Six months ramping up to collected MRR (oldest first). */
  revenueHistoryCents: number[];
  /** Four most recent weekly deposits (newest first), take-home basis. */
  payoutHistoryCents: number[];
};

/**
 * Every revenue number in the sandbox, derived from what the applicant typed
 * (falling back to the Jordan Blake defaults). One derivation so the Today
 * card, growth panel, payouts table, and simulator can never disagree.
 */
export function deriveSandboxEconomicsFromDraft(
  draft: CoachApplicationDraft | null,
): SandboxEconomics {
  const seed = clampSeedToLimits(deriveRevenueSimulatorFromDraft(draft));

  const grossCents = Math.round(
    (seed.tier1Clients * seed.tier1PriceDollars +
      seed.tier2Clients * seed.tier2PriceDollars) * 100,
  );
  const projectedMrrCents = grossCents;

  const total = seed.tier1Clients + seed.tier2Clients;
  // The launch story the real dashboard tells: most signups have paid, most
  // paid members have joined the app.
  const paid = Math.max(1, Math.round(total * 0.8));
  const joined = Math.max(1, Math.round(paid * 0.85));
  const collectedMrrCents = Math.round(projectedMrrCents * (total > 0 ? paid / total : 0.8));

  const platformFeeCents = Math.round(
    collectedMrrCents * (SANDBOX_PLATFORM_FEE_PCT / 100),
  );
  const takeHomeMonthlyCents = collectedMrrCents - platformFeeCents;
  const nextPayoutCents = Math.round(takeHomeMonthlyCents / 4);

  // Six-month ramp ending at collected MRR — the shape of a launch that
  // compounds (~29% → 100%).
  const ramp = [0.29, 0.4, 0.5, 0.65, 0.83, 1];
  const revenueHistoryCents = ramp.map((f) => Math.round(collectedMrrCents * f));

  // Recent weekly deposits drift upward toward the current run-rate.
  const payoutHistoryCents = [1, 0.94, 0.9, 0.86].map((f) =>
    Math.round((takeHomeMonthlyCents / 4) * f),
  );

  return {
    seed,
    monthlyPriceCents: seed.tier1PriceDollars * 100,
    projectedMrrCents,
    collectedMrrCents,
    platformFeePct: SANDBOX_PLATFORM_FEE_PCT,
    platformFeeCents,
    takeHomeMonthlyCents,
    nextPayoutCents,
    launch: { total, paid, joined },
    revenueHistoryCents,
    payoutHistoryCents,
  };
}

export function deriveSandboxPersonaFromDraft(draft: CoachApplicationDraft | null): {
  name: string;
  first_name: string;
  brand_name: string;
  handle: string;
} {
  const fallback = {
    name: "Jordan Blake",
    first_name: "Jordan",
    brand_name: "Blake Performance",
    handle: "coachjordan",
  };
  if (!draft) return fallback;

  const full = (draft.full_name ?? "").trim();
  const handleRaw = (draft.handle ?? "").trim().replace(/^@+/, "");
  const first = full.split(/\s+/)[0] || fallback.first_name;
  const brand =
    handleRaw.length > 0
      ? `${handleRaw.charAt(0).toUpperCase()}${handleRaw.slice(1)} Coaching`
      : full
        ? `${first} Performance`
        : fallback.brand_name;

  return {
    name: full || fallback.name,
    first_name: first,
    brand_name: brand,
    handle: handleRaw ? `@${handleRaw}` : fallback.handle,
  };
}

export function deriveLandingPriceLabel(
  draft: CoachApplicationDraft | null,
  tier1PriceDollars: number,
): string {
  const prices = parseMonthlyPrices(draft?.plans_offered ?? "");
  const primary = prices[0] ?? tier1PriceDollars;
  const plans = (draft?.plans_offered ?? "").toLowerCase();
  const tierLabel =
    plans.includes("1:1") || plans.includes("1-on-1") || plans.includes("private")
      ? "Premium coaching"
      : plans.includes("group")
        ? "Group coaching"
        : "Coaching";
  return `$${primary}/mo · ${tierLabel}`;
}
