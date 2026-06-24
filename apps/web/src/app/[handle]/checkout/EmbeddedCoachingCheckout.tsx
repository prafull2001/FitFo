"use client";

import { useEffect, useRef, useState } from "react";
import { Check, Loader2, Smartphone, UserPlus } from "lucide-react";

import { checkFitfoAccount, startCoachingCheckout } from "@/lib/coachingApi";
import { track } from "@/lib/analytics";
import { CoachingCheckoutForm } from "@/components/coaching/CoachingCheckoutForm";

type AccountMode = "have" | "new";
type LookupState =
  | { status: "idle" }
  | { status: "checking" }
  | { status: "found"; name: string | null }
  | { status: "notfound" }
  | { status: "error" };

/**
 * Right-hand payment surface for the full-page checkout. Two paths:
 *  • "I already use FitFo" → enter @username; after payment the webhook links
 *    the purchase to that account and coaching appears in their app (no code).
 *  • "I'm new to FitFo" → pay, then get a one-time claim code on the success
 *    page to redeem in the app.
 */
export function EmbeddedCoachingCheckout({
  handle,
  coachId,
}: {
  handle: string;
  coachId?: string | null;
}) {
  // Buyer reached the payment surface — the top of the checkout funnel.
  useEffect(() => {
    track("checkout_opened", { handle, coach_id: coachId });
  }, [handle, coachId]);

  const [mode, setMode] = useState<AccountMode | null>(null);
  const [username, setUsername] = useState("");
  const [lookup, setLookup] = useState<LookupState>({ status: "idle" });
  const [starting, setStarting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [session, setSession] = useState<{
    clientSecret: string;
    publishableKey: string;
  } | null>(null);

  // Debounced username availability lookup for the "have account" path.
  const debounceRef = useRef<number | null>(null);
  useEffect(() => {
    if (mode !== "have") return;
    const clean = username.trim().replace(/^@/, "");
    if (debounceRef.current) window.clearTimeout(debounceRef.current);
    if (clean.length < 3) {
      setLookup({ status: "idle" });
      return;
    }
    setLookup({ status: "checking" });
    debounceRef.current = window.setTimeout(() => {
      checkFitfoAccount(clean)
        .then((r) =>
          setLookup(r.found ? { status: "found", name: r.name ?? null } : { status: "notfound" }),
        )
        .catch(() => setLookup({ status: "error" }));
    }, 350);
    return () => {
      if (debounceRef.current) window.clearTimeout(debounceRef.current);
    };
  }, [username, mode]);

  const canContinue =
    mode === "new" || (mode === "have" && lookup.status === "found");

  const begin = async () => {
    if (starting || !canContinue) return;
    setStarting(true);
    setError(null);
    try {
      const res = await startCoachingCheckout(
        handle,
        mode === "have"
          ? { fitfoUsername: username.trim().replace(/^@/, "") }
          : undefined,
      );
      setSession({
        clientSecret: res.client_secret,
        publishableKey: res.publishable_key,
      });
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not start checkout.");
    } finally {
      setStarting(false);
    }
  };

  // ── Payment step ────────────────────────────────────────────────────────
  if (session) {
    return (
      <div className="min-h-[420px]">
        {mode === "have" ? (
          <div className="mb-4 flex items-start gap-2 rounded-xl border border-emerald-500/20 bg-emerald-500/10 px-3.5 py-2.5 text-[13px] leading-relaxed text-emerald-300">
            <Check size={15} strokeWidth={3} className="mt-0.5 shrink-0" />
            <span>
              Linking to{" "}
              <span className="font-semibold">@{username.trim().replace(/^@/, "")}</span>. Coaching
              unlocks in your app after payment.
            </span>
          </div>
        ) : null}
        <CoachingCheckoutForm
          clientSecret={session.clientSecret}
          publishableKey={session.publishableKey}
          handle={handle}
          coachId={coachId}
        />
      </div>
    );
  }

  // ── Account chooser step ──────────────────────────────────────────────────
  return (
    <div className="min-h-[420px]">
      <p className="text-[13px] font-semibold text-text-primary">
        Do you already use the FitFo app?
      </p>
      <div className="mt-3 grid gap-3 sm:grid-cols-2">
        <ChoiceCard
          icon={<Smartphone size={18} />}
          title="I use FitFo"
          desc="Link this to my account"
          active={mode === "have"}
          onClick={() => {
            setMode("have");
            setError(null);
          }}
        />
        <ChoiceCard
          icon={<UserPlus size={18} />}
          title="I'm new"
          desc="I'll get an access code"
          active={mode === "new"}
          onClick={() => {
            setMode("new");
            setError(null);
          }}
        />
      </div>

      {mode === "have" ? (
        <div className="mt-4">
          <label
            htmlFor="fitfo-username"
            className="text-[12px] font-medium text-text-muted"
          >
            Your FitFo username
          </label>
          <div className="mt-1.5 flex items-center overflow-hidden rounded-xl border border-white/8 bg-[#1c1613] focus-within:border-primary">
            <span className="pl-3.5 text-text-muted">@</span>
            <input
              id="fitfo-username"
              value={username}
              onChange={(e) => setUsername(e.target.value)}
              placeholder="yourname"
              autoComplete="off"
              autoCapitalize="none"
              spellCheck={false}
              className="min-w-0 flex-1 bg-transparent px-2 py-3 text-[15px] text-text-primary outline-none placeholder:text-text-muted"
            />
            <span className="pr-3.5">
              {lookup.status === "checking" ? (
                <Loader2 size={16} className="animate-spin text-text-muted" />
              ) : lookup.status === "found" ? (
                <Check size={16} strokeWidth={3} className="text-emerald-400" />
              ) : null}
            </span>
          </div>
          {lookup.status === "found" ? (
            <p className="mt-1.5 text-[12.5px] text-emerald-300">
              {lookup.name ? `Found you, ${lookup.name}!` : "Account found."}{" "}
              We&apos;ll add coaching to your app automatically.
            </p>
          ) : lookup.status === "notfound" ? (
            <p className="mt-1.5 text-[12.5px] text-amber-400">
              No FitFo account with that username. Double-check it, or choose “I&apos;m new”.
            </p>
          ) : lookup.status === "error" ? (
            <p className="mt-1.5 text-[12.5px] text-red-300">
              Couldn&apos;t check that right now. Try again.
            </p>
          ) : (
            <p className="mt-1.5 text-[12.5px] text-text-muted">
              Find it under Profile in the FitFo app.
            </p>
          )}
        </div>
      ) : null}

      {mode === "new" ? (
        <p className="mt-4 text-[13px] leading-relaxed text-text-secondary">
          No problem. After you pay we&apos;ll show a one-time access code. Download FitFo, create
          your account, and enter the code to unlock coaching.
        </p>
      ) : null}

      {error ? (
        <div className="mt-4 rounded-xl border border-red-500/30 bg-red-500/10 px-4 py-3 text-[13px] text-red-300">
          {error}
        </div>
      ) : null}

      <button
        type="button"
        disabled={!canContinue || starting}
        onClick={() => void begin()}
        className="mt-6 flex h-[52px] w-full items-center justify-center rounded-full bg-primary px-6 text-[16px] font-bold text-black transition-opacity hover:opacity-90 disabled:cursor-not-allowed disabled:opacity-50"
      >
        {starting ? (
          <Loader2 size={20} className="animate-spin" />
        ) : (
          "Continue to payment"
        )}
      </button>
    </div>
  );
}

function ChoiceCard({
  icon,
  title,
  desc,
  active,
  onClick,
}: {
  icon: React.ReactNode;
  title: string;
  desc: string;
  active: boolean;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      className={`flex flex-col gap-1 rounded-2xl border p-4 text-left transition ${
        active
          ? "border-primary bg-primary/10"
          : "border-white/8 bg-[#1c1613] hover:border-white/20"
      }`}
    >
      <span
        className={`flex h-9 w-9 items-center justify-center rounded-full ${
          active ? "bg-primary text-black" : "bg-white/8 text-text-secondary"
        }`}
      >
        {icon}
      </span>
      <span className="mt-1 text-[14px] font-semibold text-text-primary">{title}</span>
      <span className="text-[12.5px] text-text-muted">{desc}</span>
    </button>
  );
}
