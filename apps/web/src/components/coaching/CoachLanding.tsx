import Link from "next/link";

export function CoachLanding() {
  return (
    <main className="flex flex-1 flex-col">
      <div className="mx-auto flex w-full max-w-lg flex-1 flex-col justify-center px-5 py-20 sm:px-8">
        <h1
          className="text-3xl font-bold tracking-tight text-text-primary sm:text-[2.35rem]"
          style={{ fontFamily: "var(--font-display)" }}
        >
          Coach dashboard
        </h1>
        <p className="mt-3 text-[15px] leading-relaxed text-text-secondary">
          Sign in to manage clients, programs, and check-ins.
        </p>
        <p className="mt-5 text-sm leading-relaxed text-text-muted">
          This is the coach side of FitFo. If you train athletes on the app,
          your roster and programming live here.
        </p>

        <div className="mt-9 flex flex-col gap-4 sm:flex-row sm:items-center sm:gap-6">
          <Link
            href="/coaching/dashboard"
            className="inline-flex w-fit rounded-xl bg-primary px-5 py-2.5 text-sm font-bold text-black transition hover:bg-primary-bright"
          >
            Sign in
          </Link>
          <Link
            href="/support"
            className="text-sm text-text-muted underline-offset-2 transition hover:text-text-primary hover:underline"
          >
            Help
          </Link>
        </div>
      </div>

      <footer className="border-t border-border-soft px-5 py-4 sm:px-8">
        <div className="mx-auto flex max-w-lg items-center justify-between gap-3 text-xs text-text-muted">
          <span>Coaches only</span>
          <Link href="/" className="transition hover:text-text-primary">
            FitFo app
          </Link>
        </div>
      </footer>
    </main>
  );
}
