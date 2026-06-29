"use client";

import Image from "next/image";
import { useSearchParams } from "next/navigation";
import { Loader2 } from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";

import { CoachingCheckoutForm } from "@/components/coaching/CoachingCheckoutForm";
import {
  launchClick,
  launchOpen,
  startLaunchCheckout,
  type LaunchState,
} from "@/lib/coachingApi";
import { OPEN_APP_WEB_PATH, SITE_LOGO_SRC } from "@/lib/siteUrls";

const DISPLAY_FONT = "var(--font-clash), var(--font-sans), sans-serif";

type Session = { clientSecret: string; publishableKey: string };

export function LaunchFlow() {
  const searchParams = useSearchParams();
  const token = (searchParams.get("u") || "").trim();
  const returnedFromPay = searchParams.get("paid") === "1";

  const [state, setState] = useState<LaunchState | null>(null);
  const [loadFailed, setLoadFailed] = useState(false);
  const [androidNoted, setAndroidNoted] = useState(false);
  const [payOpen, setPayOpen] = useState(false);
  const [payBusy, setPayBusy] = useState(false);
  const [payError, setPayError] = useState<string | null>(null);
  const [session, setSession] = useState<Session | null>(null);
  const pollRef = useRef<number | null>(null);

  // Stamp "opened" + load funnel state. When the buyer returns from Stripe
  // (?paid=1) the webhook may lag, so poll until the access code lands.
  useEffect(() => {
    if (!token) {
      setLoadFailed(true);
      return;
    }
    let cancelled = false;

    const load = async () => {
      try {
        const next = await launchOpen(token);
        if (cancelled) return;
        setState(next);
        if (returnedFromPay && !next.access_code && pollRef.current === null) {
          pollRef.current = window.setInterval(async () => {
            try {
              const polled = await launchOpen(token);
              if (cancelled) return;
              setState(polled);
              if (polled.access_code && pollRef.current !== null) {
                window.clearInterval(pollRef.current);
                pollRef.current = null;
              }
            } catch {
              /* keep polling */
            }
          }, 2500);
        }
      } catch {
        if (!cancelled) setLoadFailed(true);
      }
    };
    void load();

    return () => {
      cancelled = true;
      if (pollRef.current !== null) {
        window.clearInterval(pollRef.current);
        pollRef.current = null;
      }
    };
  }, [token, returnedFromPay]);

  const onStoreClick = useCallback(
    (store: "ios" | "android") => {
      if (token) void launchClick(token, store).catch(() => {});
      if (store === "ios") {
        window.location.href = OPEN_APP_WEB_PATH;
      } else {
        setAndroidNoted(true);
      }
    },
    [token],
  );

  const onStartPay = useCallback(async () => {
    if (!token || payBusy) return;
    setPayBusy(true);
    setPayError(null);
    try {
      const res = await startLaunchCheckout(token);
      if (res.already_paid) {
        setState((s) =>
          s ? { ...s, paid: true, access_code: res.access_code ?? s.access_code } : s,
        );
        return;
      }
      if (res.client_secret && res.publishable_key) {
        setSession({
          clientSecret: res.client_secret,
          publishableKey: res.publishable_key,
        });
        setPayOpen(true);
      } else {
        setPayError("Could not start checkout. Try again.");
      }
    } catch {
      setPayError("Could not start checkout. Try again.");
    } finally {
      setPayBusy(false);
    }
  }, [token, payBusy]);

  const firstName = (state?.name || "").trim().split(" ")[0] || "";
  const paid = Boolean(state?.paid || state?.access_code);

  return (
    <div
      className="relative min-h-screen w-full overflow-hidden text-[#f5f5f4]"
      style={{ background: "#050406" }}
    >
      <div
        aria-hidden
        className="pointer-events-none absolute inset-0 z-0"
        style={{
          backgroundImage:
            "radial-gradient(ellipse 80% 55% at 50% -10%, rgba(255,110,50,.26) 0%, rgba(255,90,20,.07) 44%, transparent 72%), linear-gradient(180deg,#0b0708 0%,#050406 60%,#000 100%)",
          backgroundRepeat: "no-repeat",
        }}
      />

      <div className="relative z-10 mx-auto flex w-full max-w-[560px] flex-col px-5 pb-24 pt-10 sm:px-6">
        <div className="flex items-center justify-center gap-2.5">
          <Image
            src={SITE_LOGO_SRC}
            alt=""
            width={28}
            height={28}
            className="h-7 w-7 object-contain"
            style={{ filter: "drop-shadow(0 4px 14px rgba(255,90,20,.5))" }}
          />
          <span className="flex flex-col leading-none">
            <span className="text-base font-bold tracking-[-0.01em]">FitFo</span>
            <span className="mt-0.5 text-[9.5px] font-bold uppercase tracking-[0.2em] text-[#ff6a2c]">
              Coaching
            </span>
          </span>
        </div>

        {loadFailed ? (
          <div className="mt-20 text-center">
            <h1 className="text-2xl font-bold" style={{ fontFamily: DISPLAY_FONT }}>
              This launch link isn&apos;t valid
            </h1>
            <p className="mt-3 text-[15px] text-[#a1a1aa]">
              Double-check the link we texted you, or reply to that text and
              we&apos;ll send a fresh one.
            </p>
          </div>
        ) : !state ? (
          <div className="mt-24 flex items-center justify-center text-[#a1a1aa]">
            <Loader2 className="animate-spin" size={22} />
          </div>
        ) : paid ? (
          <AccessCodeView code={state.access_code} firstName={firstName} />
        ) : (
          <>
            <header className="mt-10 text-center">
              <span className="inline-flex items-center gap-2 rounded-full border border-primary/42 bg-primary/10 px-4 py-[7px] text-[11.5px] font-bold uppercase tracking-[0.16em] text-[#ff8a4c]">
                <span
                  className="h-2 w-2 rounded-full bg-[#ff6a2c]"
                  style={{ boxShadow: "0 0 10px rgba(255,106,44,.9)" }}
                />
                Launch is live
              </span>
              <h1
                className="mt-6 text-[clamp(1.9rem,6vw,2.8rem)] font-bold leading-[1.1] tracking-[-0.02em]"
                style={{ fontFamily: DISPLAY_FONT }}
              >
                {firstName ? `You're in, ${firstName}.` : "You're in."}
              </h1>
              <p className="mx-auto mt-3 max-w-[420px] text-[15px] leading-relaxed text-[#a1a1aa]">
                Two steps to start training with{" "}
                <strong className="text-[#e7e5e4]">Jacob &amp; Nuno</strong>: get the
                app, then lock your spot.
              </p>
            </header>

            <StepCard
              n={1}
              title="Get the FitFo app"
              body="You'll do your coaching, programming, and community here."
            >
              <div className="grid gap-2.5 sm:grid-cols-2">
                <button
                  type="button"
                  onClick={() => onStoreClick("ios")}
                  className="flex h-12 items-center justify-center rounded-xl bg-white px-4 text-[14px] font-semibold text-black transition hover:opacity-90"
                >
                  Download on iOS
                </button>
                <button
                  type="button"
                  onClick={() => onStoreClick("android")}
                  className="flex h-12 items-center justify-center rounded-xl border border-white/12 bg-white/4 px-4 text-[14px] font-semibold text-[#f5f5f4] transition hover:bg-white/[0.07]"
                >
                  Android
                </button>
              </div>
              {androidNoted ? (
                <p className="mt-2.5 text-[13px] text-[#ff8a4c]">
                  Android is coming soon — we&apos;ve noted your interest and
                  we&apos;ll text you the moment it&apos;s ready.
                </p>
              ) : null}
            </StepCard>

            <StepCard
              n={2}
              title="Start coaching — $100/mo"
              body={
                state.has_card
                  ? "Your card is already on file — confirm to start."
                  : "Add your card to start. Cancel anytime."
              }
            >
              {payOpen && session ? (
                <div className="mt-1">
                  <CoachingCheckoutForm
                    clientSecret={session.clientSecret}
                    publishableKey={session.publishableKey}
                    handle="jacob-and-nuno"
                  />
                </div>
              ) : (
                <>
                  <button
                    type="button"
                    onClick={onStartPay}
                    disabled={payBusy}
                    className="flex h-[52px] w-full items-center justify-center gap-2 rounded-2xl text-[16px] font-bold text-white transition hover:-translate-y-0.5 disabled:opacity-60"
                    style={{
                      background: "#ff5a14",
                      boxShadow: "0 14px 40px -14px rgba(255,90,20,.85)",
                    }}
                  >
                    {payBusy ? (
                      <Loader2 className="animate-spin" size={18} />
                    ) : state.has_card ? (
                      "Confirm & start — $100/mo"
                    ) : (
                      "Start — $100/mo"
                    )}
                  </button>
                  {payError ? (
                    <p className="mt-2.5 text-[13px] text-red-400">{payError}</p>
                  ) : null}
                </>
              )}
            </StepCard>
          </>
        )}
      </div>
    </div>
  );
}

function StepCard({
  n,
  title,
  body,
  children,
}: {
  n: number;
  title: string;
  body: string;
  children: React.ReactNode;
}) {
  return (
    <section className="mt-6 rounded-[20px] border border-white/8 bg-white/2 p-5">
      <div className="flex items-start gap-3">
        <span
          className="flex h-[34px] w-[34px] shrink-0 items-center justify-center rounded-full text-[14px] font-bold text-[#0a0604]"
          style={{ background: "#ff5a14" }}
        >
          {n}
        </span>
        <div>
          <h2 className="text-[17px] font-bold text-[#f5f5f4]">{title}</h2>
          <p className="mt-0.5 text-[13.5px] leading-relaxed text-[#a1a1aa]">{body}</p>
        </div>
      </div>
      <div className="mt-4">{children}</div>
    </section>
  );
}

function AccessCodeView({
  code,
  firstName,
}: {
  code: string | null;
  firstName: string;
}) {
  return (
    <div className="mt-12 text-center">
      <div className="relative mb-5 inline-flex">
        <span
          className="absolute -inset-3 rounded-full"
          style={{ background: "rgba(255,90,20,.32)", filter: "blur(22px)" }}
        />
        <span
          className="relative flex h-[62px] w-[62px] items-center justify-center rounded-full text-[28px] font-black text-[#0a0604]"
          style={{
            background: "#ff5a14",
            boxShadow: "0 10px 34px -8px rgba(255,90,20,.85)",
          }}
        >
          ✓
        </span>
      </div>
      <h1
        className="text-[clamp(1.8rem,6vw,2.6rem)] font-bold leading-[1.08] tracking-[-0.02em]"
        style={{ fontFamily: DISPLAY_FONT }}
      >
        {firstName ? `You're in, ${firstName}!` : "You're in!"}
      </h1>
      <p className="mx-auto mt-3 max-w-[400px] text-[15px] leading-relaxed text-[#a1a1aa]">
        Here&apos;s your access code for the Jacob &amp; Nuno community. Open the
        FitFo app, then enter it to join.
      </p>

      {code ? (
        <div
          className="mx-auto mt-6 w-full max-w-[320px] rounded-2xl border border-primary/40 px-6 py-5"
          style={{ background: "rgba(255,90,20,.08)" }}
        >
          <p className="text-[10.5px] font-bold uppercase tracking-[0.2em] text-[#ff8a4c]">
            Your access code
          </p>
          <p
            className="mt-2 select-all text-[30px] font-bold tracking-[0.12em] text-[#f5f5f4]"
            style={{ fontFamily: DISPLAY_FONT }}
          >
            {code}
          </p>
        </div>
      ) : (
        <div className="mx-auto mt-6 flex items-center justify-center gap-2 text-[#a1a1aa]">
          <Loader2 className="animate-spin" size={18} /> Generating your code…
        </div>
      )}

      <a
        href={OPEN_APP_WEB_PATH}
        className="mx-auto mt-7 flex h-[52px] w-full max-w-[320px] items-center justify-center rounded-2xl text-[16px] font-bold text-white transition hover:-translate-y-0.5"
        style={{
          background: "#ff5a14",
          boxShadow: "0 14px 40px -14px rgba(255,90,20,.85)",
        }}
      >
        Open the FitFo app
      </a>
    </div>
  );
}
