"use client";

import Image from "next/image";
import { useSearchParams } from "next/navigation";
import { Loader2 } from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";

import { CoachingCheckoutForm } from "@/components/coaching/CoachingCheckoutForm";
import {
  trackAndroidClicked,
  trackCardHoldPaymentCompleted,
  trackCheckoutStarted,
  trackIosClicked,
  trackLandingPageOpened,
} from "@/lib/analytics";
import {
  launchClick,
  launchOpen,
  startLaunchCheckout,
  type LaunchState,
} from "@/lib/coachingApi";
import { OPEN_APP_WEB_PATH, SITE_LOGO_SRC, buildRedeemAppUrl } from "@/lib/siteUrls";

const DISPLAY_FONT = "var(--font-clash), var(--font-sans), sans-serif";

type Session = { clientSecret: string; publishableKey: string };

export function LaunchFlow() {
  const searchParams = useSearchParams();
  const token = (searchParams.get("u") || "").trim();
  const returnedFromPay = searchParams.get("paid") === "1";

  const [state, setState] = useState<LaunchState | null>(null);
  const [loadFailed, setLoadFailed] = useState(false);
  const [payOpen, setPayOpen] = useState(false);
  const [payBusy, setPayBusy] = useState(false);
  const [payError, setPayError] = useState<string | null>(null);
  const [session, setSession] = useState<Session | null>(null);
  const [nameInput, setNameInput] = useState("");
  const nameInitedRef = useRef(false);
  const pollRef = useRef<number | null>(null);

  // Seed the name field from the lead we already have on file (so they confirm
  // it's them); leave it editable and require it before they can pay.
  useEffect(() => {
    if (state && !nameInitedRef.current) {
      nameInitedRef.current = true;
      setNameInput((state.name || "").trim());
    }
  }, [state]);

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
        trackLandingPageOpened("launch_link", { source: "2on1_launch", token_present: true });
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

  useEffect(() => {
    if (!returnedFromPay || !state?.paid) return;
    trackCardHoldPaymentCompleted({
      source: "2on1_launch",
      handle: "launch",
      flow: "paid",
      page: "launch_link",
    });
  }, [returnedFromPay, state?.paid]);

  const onStartPay = useCallback(async () => {
    if (!token || payBusy) return;
    const cleanName = nameInput.trim();
    if (!cleanName) {
      setPayError("Add your name so we know who's joining.");
      return;
    }
    setPayBusy(true);
    setPayError(null);
    try {
      const res = await startLaunchCheckout(token, cleanName);
      if (res.already_paid) {
        setState((s) =>
          s ? { ...s, paid: true, access_code: res.access_code ?? s.access_code } : s,
        );
        return;
      }
      if (res.billing_scheduled) {
        setState((s) =>
          s
            ? {
                ...s,
                billing_scheduled: true,
                launch_at: res.launch_at ?? s.launch_at,
                has_card: true,
              }
            : s,
        );
        return;
      }
      if (res.client_secret && res.publishable_key) {
        trackCheckoutStarted({ source: "2on1_launch", handle: "launch" });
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
  }, [token, payBusy, nameInput]);

  const firstName =
    (nameInput || state?.name || "").trim().split(" ")[0] || "";
  const paid = Boolean(state?.paid || state?.access_code);
  const billingScheduled = Boolean(state?.billing_scheduled && !paid);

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
          <AccessCodeView
            code={state.access_code}
            firstName={firstName}
            token={token}
          />
        ) : billingScheduled ? (
          <>
            <header className="mt-10 text-center">
              <span className="inline-flex items-center gap-2 rounded-full border border-primary/42 bg-primary/10 px-4 py-[7px] text-[11.5px] font-bold uppercase tracking-[0.16em] text-[#ff8a4c]">
                Billing scheduled
              </span>
              <h1
                className="mt-6 text-[clamp(1.9rem,6vw,2.8rem)] font-bold leading-[1.1] tracking-[-0.02em]"
                style={{ fontFamily: DISPLAY_FONT }}
              >
                {firstName ? `You're set, ${firstName}.` : "You're set."}
              </h1>
              <p className="mx-auto mt-3 max-w-[420px] text-[15px] leading-relaxed text-[#a1a1aa]">
                Your card is on file. We&apos;ll charge{" "}
                <strong className="text-[#e7e5e4]">$100/mo on July 1</strong> and
                email your access code once payment clears.
              </p>
            </header>
            <SupportNote />
          </>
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
                Lock your founding spot with{" "}
                <strong className="text-[#e7e5e4]">Jacob &amp; Nuno</strong>. Pay
                now and we&apos;ll send your access code to get into the app.
              </p>
            </header>

            <StepCard
              n={1}
              title="Start coaching — $100/mo"
              body={
                state.has_card
                  ? "Your card is already on file — confirm to start. Cancel anytime."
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
                  <label
                    htmlFor="launch-name"
                    className="block text-[12px] font-semibold uppercase tracking-[0.12em] text-[#a1a1aa]"
                  >
                    Your name
                  </label>
                  <input
                    id="launch-name"
                    type="text"
                    value={nameInput}
                    onChange={(e) => setNameInput(e.target.value)}
                    placeholder="First and last name"
                    autoComplete="name"
                    className="mt-2 h-12 w-full rounded-xl border border-white/12 bg-white/4 px-4 text-[15px] text-[#f5f5f4] outline-none transition focus:border-primary/50"
                  />

                  <div className="mt-3 flex items-center gap-2 text-[13px]">
                    <span
                      className={`inline-flex h-5 w-5 items-center justify-center rounded-full text-[11px] font-bold ${
                        state.has_card
                          ? "bg-primary/20 text-[#ff8a4c]"
                          : "bg-white/8 text-[#a1a1aa]"
                      }`}
                    >
                      {state.has_card ? "✓" : "+"}
                    </span>
                    <span className="text-[#a1a1aa]">
                      {state.has_card
                        ? "Card on file from your reservation — you haven't been charged yet."
                        : "No card on file yet — you'll add one to pay."}
                    </span>
                  </div>

                  <button
                    type="button"
                    onClick={onStartPay}
                    disabled={payBusy || !nameInput.trim()}
                    className="mt-4 flex h-[52px] w-full items-center justify-center gap-2 rounded-2xl text-[16px] font-bold text-white transition hover:-translate-y-0.5 disabled:cursor-not-allowed disabled:opacity-60"
                    style={{
                      background: "#ff5a14",
                      boxShadow: "0 14px 40px -14px rgba(255,90,20,.85)",
                    }}
                  >
                    {payBusy ? (
                      <Loader2 className="animate-spin" size={18} />
                    ) : state.has_card ? (
                      "Confirm & pay — $100/mo"
                    ) : (
                      "Pay — $100/mo"
                    )}
                  </button>
                  {payError ? (
                    <p className="mt-2.5 text-[13px] text-red-400">{payError}</p>
                  ) : null}
                </>
              )}
            </StepCard>

            <p className="mt-5 text-center text-[13px] leading-relaxed text-[#71717a]">
              After payment we&apos;ll email your access code, then it&apos;s two
              steps: get the FitFo app, make an account, and enter your code to
              join the community.
            </p>

            <SupportNote />
          </>
        )}
      </div>
    </div>
  );
}

function SupportNote() {
  return (
    <p className="mx-auto mt-6 max-w-[420px] text-center text-[12.5px] leading-relaxed text-[#71717a]">
      Something off with your payment — like you put a card down and got charged
      by mistake? Email{" "}
      <a
        href="mailto:support@fitfo.app"
        className="font-semibold text-[#ff8a4c] underline-offset-2 hover:underline"
      >
        support@fitfo.app
      </a>{" "}
      and we&apos;ll fix it. We respond within the hour.
    </p>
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
  token,
}: {
  code: string | null;
  firstName: string;
  token: string;
}) {
  const [androidNoted, setAndroidNoted] = useState(false);

  const onStoreClick = useCallback(
    (store: "ios" | "android") => {
      if (store === "ios") {
        trackIosClicked({ page: "launch_link", source: "2on1_launch" });
      } else {
        trackAndroidClicked({ page: "launch_link", source: "2on1_launch" });
      }
      if (token) void launchClick(token, store).catch(() => {});
      if (store === "ios") {
        window.location.href = code ? buildRedeemAppUrl(code) : OPEN_APP_WEB_PATH;
      } else {
        setAndroidNoted(true);
      }
    },
    [token, code],
  );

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
        Payment confirmed — we also emailed you this access code. Get the FitFo
        app, make an account, then enter the code to join the{" "}
        <strong className="text-[#e7e5e4]">Jacob &amp; Nuno</strong> community.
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
          <a
            href={buildRedeemAppUrl(code)}
            className="mt-4 inline-flex h-11 w-full items-center justify-center rounded-xl bg-primary px-4 text-[14px] font-semibold text-black transition hover:brightness-110"
          >
            Claim in the FitFo app
          </a>
        </div>
      ) : (
        <div className="mx-auto mt-6 flex items-center justify-center gap-2 text-[#a1a1aa]">
          <Loader2 className="animate-spin" size={18} /> Generating your code…
        </div>
      )}

      <div className="mx-auto mt-7 w-full max-w-[360px] text-left">
        <p className="text-center text-[12px] font-bold uppercase tracking-[0.16em] text-[#71717a]">
          Get the app
        </p>
        <div className="mt-3 grid gap-2.5 sm:grid-cols-2">
          <button
            type="button"
            onClick={() => onStoreClick("ios")}
            className="flex h-12 items-center justify-center rounded-xl bg-white px-4 text-[14px] font-semibold text-black transition hover:opacity-90"
          >
            {code ? "Open on iOS" : "Download on iOS"}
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
          <p className="mt-2.5 text-center text-[13px] text-[#ff8a4c]">
            Android is coming soon — we&apos;ve noted your interest and we&apos;ll
            text you the moment it&apos;s ready.
          </p>
        ) : null}
      </div>

      <SupportNote />
    </div>
  );
}
