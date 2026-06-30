import Image from "next/image";
import Link from "next/link";

import { fetchStorefront } from "@/lib/coachingApi";
import { TrackPurchaseCompleted } from "@/components/analytics/TrackPurchaseCompleted";
import { CheckoutSuccess } from "./CheckoutSuccess";

export default async function CheckoutSuccessPage({
  params,
  searchParams,
}: {
  params: Promise<{ handle: string }>;
  searchParams: Promise<{ session_id?: string }>;
}) {
  const { handle } = await params;
  const { session_id: sessionId } = await searchParams;

  const store = await fetchStorefront(handle).catch(() => null);
  const coachId = store?.coach_id ?? null;
  const brandName = store?.brand_name ?? handle;

  return (
    <main className="flex min-h-screen flex-col items-center justify-center bg-bg px-5 py-16">
      <TrackPurchaseCompleted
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
        <CheckoutSuccess handle={handle} brandName={brandName} sessionId={sessionId} />
      </div>
    </main>
  );
}
