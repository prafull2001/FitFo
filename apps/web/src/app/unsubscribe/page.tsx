"use client";

import Image from "next/image";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { Loader2 } from "lucide-react";
import { Suspense, useEffect, useState, type ReactNode } from "react";

import { SITE_ICON_SRC } from "@/lib/siteUrls";

// Same base-URL pattern every browser-facing API client in apps/web/src/lib
// uses (coachingApi.ts, publicLiveApi.ts, exercisesApi.ts, …): read
// NEXT_PUBLIC_API_URL, fall back to the local API for dev. This page hits
// apps/api/app/routers/lead_drip_public.py directly (not the /coaching
// gateway — that router lives at its own /unsubscribe prefix).
const API_BASE = process.env.NEXT_PUBLIC_API_URL || "http://localhost:8000";

type CheckResponse = { valid: boolean; email: string | null };
type UnsubscribeResponse = { ok: boolean; email?: string; already?: boolean };

type ViewState =
  | { status: "loading" }
  | { status: "invalid" }
  | { status: "error" }
  | { status: "ready"; email: string }
  | { status: "done"; email: string };

// useSearchParams() opts this tree out of static rendering unless it sits
// under a <Suspense> boundary — Next 16 build fails without this wrapper.
export default function UnsubscribePage() {
  return (
    <Suspense
      fallback={
        <Shell>
          <LoadingCard />
        </Shell>
      }
    >
      <UnsubscribeContent />
    </Suspense>
  );
}

function UnsubscribeContent() {
  const searchParams = useSearchParams();
  const token = (searchParams.get("t") || "").trim();

  const [view, setView] = useState<ViewState>({ status: "loading" });
  const [submitting, setSubmitting] = useState(false);

  useEffect(() => {
    if (!token) {
      setView({ status: "invalid" });
      return;
    }
    let cancelled = false;
    (async () => {
      try {
        const res = await fetch(
          `${API_BASE}/unsubscribe/check?t=${encodeURIComponent(token)}`,
          { cache: "no-store" },
        );
        const body = (await res.json().catch(() => null)) as CheckResponse | null;
        if (cancelled) return;
        if (!res.ok || !body?.valid || !body.email) {
          setView({ status: "invalid" });
          return;
        }
        setView({ status: "ready", email: body.email });
      } catch {
        if (!cancelled) setView({ status: "error" });
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [token]);

  const confirmUnsubscribe = async () => {
    if (view.status !== "ready" || submitting) return;
    setSubmitting(true);
    try {
      const res = await fetch(`${API_BASE}/unsubscribe/email`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ token }),
      });
      const body = (await res.json().catch(() => null)) as UnsubscribeResponse | null;
      if (!res.ok || !body?.ok) {
        // A token that checked out fine but fails to unsubscribe a moment
        // later (rare, but possible if it's consumed elsewhere first) reads
        // the same as "no longer valid" — never a leaking error message.
        setView({ status: "invalid" });
        return;
      }
      setView({ status: "done", email: body.email || view.email });
    } catch {
      setView({ status: "error" });
    } finally {
      setSubmitting(false);
    }
  };

  if (view.status === "loading") {
    return (
      <Shell>
        <LoadingCard />
      </Shell>
    );
  }

  if (view.status === "invalid") {
    return (
      <Shell>
        <Eyebrow>Unsubscribe</Eyebrow>
        <Heading>This link has expired or is no longer valid.</Heading>
        <Body>
          It may have already been used, or the link was copied incorrectly.
        </Body>
        <HomeLink />
      </Shell>
    );
  }

  if (view.status === "error") {
    return (
      <Shell>
        <Eyebrow>Unsubscribe</Eyebrow>
        <Heading>Something went wrong.</Heading>
        <Body>
          We couldn&apos;t load this page. Try again in a moment, or email{" "}
          <a
            href="mailto:support@fitfo.app"
            className="text-primary underline underline-offset-4"
          >
            support@fitfo.app
          </a>
          .
        </Body>
        <HomeLink />
      </Shell>
    );
  }

  if (view.status === "done") {
    return (
      <Shell>
        <Eyebrow>Unsubscribed</Eyebrow>
        <Heading>You&apos;re unsubscribed.</Heading>
        <Body>You won&apos;t get any more emails from us.</Body>
        <SupportLine />
        <HomeLink />
      </Shell>
    );
  }

  // view.status === "ready"
  return (
    <Shell>
      <Eyebrow>Unsubscribe</Eyebrow>
      <Heading>Stop these emails?</Heading>
      <Body>
        You&apos;re unsubscribing{" "}
        <span className="text-white">{view.email}</span> from this email
        sequence.
      </Body>
      <button
        type="button"
        onClick={() => void confirmUnsubscribe()}
        disabled={submitting}
        className="cta-lift mt-7 inline-flex items-center justify-center gap-2 rounded-xl bg-primary px-6 py-3.5 text-[15px] font-bold text-white shadow disabled:cursor-not-allowed disabled:opacity-60"
        style={{ fontFamily: "var(--font-display)" }}
      >
        {submitting ? <Loader2 className="h-4 w-4 animate-spin" /> : null}
        {submitting ? "Unsubscribing…" : "Unsubscribe me"}
      </button>
      <SupportLine />
    </Shell>
  );
}

// ---------------------------------------------------------------------------
// Shared shell + typography — mirrors the coach storefront visual language
// (apps/web/src/app/[handle]/coachBrand.tsx): near-black gradient, orange
// primary accent, uppercase letter-spaced eyebrow, tight-tracking display
// heading.
// ---------------------------------------------------------------------------
function Shell({ children }: { children: ReactNode }) {
  return (
    <main className="relative flex min-h-screen flex-col items-center justify-center overflow-hidden bg-linear-to-br from-[#1a1208] via-[#15100c] to-[#0e0e10] px-6 py-16 sm:px-10">
      <div className="pointer-events-none absolute -left-24 -top-24 h-72 w-72 rounded-full bg-primary/20 blur-3xl" />
      <div className="pointer-events-none absolute -bottom-28 -right-16 h-72 w-72 rounded-full bg-primary/10 blur-3xl" />
      <div className="relative w-full max-w-md text-center">
        <Image
          src={SITE_ICON_SRC}
          alt="FitFo"
          width={40}
          height={40}
          className="mx-auto h-10 w-10"
          priority
        />
        <div className="mt-10">{children}</div>
      </div>
    </main>
  );
}

function Eyebrow({ children }: { children: ReactNode }) {
  return (
    <p className="text-[12px] font-bold uppercase tracking-[0.2em] text-primary">
      {children}
    </p>
  );
}

function Heading({ children }: { children: ReactNode }) {
  return (
    <h1
      className="mt-2.5 text-[28px] font-bold leading-[1.1] tracking-[-0.03em] text-white sm:text-[34px]"
      style={{ fontFamily: "var(--font-display)" }}
    >
      {children}
    </h1>
  );
}

function Body({ children }: { children: ReactNode }) {
  return (
    <p className="mt-4 text-[14px] leading-relaxed text-text-secondary">
      {children}
    </p>
  );
}

function SupportLine() {
  return (
    <p className="mt-8 text-[12px] text-text-muted">
      Change your mind? Email{" "}
      <a
        href="mailto:support@fitfo.app"
        className="text-text-secondary underline underline-offset-4 hover:text-white"
      >
        support@fitfo.app
      </a>{" "}
      to start hearing from us again.
    </p>
  );
}

function HomeLink() {
  return (
    <Link
      href="/"
      className="mt-8 inline-block text-[13px] font-medium text-text-secondary underline underline-offset-4 hover:text-white"
    >
      Back to fitfo.app
    </Link>
  );
}

function LoadingCard() {
  return (
    <div className="flex flex-col items-center gap-3">
      <Loader2 className="h-6 w-6 animate-spin text-primary" />
      <p className="text-[13px] text-text-muted">Loading…</p>
    </div>
  );
}
