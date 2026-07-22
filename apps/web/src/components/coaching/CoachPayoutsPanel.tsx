"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import Link from "next/link";

import {
  CoachingApiError,
  fetchCoachProfile,
  fetchConnectStatus,
  fetchMyEarnings,
  fetchMyPartnership,
  proposePartnershipSplit,
  requestMyPayout,
  respondPartnershipSplit,
  startConnectOnboarding,
  type CoachProfile,
  type ConnectStatus,
  type EarningsSummary,
  type PartnershipView,
} from "@/lib/coachingApi";
import {
  COACHING_PAYOUTS_BETA_MESSAGE,
  isJacobOrNunoCoach,
} from "@/lib/coachingPayoutsBeta";

function money(cents: number, currency = "USD"): string {
  return new Intl.NumberFormat("en-US", {
    style: "currency",
    currency: currency.toUpperCase(),
  }).format((cents || 0) / 100);
}

function fmtDate(iso: string | null | undefined): string {
  if (!iso) return "—";
  const d = new Date(iso);
  return Number.isFinite(d.getTime())
    ? d.toLocaleDateString("en-US", { month: "short", day: "numeric" })
    : "—";
}

function daysUntil(iso: string | null | undefined): number | null {
  if (!iso) return null;
  const d = new Date(iso).getTime();
  if (!Number.isFinite(d)) return null;
  return Math.max(0, Math.ceil((d - Date.now()) / (24 * 3600 * 1000)));
}

function Stat({
  label,
  value,
  sub,
}: {
  label: string;
  value: string;
  sub?: string | null;
}) {
  return (
    <div className="rounded-lg border border-border-soft bg-surface-muted p-4">
      <p className="text-[10px] font-medium uppercase tracking-wide text-text-muted">
        {label}
      </p>
      <p className="mt-1 text-xl font-semibold text-text-primary">{value}</p>
      {sub ? <p className="mt-0.5 text-[11px] text-text-muted">{sub}</p> : null}
    </div>
  );
}

export function CoachPayoutsPanel() {
  const [earnings, setEarnings] = useState<EarningsSummary | null>(null);
  const [connect, setConnect] = useState<ConnectStatus | null>(null);
  const [partnership, setPartnership] = useState<PartnershipView | null>(null);
  const [coach, setCoach] = useState<CoachProfile | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [splitPct, setSplitPct] = useState<string>("");

  const load = useCallback(async () => {
    setError(null);
    try {
      // Load independently so one failing endpoint doesn't blank the whole tab.
      const [eRes, cRes, pRes, coachRes] = await Promise.allSettled([
        fetchMyEarnings(),
        fetchConnectStatus(),
        fetchMyPartnership(),
        fetchCoachProfile(),
      ]);
      const failures: string[] = [];
      if (eRes.status === "fulfilled") {
        setEarnings(eRes.value);
      } else {
        failures.push(
          eRes.reason instanceof Error ? eRes.reason.message : "Could not load earnings.",
        );
      }
      if (cRes.status === "fulfilled") {
        setConnect(cRes.value);
      } else {
        failures.push(
          cRes.reason instanceof Error
            ? cRes.reason.message
            : "Could not load payout account status.",
        );
      }
      if (pRes.status === "fulfilled") {
        setPartnership(pRes.value);
      }
      if (coachRes.status === "fulfilled") {
        setCoach(coachRes.value.coach);
      }
      // Partnership is optional (solo coaches); don't surface its errors alone.
      if (failures.length > 0) {
        const first = failures[0] || "Could not load payouts.";
        if (
          (eRes.status === "rejected" &&
            eRes.reason instanceof CoachingApiError &&
            eRes.reason.status === 401) ||
          (cRes.status === "rejected" &&
            cRes.reason instanceof CoachingApiError &&
            cRes.reason.status === 401)
        ) {
          setError("signin");
        } else {
          setError(first);
        }
      }
    } catch (err) {
      if (err instanceof CoachingApiError && err.status === 401) {
        setError("signin");
      } else {
        setError(err instanceof Error ? err.message : "Could not load payouts.");
      }
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  useEffect(() => {
    // Back from Stripe hosted onboarding (?stripe=return|refresh): re-sync.
    if (typeof window === "undefined") return;
    const params = new URLSearchParams(window.location.search);
    if (params.get("stripe")) {
      params.delete("stripe");
      const qs = params.toString();
      window.history.replaceState(
        {},
        "",
        `${window.location.pathname}${qs ? `?${qs}` : ""}`,
      );
      void load();
    }
  }, [load]);

  const onConnect = useCallback(async () => {
    if (!isJacobOrNunoCoach(coach ?? {})) {
      return;
    }
    setBusy("connect");
    setError(null);
    try {
      const { url } = await startConnectOnboarding();
      window.location.href = url;
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not start onboarding.");
      setBusy(null);
    }
  }, [coach]);

  const onRequestPayout = useCallback(async () => {
    if (!isJacobOrNunoCoach(coach ?? {})) {
      return;
    }
    setBusy("request");
    setNotice(null);
    setError(null);
    try {
      await requestMyPayout();
      setNotice(
        "Request sent — the FitFo team has been emailed and will review your payout.",
      );
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not send the request.");
    } finally {
      setBusy(null);
    }
  }, [coach, load]);

  const onProposeSplit = useCallback(async () => {
    if (!isJacobOrNunoCoach(coach ?? {})) {
      return;
    }
    const pct = Number(splitPct);
    if (!Number.isFinite(pct) || pct <= 0 || pct >= 100) {
      setError("Enter your share as a percentage between 1 and 99.");
      return;
    }
    setBusy("propose");
    setError(null);
    try {
      const view = await proposePartnershipSplit(Math.round(pct * 100));
      setPartnership(view);
      setSplitPct("");
      setNotice("Proposal sent — your partner has to accept before it applies.");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not propose the split.");
    } finally {
      setBusy(null);
    }
  }, [coach, splitPct]);

  const onRespond = useCallback(
    async (proposalId: string, accept: boolean) => {
      if (!isJacobOrNunoCoach(coach ?? {})) {
        return;
      }
      setBusy(accept ? "accept" : "reject");
      setError(null);
      try {
        const view = await respondPartnershipSplit(proposalId, accept);
        setPartnership(view);
        setNotice(accept ? "New split accepted — applies to future payments." : "Proposal rejected.");
      } catch (err) {
        setError(err instanceof Error ? err.message : "Could not update the proposal.");
      } finally {
        setBusy(null);
      }
    },
    [coach],
  );

  const payoutsBetaEnabled = isJacobOrNunoCoach(coach ?? {});

  const feePct = useMemo(
    () => ((earnings?.platform_fee_bps ?? 3000) / 100).toFixed(0),
    [earnings],
  );

  if (loading) {
    return (
      <div className="mx-auto max-w-3xl px-4 py-10 text-sm text-text-muted">
        Loading payouts…
      </div>
    );
  }

  if (error === "signin") {
    return (
      <div className="mx-auto max-w-3xl px-4 py-10">
        <p className="text-sm text-text-muted">
          Sign in to your coach dashboard first, then come back here.
        </p>
        <Link
          href="/coaching/dashboard"
          className="mt-3 inline-block rounded-lg bg-text-primary px-4 py-2 text-sm font-semibold text-bg"
        >
          Go to coach dashboard
        </Link>
      </div>
    );
  }

  const pendingDays = daysUntil(earnings?.next_release_at);
  const proposal = partnership?.proposal ?? null;
  const duo = partnership?.partnership ?? null;

  return (
    <div className="mx-auto max-w-3xl space-y-6 px-4 py-8">
      <div>
        <h1 className="text-xl font-bold text-text-primary">Payouts</h1>
        <p className="mt-1 text-sm text-text-muted">
          You keep {100 - Number(feePct)}% of every sale (FitFo fee: {feePct}%).
          Earnings are held for {earnings?.escrow_days ?? 8} days after each
          payment, then deposited automatically to your Stripe account.
        </p>
      </div>

      {!payoutsBetaEnabled ? (
        <div className="rounded-xl border-2 border-amber-400 bg-amber-50 px-4 py-4 text-center">
          <p className="text-base font-bold uppercase tracking-wide text-amber-900">
            Do not click
          </p>
          <p className="mt-2 text-sm font-medium text-amber-900">
            {COACHING_PAYOUTS_BETA_MESSAGE}
          </p>
        </div>
      ) : null}

      {error && error !== "signin" ? (
        <div className="rounded-lg border border-red-300 bg-red-50 px-3 py-2 text-sm text-red-700">
          {error}
        </div>
      ) : null}
      {notice ? (
        <div className="rounded-lg border border-border-soft bg-surface-muted px-3 py-2 text-sm text-text-primary">
          {notice}
        </div>
      ) : null}

      {/* Payout account */}
      <section className="rounded-xl border border-border-soft bg-surface p-4">
        <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <div>
            <h2 className="text-sm font-semibold text-text-primary">
              Payout account
            </h2>
            <p className="mt-0.5 text-[12px] text-text-muted">
              {connect?.payouts_enabled
                ? "Your Stripe account is active — deposits go straight to your bank."
                : connect?.connected
                  ? "Onboarding started but not finished — complete it to receive deposits."
                  : "Connect a Stripe account (US) to receive automatic deposits."}
            </p>
            {connect?.payouts_frozen ? (
              <p className="mt-1 text-[12px] font-medium text-amber-600">
                Payouts are currently paused by FitFo — contact support@fitfo.app.
              </p>
            ) : null}
            {connect?.payouts_enabled &&
            earnings?.connect?.bank_verification?.status === "sent" ? (
              <p className="mt-1 text-[12px] text-emerald-600">
                We sent a $0.05 test deposit to verify your bank account — look
                for it within 1–2 business days.
              </p>
            ) : null}
          </div>
          <div className="flex items-center gap-2">
            <span
              className={`rounded-full px-2 py-0.5 text-[11px] font-semibold ${
                connect?.payouts_enabled
                  ? "bg-emerald-100 text-emerald-700"
                  : "bg-amber-100 text-amber-700"
              }`}
            >
              {connect?.payouts_enabled
                ? "Active"
                : connect?.connected
                  ? connect.status
                  : "Not connected"}
            </span>
            <button
              type="button"
              onClick={() => void onConnect()}
              disabled={busy === "connect" || !payoutsBetaEnabled}
              className="rounded-lg bg-text-primary px-3 py-1.5 text-[13px] font-semibold text-bg disabled:cursor-not-allowed disabled:opacity-50"
            >
              {busy === "connect"
                ? "Opening…"
                : connect?.payouts_enabled
                  ? "Manage"
                  : connect?.connected
                    ? "Finish setup"
                    : "Set up payouts"}
            </button>
          </div>
        </div>
      </section>

      {/* Earnings buckets */}
      <section className="grid gap-3 sm:grid-cols-3">
        <Stat
          label="Available"
          value={money(earnings?.available_cents ?? 0)}
          sub="Deposited to your Stripe account"
        />
        <Stat
          label="Pending escrow"
          value={money(earnings?.pending_cents ?? 0)}
          sub={
            earnings?.next_release_at
              ? `Deposits by ${fmtDate(earnings.next_release_at)}${
                  pendingDays !== null ? ` (${pendingDays} day${pendingDays === 1 ? "" : "s"})` : ""
                }`
              : "Nothing waiting"
          }
        />
        <Stat
          label="On hold by FitFo"
          value={money(earnings?.on_hold_cents ?? 0)}
          sub="Needs FitFo approval to release"
        />
      </section>

      {/* On-hold request flow */}
      {(earnings?.on_hold_cents ?? 0) > 0 ? (
        <section className="rounded-xl border border-border-soft bg-surface p-4">
          <h2 className="text-sm font-semibold text-text-primary">
            Money on hold
          </h2>
          <p className="mt-1 text-[12px] text-text-muted">
            {money(earnings?.on_hold_cents ?? 0)} is held by FitFo (earnings from
            before payouts were set up, or paused amounts). Request a payout and
            the team will review it.
          </p>
          {earnings?.payout_request ? (
            <p className="mt-2 text-[12px] font-medium text-amber-600">
              Request for {money(earnings.payout_request.amount_cents)} sent{" "}
              {fmtDate(earnings.payout_request.created_at)} — pending review.
            </p>
          ) : (
            <button
              type="button"
              onClick={() => void onRequestPayout()}
              disabled={busy === "request" || !payoutsBetaEnabled}
              className="mt-3 rounded-lg bg-text-primary px-3 py-1.5 text-[13px] font-semibold text-bg disabled:cursor-not-allowed disabled:opacity-50"
            >
              {busy === "request" ? "Sending…" : "Request payout"}
            </button>
          )}
        </section>
      ) : null}

      {/* Upcoming deposits */}
      {earnings?.pending?.length ? (
        <section className="rounded-xl border border-border-soft bg-surface p-4">
          <h2 className="text-sm font-semibold text-text-primary">
            Upcoming deposits
          </h2>
          <ul className="mt-2 divide-y divide-border-soft">
            {earnings.pending.map((row, i) => (
              <li
                key={i}
                className="flex items-center justify-between py-2 text-[13px]"
              >
                <span className="text-text-primary">
                  {money(row.amount_cents, row.currency)}
                </span>
                <span className="text-text-muted">
                  releases {fmtDate(row.release_at)}
                </span>
              </li>
            ))}
          </ul>
        </section>
      ) : null}

      {/* Partnership split */}
      {duo ? (
        <section className="rounded-xl border border-border-soft bg-surface p-4">
          <h2 className="text-sm font-semibold text-text-primary">
            Revenue split with {duo.partner.name}
          </h2>
          <p className="mt-1 text-[12px] text-text-muted">
            Every sale under either of you goes into a shared pool (after
            FitFo&apos;s {feePct}% fee). Current split: you{" "}
            <strong>{(duo.my_share_bps / 100).toFixed(0)}%</strong> ·{" "}
            {duo.partner.name}{" "}
            <strong>{(duo.partner_share_bps / 100).toFixed(0)}%</strong>. Changes
            need your partner&apos;s approval and only apply to future payments.
          </p>

          {proposal ? (
            proposal.proposed_by_me ? (
              <p className="mt-2 text-[12px] font-medium text-amber-600">
                Waiting on {duo.partner.name}: proposed you{" "}
                {(proposal.my_share_bps / 100).toFixed(0)}% /{" "}
                {(proposal.partner_share_bps / 100).toFixed(0)}%.
              </p>
            ) : (
              <div className="mt-3 rounded-lg border border-border-soft bg-surface-muted p-3">
                <p className="text-[13px] text-text-primary">
                  {duo.partner.name} proposed: you{" "}
                  <strong>{(proposal.my_share_bps / 100).toFixed(0)}%</strong> /
                  them{" "}
                  <strong>{(proposal.partner_share_bps / 100).toFixed(0)}%</strong>
                </p>
                <div className="mt-2 flex gap-2">
                  <button
                    type="button"
                    onClick={() => void onRespond(proposal.id, true)}
                    disabled={busy === "accept" || !payoutsBetaEnabled}
                    className="rounded-lg bg-text-primary px-3 py-1.5 text-[13px] font-semibold text-bg disabled:cursor-not-allowed disabled:opacity-50"
                  >
                    Accept
                  </button>
                  <button
                    type="button"
                    onClick={() => void onRespond(proposal.id, false)}
                    disabled={busy === "reject" || !payoutsBetaEnabled}
                    className="rounded-lg border border-border-soft px-3 py-1.5 text-[13px] font-semibold text-text-primary disabled:cursor-not-allowed disabled:opacity-50"
                  >
                    Reject
                  </button>
                </div>
              </div>
            )
          ) : (
            <div className="mt-3 flex items-center gap-2">
              <input
                type="number"
                min={1}
                max={99}
                value={splitPct}
                onChange={(e) => setSplitPct(e.target.value)}
                placeholder="Your %"
                disabled={!payoutsBetaEnabled}
                className="w-24 rounded-lg border border-border-soft bg-surface-muted px-2 py-1.5 text-[13px] text-text-primary disabled:cursor-not-allowed disabled:opacity-50"
              />
              <button
                type="button"
                onClick={() => void onProposeSplit()}
                disabled={busy === "propose" || !splitPct || !payoutsBetaEnabled}
                className="rounded-lg border border-border-soft px-3 py-1.5 text-[13px] font-semibold text-text-primary disabled:cursor-not-allowed disabled:opacity-50"
              >
                {busy === "propose" ? "Sending…" : "Propose new split"}
              </button>
            </div>
          )}
        </section>
      ) : null}
    </div>
  );
}
