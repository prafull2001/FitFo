"use client";

import { useEffect } from "react";

import Image from "next/image";

import { trackIosClicked, trackLandingPageOpened } from "@/lib/analytics";
import {
  APP_STORE_URL,
  FITFO_SCHEME_OPEN_URL,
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

export default function OpenAppLanding() {
  useEffect(() => {
    trackLandingPageOpened("open_app", { page: "open_app" });
    window.location.href = FITFO_SCHEME_OPEN_URL;
    const fallback = storeFallbackHref();
    if (!fallback) {
      return;
    }
    const id = window.setTimeout(() => {
      window.location.replace(fallback);
    }, 1200);
    return () => window.clearTimeout(id);
  }, []);

  return (
    <main className="relative flex min-h-dvh w-full flex-col overflow-hidden bg-bg">
      <div className="pointer-events-none absolute inset-0 bg-[radial-gradient(ellipse_at_50%_28%,rgba(255,90,20,0.22),transparent_58%)]" />

      <div className="relative z-10 mx-auto flex min-h-dvh w-full max-w-lg flex-col px-6 pb-[max(1.5rem,env(safe-area-inset-bottom))] pt-[max(1.5rem,env(safe-area-inset-top))]">
        <header className="flex flex-col items-center pt-4 text-center sm:pt-8">
          <Image
            src={SITE_LOGO_SRC}
            alt="Fitfo"
            width={112}
            height={112}
            className="rounded-[28px] shadow-lg shadow-black/40"
            priority
          />
          <p className="mt-8 text-sm font-semibold tracking-wide text-primary">
            Opening Fitfo…
          </p>
          <h1 className="mt-3 text-[34px] font-bold tracking-tight text-text-primary sm:text-4xl">
            Get the Fitfo app
          </h1>
          <p className="mt-3 max-w-md text-pretty text-[15px] leading-relaxed text-text-secondary">
            If Fitfo doesn&apos;t open automatically, tap the button below. On
            TikTok-style browsers, HTTPS links behave more reliably than custom
            URL schemes. That&apos;s why you landed here before the store.
          </p>
        </header>

        <div className="flex-1" aria-hidden />

        <nav className="mx-auto flex w-full max-w-sm flex-col gap-3 pb-2">
          <a
            href={FITFO_SCHEME_OPEN_URL}
            className="rounded-2xl bg-primary px-5 py-4 text-center text-base font-bold text-black transition-colors hover:bg-primary-bright"
          >
            Open in app
          </a>
          <a
            href={APP_STORE_URL}
            onClick={() => trackIosClicked({ page: "open_app" })}
            className="rounded-2xl border border-border-soft bg-surface-muted px-5 py-3.5 text-center text-base font-medium text-text-primary transition-colors hover:border-primary/35 hover:bg-surface-raised"
          >
            Download on the App Store
          </a>
          <a
            href={PLAY_STORE_URL}
            className="rounded-2xl border border-border-soft bg-surface-muted px-5 py-3.5 text-center text-base font-medium text-text-primary transition-colors hover:border-primary/35 hover:bg-surface-raised"
          >
            Get it on Google Play
          </a>
          <a
            href={SITE_URL}
            className="py-2 text-center text-sm text-text-muted underline-offset-4 hover:text-primary-soft-text hover:underline"
          >
            Go to fitfo.app
          </a>
        </nav>

        <noscript>
          <p className="mt-4 text-center text-sm text-text-secondary">
            JavaScript is off. Continue to{" "}
            <a href={APP_STORE_URL} className="text-primary">
              Fitfo on the App Store
            </a>{" "}
            or{" "}
            <a href={PLAY_STORE_URL} className="text-primary">
              Google Play
            </a>
            .
          </p>
        </noscript>
      </div>
    </main>
  );
}
