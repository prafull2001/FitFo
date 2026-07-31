import { NextResponse } from "next/server";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * Public PostHog config for static landings (e.g. `/jesse`) that sit outside
 * the Next app shell and can't import `NEXT_PUBLIC_*` at build time into HTML.
 * The project key is already public in the browser SDK.
 */
export async function GET() {
  const key = (process.env.NEXT_PUBLIC_POSTHOG_KEY || "").trim();
  const host = (
    process.env.NEXT_PUBLIC_POSTHOG_HOST || "https://us.i.posthog.com"
  ).trim();
  if (!key) {
    return NextResponse.json({ enabled: false }, { status: 200 });
  }
  return NextResponse.json({ enabled: true, key, host });
}
