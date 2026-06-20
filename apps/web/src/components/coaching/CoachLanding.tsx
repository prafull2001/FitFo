export function CoachLanding() {
  return (
    <main className="flex flex-1 flex-col">
      <div className="mx-auto flex w-full max-w-2xl flex-1 flex-col justify-center px-5 py-16 sm:px-8 sm:py-24">
        <p className="text-[10px] font-bold uppercase tracking-[0.22em] text-primary">
          Fitfo for creators
        </p>
        <h1
          className="mt-3 text-[2.5rem] font-bold leading-[1.05] tracking-[-0.04em] text-text-primary sm:text-5xl"
          style={{ fontFamily: "var(--font-display)" }}
        >
          The business layer for fitness creators.
        </h1>
        <p className="mt-5 text-[15px] leading-relaxed text-text-secondary">
          We give fitness creators the coaching business they would never have time
          to build, run it for them, and take a cut while their community drives the
          sales.
        </p>
        <p className="mt-4 text-[15px] leading-relaxed text-text-secondary">
          Every fitness creator already has the audience. Fitfo gives them the app,
          product, and monetization engine. You bring the community. We build and run
          the business.
        </p>
        <p className="mt-4 text-[15px] leading-relaxed text-text-muted">
          You post. Fans train in Fitfo and buy your programs. Results become proof.
          More fans join. You earn more. You post more.
        </p>
      </div>
    </main>
  );
}
