import { NextRequest, NextResponse } from "next/server";

import { coachingApiBaseUrl } from "@/lib/coachSession";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** Jesse Wilson static landing (`/jesse`) posts applications here. */
const JESSE_HANDLE = "jesse";

const GOAL_MAP: Record<string, string> = {
  "lose fat": "lose_fat",
  "gain muscle": "build_muscle",
  recomp: "general_fitness",
};

type ApplyBody = {
  name?: string;
  phone?: string;
  email?: string;
  goal?: string;
  struggle?: string;
  commitment?: string;
  discount?: string;
};

function wantsPayment(commitment: string): boolean {
  return commitment.trim().toLowerCase() === "yes";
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
  const goalRaw = String(body.goal || "").trim();
  const struggle = String(body.struggle || "").trim();
  const commitment = String(body.commitment || "").trim();
  const discount = String(body.discount || "").trim().toUpperCase();

  if (name.length < 2) {
    return NextResponse.json({ error: "name_required" }, { status: 400 });
  }
  if (phone.length < 7) {
    return NextResponse.json({ error: "phone_required" }, { status: 400 });
  }
  if (!email.includes("@")) {
    return NextResponse.json({ error: "email_required" }, { status: 400 });
  }

  const audience_quiz: Record<string, string> = {};
  const mappedGoal = GOAL_MAP[goalRaw.toLowerCase()];
  if (mappedGoal) audience_quiz.goal = mappedGoal;
  else if (goalRaw) audience_quiz.why = goalRaw;
  if (struggle) audience_quiz.struggle = struggle;
  if (commitment) audience_quiz.commitment = commitment;

  const apiBase = coachingApiBaseUrl();

  const upstream = await fetch(`${apiBase}/coaching/presale`, {
    method: "POST",
    headers: { "Content-Type": "application/json", Accept: "application/json" },
    body: JSON.stringify({
      handle: JESSE_HANDLE,
      name,
      phone,
      email,
      // Must match admin funnel attribution (`source` / `handle` = jesse).
      source: JESSE_HANDLE,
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

  const pay = wantsPayment(commitment);
  if (!pay) {
    return NextResponse.json({
      ok: true,
      pay: false,
      coach_id: lead.coach_id ?? null,
      lead_id: lead.lead_id ?? null,
    });
  }

  const params = new URLSearchParams({
    from_apply: "1",
    email,
    name,
    phone,
  });
  if (discount) params.set("discount", discount);
  const checkout_path = `/jesse/checkout?${params.toString()}`;

  // Start embedded Stripe Checkout so the static /jesse modal can mount pay
  // in-place (same pattern as Jacob & Nuno), without a full-page redirect.
  let client_secret: string | null = null;
  let publishable_key: string | null = null;
  let session_id: string | null = null;
  try {
    const checkoutRes = await fetch(`${apiBase}/coaching/checkout/coaching`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Accept: "application/json" },
      body: JSON.stringify({
        handle: JESSE_HANDLE,
        email,
        phone,
        name,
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
    coach_id: lead.coach_id ?? null,
    lead_id: lead.lead_id ?? null,
    checkout_path,
    client_secret,
    publishable_key,
    session_id,
  });
}
