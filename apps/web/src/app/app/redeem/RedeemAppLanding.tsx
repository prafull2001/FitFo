"use client";

import { useEffect, useState } from "react";

import Image from "next/image";
import { useSearchParams } from "next/navigation";

import { FitFoAppShowcase } from "@/components/site/FitFoAppShowcase";
import { trackIosClicked, trackLandingPageOpened } from "@/lib/analytics";
import {
  APP_STORE_URL,
  buildRedeemSchemeUrl,
  PLAY_STORE_URL,
  SITE_LOGO_SRC,
  SITE_URL,
} from "@/lib/siteUrls";

function isMobileUa(): boolean {
  if (typeof navigator === "undefined") return false;
  return /iPhone|iPad|iPod|Android/u.test(navigator.userAgent);
}

function storeFallbackHref(): string {
  if (typeof navigator === "undefined") {
    return APP_STORE_URL;
  }
  const ua = navigator.userAgent;
  if (/iPhone|iPad|iPod/u.test(ua)) {
    return APP_STORE_URL;
  }
  if (/Android/u.test(ua) && PLAY_STORE_URL.length > 0) {
    return PLAY_STORE_URL;
  }
  return "";
}

export default function RedeemAppLanding() {
  const searchParams = useSearchParams();
  const code = (searchParams.get("code") || "").trim();
  const redeemUrl = code ? buildRedeemSchemeUrl(code) : null;
  const [opening, setOpening] = useState(false);

  useEffect(() => {
    trackLandingPageOpened("redeem_app", {
      page: "redeem_app",
      has_code: Boolean(code),
    });
    // Deep-link + store fallback only on phones — desktop stays on this page.
    if (!redeemUrl || !isMobileUa()) {
      return;
    }
    setOpening(true);
    window.location.href = redeemUrl;
    const fallback = storeFallbackHref();
    if (!fallback) {
      return;
    }
    const id = window.setTimeout(() => {
      window.location.replace(fallback);
    }, 1200);
    return () => window.clearTimeout(id);
  }, [code, redeemUrl]);

  return (
    <main className="relative min-h-dvh w-full overflow-hidden bg-[#070608] text-[#f5f5f4]">
      <div
        aria-hidden
        className="pointer-events-none absolute inset-0"
        style={{
          background:
            "radial-gradient(ellipse 70% 55% at 18% 35%, rgba(255,90,20,0.28), transparent 58%), radial-gradient(ellipse 50% 45% at 82% 55%, rgba(255,90,20,0.12), transparent 62%)",
        }}
      />
      <div
        aria-hidden
        className="pointer-events-none absolute inset-0 opacity-[0.035]"
        style={{
          backgroundImage:
            "url(\"data:image/svg+xml,%3Csvg viewBox='0 0 256 256' xmlns='http://www.w3.org/2000/svg'%3E%3Cfilter id='n'%3E%3CfeTurbulence type='fractalNoise' baseFrequency='0.85' numOctaves='4' stitchTiles='stitch'/%3E%3C/filter%3E%3Crect width='100%25' height='100%25' filter='url(%23n)'/%3E%3C/svg%3E\")",
        }}
      />

      <div className="relative z-10 mx-auto flex min-h-dvh w-full max-w-[1180px] flex-col px-5 pb-[max(1.5rem,env(safe-area-inset-bottom))] pt-[max(1.25rem,env(safe-area-inset-top))] sm:px-8 lg:px-10">
        <div className="grid flex-1 items-center gap-10 py-6 lg:grid-cols-[minmax(0,1fr)_minmax(280px,420px)] lg:gap-14 lg:py-10">
          {/* Left — claim copy + actions */}
          <section className="mx-auto flex w-full max-w-lg flex-col items-center text-center lg:mx-0 lg:max-w-xl lg:items-start lg:text-left">
            <Image
              src={SITE_LOGO_SRC}
              alt="Fitfo"
              width={88}
              height={88}
              className="rounded-[22px] shadow-[0_20px_50px_-18px_rgba(255,90,20,0.55)]"
              priority
            />

            <p className="mt-7 text-[13px] font-semibold uppercase tracking-[0.16em] text-[#ff6a2c]">
              {opening ? "Opening Fitfo…" : "Fitfo coaching"}
            </p>
            <h1 className="mt-3 text-[clamp(2.1rem,4.5vw,3.35rem)] font-bold leading-[1.05] tracking-[-0.03em] text-[#fafaf9]">
              Claim your access
            </h1>
            <p className="mt-4 max-w-md text-pretty text-[15px] leading-relaxed text-[#a1a1aa] lg:max-w-lg lg:text-[16px]">
              {code
                ? "We're opening the Fitfo app to claim your coaching access. Sign in or create an account and you're in. No need to type the code."
                : "This link is missing an access code. Open the link from your payment confirmation email, or enter the code manually in the Fitfo app under Coaching."}
            </p>

            {code ? (
              <div className="mt-6 inline-flex flex-col items-center gap-2 lg:items-start">
                <span className="text-[11px] font-semibold uppercase tracking-[0.14em] text-[#71717a]">
                  Your code
                </span>
                <p className="select-all rounded-2xl border border-[#ff6a2c]/35 bg-[#ff5a14]/12 px-5 py-3.5 font-mono text-[17px] font-bold tracking-[0.2em] text-[#fafaf9] shadow-[0_0_40px_-16px_rgba(255,90,20,0.65)]">
                  {code}
                </p>
              </div>
            ) : null}

            <nav className="mt-8 flex w-full max-w-sm flex-col gap-3 lg:max-w-[340px]">
              {redeemUrl ? (
                <a
                  href={redeemUrl}
                  className="rounded-2xl bg-[#ff5a14] px-5 py-4 text-center text-[16px] font-bold text-black shadow-[0_16px_40px_-14px_rgba(255,90,20,0.85)] transition hover:brightness-110 active:scale-[0.98]"
                >
                  Open in app
                </a>
              ) : null}
              <a
                href={APP_STORE_URL}
                onClick={() => trackIosClicked({ page: "redeem_app" })}
                className="rounded-2xl border border-white/12 bg-white/[0.04] px-5 py-3.5 text-center text-[15px] font-medium text-[#f5f5f4] transition hover:border-[#ff6a2c]/40 hover:bg-white/[0.07]"
              >
                Download on the App Store
              </a>
              <a
                href={PLAY_STORE_URL}
                className="rounded-2xl border border-white/12 bg-white/[0.04] px-5 py-3.5 text-center text-[15px] font-medium text-[#f5f5f4] transition hover:border-[#ff6a2c]/40 hover:bg-white/[0.07]"
              >
                Get it on Google Play
              </a>
              <a
                href={SITE_URL}
                className="py-1.5 text-center text-[13px] text-[#71717a] underline-offset-4 transition hover:text-[#ff8a4c] hover:underline lg:text-left"
              >
                Go to fitfo.app
              </a>
            </nav>
          </section>

          {/* Right — live app showcase */}
          <aside className="relative flex justify-center lg:justify-end">
            <div
              aria-hidden
              className="pointer-events-none absolute left-1/2 top-1/2 h-[min(520px,70vw)] w-[min(520px,70vw)] -translate-x-1/2 -translate-y-1/2 rounded-full bg-[#ff5a14]/15 blur-3xl"
            />
            <FitFoAppShowcase
              width={300}
              float="slow"
              compact
              className="relative scale-[0.92] sm:scale-100"
            />
          </aside>
        </div>
      </div>
    </main>
  );
}
