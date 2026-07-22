/** Stripe Connect payouts — visible beta safety notice (all coaches). */
export function PayoutsBetaWarning({ className = "" }: { className?: string }) {
  return (
    <div
      className={`rounded-xl border-2 border-yellow-500 bg-yellow-500/15 px-4 py-4 ${className}`.trim()}
      role="alert"
    >
      <p className="text-sm font-bold uppercase tracking-wide text-yellow-300">
        Beta — do not link or click yet
      </p>
      <p className="mt-2 text-[13px] leading-relaxed text-yellow-100/95">
        Stripe payouts are in beta testing. Do not connect your bank account yet — clicking
        can result in loss of payments. Internal testing only for now.
      </p>
    </div>
  );
}
