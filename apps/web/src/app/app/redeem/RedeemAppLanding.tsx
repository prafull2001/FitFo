"use client";

import { useEffect } from "react";

import Image from "next/image";
import { useSearchParams } from "next/navigation";

import { trackIosClicked, trackLandingPageOpened } from "@/lib/analytics";
import {
  APP_STORE_URL,
  buildRedeemSchemeUrl,
  PLAY_STORE_URL,
  SITE_LOGO_SRC,
  SITE_URL,
} from "@/lib/siteUrls";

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

  useEffect(() => {
    trackLandingPageOpened("redeem_app", {
      page: "redeem_app",
      has_code: Boolean(code),
    });
    if (!redeemUrl) {
      return;
    }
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
    <main className="mx-auto flex min-h-[calc(100dvh-4rem)] max-w-lg flex-col items-center justify-center gap-10 px-6 py-16 text-center">
      <Image
        src={SITE_LOGO_SRC}
        alt="Fitfo"
        width={120}
        height={120}
        className="rounded-3xl shadow-lg shadow-black/40"
        priority
      />

      <div className="space-y-3">
        <p className="text-sm font-semibold tracking-wide text-primary">
          Opening Fitfo…
        </p>
        <h1 className="text-3xl font-bold tracking-tight text-text-primary sm:text-4xl">
          Claim your access
        </h1>
        <p className="text-pretty text-text-secondary">
          {code
            ? "We're opening the Fitfo app to claim your coaching access. Sign in or create an account and you're in — no need to type the code."
            : "This link is missing an access code. Open the link from your payment confirmation email, or enter the code manually in the Fitfo app under Coaching."}
        </p>
        {code ? (
          <p className="font-mono text-sm tracking-[0.14em] text-text-muted">{code}</p>
        ) : null}
      </div>

      <nav className="flex w-full max-w-xs flex-col gap-3">
        {redeemUrl ? (
          <a
            href={redeemUrl}
            className="rounded-xl bg-primary px-5 py-3.5 text-center text-base font-semibold text-black transition-colors hover:bg-primary-bright"
          >
            Open in app
          </a>
        ) : null}
        <a
          href={APP_STORE_URL}
          onClick={() => trackIosClicked({ page: "redeem_app" })}
          className="rounded-xl border border-border-soft bg-surface-muted px-5 py-3.5 text-center text-base font-medium text-text-primary transition-colors hover:border-primary/35 hover:bg-surface-raised"
        >
          Download on the App Store
        </a>
        <a
          href={PLAY_STORE_URL}
          className="rounded-xl border border-border-soft bg-surface-muted px-5 py-3.5 text-center text-base font-medium text-text-primary transition-colors hover:border-primary/35 hover:bg-surface-raised"
        >
          Get it on Google Play
        </a>
        <a
          href={SITE_URL}
          className="mt-4 text-center text-sm text-text-muted underline-offset-4 hover:text-primary-soft-text hover:underline"
        >
          Go to fitfo.app
        </a>
      </nav>
    </main>
  );
}
