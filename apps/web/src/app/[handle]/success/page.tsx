import Image from "next/image";
import Link from "next/link";

import { fetchStorefront } from "@/lib/coachingApi";
import { TrackEvent } from "@/components/analytics/TrackEvent";
import { ClaimCode } from "./ClaimCode";

export default async function CheckoutSuccessPage({
  params,
  searchParams,
}: {
  params: Promise<{ handle: string }>;
  searchParams: Promise<{ session_id?: string }>;
}) {
  const { handle } = await params;
  const { session_id: sessionId } = await searchParams;

  // Best-effort coach_id so the funnel's final step keys consistently with the
  // earlier steps. (The purchase is also recorded server-side via the webhook.)
  const coachId = await fetchStorefront(handle)
    .then((s) => s?.coach_id ?? null)
    .catch(() => null);

  return (
    <main className="flex min-h-screen flex-col items-center justify-center bg-bg px-5 py-16">
      <TrackEvent
        event="purchase_completed"
        props={{ handle, coach_id: coachId, session_id: sessionId ?? null }}
      />
      <Link href="/" className="mb-8 inline-flex items-center gap-2.5">
        <Image
          src="/Fitfo-VectorTrace-512.png"
          alt="FitFo"
          width={32}
          height={32}
          className="h-8 w-8"
          priority
        />
        <span className="text-[18px] font-bold tracking-tight text-text-primary">FitFo</span>
      </Link>
      <div className="w-full max-w-md rounded-3xl border border-border-soft bg-surface p-8 text-center">
        <div className="mx-auto flex h-14 w-14 items-center justify-center rounded-full bg-emerald-500/15 text-2xl">
          ✓
        </div>
        <h1 className="mt-5 text-[24px] font-bold tracking-[-0.03em] text-text-primary">
          You&apos;re in
        </h1>
        <p className="mt-3 text-[15px] leading-relaxed text-text-secondary">
          Payment received. Use the access code below in the Fitfo app to unlock your coaching.
        </p>

        {sessionId ? <ClaimCode sessionId={sessionId} /> : null}

        <Link
          href={`/${handle}`}
          className="mt-6 inline-flex h-11 items-center justify-center rounded-full bg-primary px-6 text-[14px] font-semibold text-black"
        >
          Back to coach page
        </Link>
      </div>
    </main>
  );
}
