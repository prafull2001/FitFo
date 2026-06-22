import Link from "next/link";

export default async function CheckoutSuccessPage({
  params,
  searchParams,
}: {
  params: Promise<{ handle: string }>;
  searchParams: Promise<{ session_id?: string }>;
}) {
  const { handle } = await params;
  const { session_id: sessionId } = await searchParams;

  return (
    <main className="flex min-h-screen flex-col items-center justify-center bg-bg px-5 py-16">
      <div className="w-full max-w-md rounded-3xl border border-border-soft bg-surface p-8 text-center">
        <div className="mx-auto flex h-14 w-14 items-center justify-center rounded-full bg-emerald-500/15 text-2xl">
          ✓
        </div>
        <h1 className="mt-5 text-[24px] font-bold tracking-[-0.03em] text-text-primary">
          You&apos;re in
        </h1>
        <p className="mt-3 text-[15px] leading-relaxed text-text-secondary">
          Payment received. Open the Fitfo app and sign in with the same email you used at
          checkout to access your coaching.
        </p>
        {sessionId ? (
          <p className="mt-4 break-all text-[12px] text-text-muted">Reference: {sessionId}</p>
        ) : null}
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
