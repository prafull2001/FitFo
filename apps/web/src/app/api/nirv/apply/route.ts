import { NextRequest, NextResponse } from "next/server";

import { coachingApiBaseUrl } from "@/lib/coachSession";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * Nirv Swim School's static landing (`/nirv`) posts applications here.
 *
 * Same shape as `/api/apply` (Jesse): capture the lead on the coach's FitFo
 * dashboard first, then — when they say they're ready to invest — start embedded
 * Stripe Checkout so the modal can mount payment in place. Kept as its own route
 * rather than parameterising `/api/apply` so nothing here can change Jesse's
 * funnel: different quiz keys, different offers, different coach.
 */
const NIRV_HANDLE = "nirv";

/** Offer slugs seeded by sql/235_swim_vertical.sql. */
const OFFER_SLUGS = {
  monthly: "swim-monthly",
  quarterly: "swim-3month",
} as const;

type PlanKey = keyof typeof OFFER_SLUGS;

type ApplyBody = {
  name?: string;
  phone?: string;
  email?: string;
  goal?: string;
  deadline?: string;
  hours?: string;
  coached?: string;
  struggle?: string;
  why?: string;
  invest?: string;
  plan?: string;
  discount?: string;
};

/** "Ready to invest now" is the only answer that opens checkout immediately. */
function wantsPayment(invest: string): boolean {
  return invest.trim().toLowerCase().startsWith("ready to invest");
}

function planKey(raw: string): PlanKey {
  return raw.trim().toLowerCase() === "quarterly" ? "quarterly" : "monthly";
}

/** Resolve the seeded offer id for a plan so checkout charges the right price. */
async function resolveOfferId(
  apiBase: string,
  plan: PlanKey,
): Promise<string | null> {
  try {
    const res = await fetch(`${apiBase}/coaching/storefront/${NIRV_HANDLE}`, {
      cache: "no-store",
      headers: { Accept: "application/json" },
    });
    if (!res.ok) return null;
    const data = (await res.json()) as {
      offers?: { id?: string; slug?: string }[];
    };
    const slug = OFFER_SLUGS[plan];
    const match = (data.offers ?? []).find((o) => o.slug === slug);
    return match?.id ?? null;
  } catch {
    // Fall through — checkout without an offer_id uses the cheapest active
    // offer, which is the $50 monthly plan.
    return null;
  }
}

export async function POST(request: NextRequest) {
  let body: ApplyBody;
  try {
    body = (await request.json()) as ApplyBody;
  } catch {
    return NextResponse.json({ error: "invalid_json" }, { status: 400 });
  }

  const name = String(body.name || "").trim();
  const phone = String(body.phone || "").trim();
  const email = String(body.email || "").trim().toLowerCase();
  const invest = String(body.invest || "").trim();
  const discount = String(body.discount || "").trim().toUpperCase();
  const plan = planKey(String(body.plan || ""));

  if (name.length < 2) {
    return NextResponse.json({ error: "name_required" }, { status: 400 });
  }
  if (phone.length < 7) {
    return NextResponse.json({ error: "phone_required" }, { status: 400 });
  }
  if (!email.includes("@")) {
    return NextResponse.json({ error: "email_required" }, { status: 400 });
  }

  // Swim-specific quiz answers ride along on the lead so the coach sees them in
  // the dashboard and the swim intake can prefill from them later.
  const audience_quiz: Record<string, string> = {};
  for (const key of ["goal", "deadline", "hours", "coached", "struggle", "why"] as const) {
    const value = String(body[key] || "").trim();
    if (value) audience_quiz[key] = value;
  }
  if (invest) audience_quiz.commitment = invest;
  audience_quiz.sport = "swim";

  const apiBase = coachingApiBaseUrl();

  const upstream = await fetch(`${apiBase}/coaching/presale`, {
    method: "POST",
    headers: { "Content-Type": "application/json", Accept: "application/json" },
    body: JSON.stringify({
      handle: NIRV_HANDLE,
      name,
      phone,
      email,
      // Must match admin funnel attribution (`source` / `handle` = nirv).
      source: NIRV_HANDLE,
      audience_quiz,
    }),
    cache: "no-store",
  });

  if (!upstream.ok) {
    let detail = "presale_failed";
    try {
      const err = (await upstream.json()) as { error?: string };
      if (err?.error) detail = err.error;
    } catch {
      /* ignore */
    }
    return NextResponse.json({ error: detail }, { status: upstream.status });
  }

  const lead = (await upstream.json()) as {
    ok?: boolean;
    coach_id?: string;
    lead_id?: string | null;
  };

  const pay = wantsPayment(invest);
  if (!pay) {
    return NextResponse.json({
      ok: true,
      pay: false,
      coach_id: lead.coach_id ?? null,
      lead_id: lead.lead_id ?? null,
    });
  }

  const offer_id = await resolveOfferId(apiBase, plan);

  const params = new URLSearchParams({ from_apply: "1", email, name, phone, plan });
  if (discount) params.set("discount", discount);
  // Carry the resolved tier so the full-page fallback charges the plan they
  // picked rather than the coach's cheapest offer.
  if (offer_id) params.set("offer_id", offer_id);
  const checkout_path = `/${NIRV_HANDLE}/checkout?${params.toString()}`;

  let client_secret: string | null = null;
  let publishable_key: string | null = null;
  let session_id: string | null = null;
  try {
    const checkoutRes = await fetch(`${apiBase}/coaching/checkout/coaching`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Accept: "application/json" },
      body: JSON.stringify({
        handle: NIRV_HANDLE,
        email,
        phone,
        name,
        offer_id: offer_id || undefined,
        discount_code: discount || undefined,
        audience_quiz,
      }),
      cache: "no-store",
    });
    if (checkoutRes.ok) {
      const session = (await checkoutRes.json()) as {
        client_secret?: string;
        publishable_key?: string;
        session_id?: string;
      };
      client_secret = session.client_secret ?? null;
      publishable_key = session.publishable_key ?? null;
      session_id = session.session_id ?? null;
    }
  } catch {
    /* fall through — client can still use checkout_path */
  }

  return NextResponse.json({
    ok: true,
    pay: true,
    plan,
    coach_id: lead.coach_id ?? null,
    lead_id: lead.lead_id ?? null,
    checkout_path,
    client_secret,
    publishable_key,
    session_id,
  });
}
