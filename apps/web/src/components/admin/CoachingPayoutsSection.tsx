"use client";

import { useCallback, useEffect, useState } from "react";
import { X } from "lucide-react";

import { coachAdminApi } from "@/components/admin/coachAdminShared";

interface PayoutCoach {
  coach_id: string;
  coach_name: string;
  handle: string | null;
  email: string | null;
  currency: string;
  gross_cents: number;
  platform_fee_cents: number;
  stripe_fee_cents: number;
  platform_net_cents: number;
  net_cents: number;
  net_unpaid_cents: number;
  transactions: number;
}

interface PayoutTotals {
  gross_cents: number;
  platform_fee_cents: number;
  stripe_fee_cents: number;
  platform_net_cents: number;
  net_cents: number;
  net_unpaid_cents: number;
  transactions: number;
}

interface Transaction {
  id: string;
  coach_name: string;
  handle: string | null;
  kind: string;
  gross_cents: number;
  platform_fee_cents: number;
  stripe_fee_cents: number | null;
  net_cents: number;
  currency: string;
  status: string;
  buyer_email: string | null;
  paid_out_at: string | null;
  created_at: string;
}

function money(cents: number, currency = "USD"): string {
  return new Intl.NumberFormat("en-US", {
    style: "currency",
    currency: currency.toUpperCase(),
  }).format((cents || 0) / 100);
}

function fmtDate(iso: string): string {
  const d = new Date(iso);
  return Number.isFinite(d.getTime())
    ? d.toLocaleString("en-US", {
        month: "short",
        day: "numeric",
        hour: "numeric",
        minute: "2-digit",
      })
    : "—";
}

const KIND_LABEL: Record<string, string> = {
  one_time: "One-time",
  subscription_initial: "Sub · first",
  subscription_renewal: "Sub · renewal",
};

export function CoachingPayoutsSection() {
  const [coaches, setCoaches] = useState<PayoutCoach[]>([]);
  const [totals, setTotals] = useState<PayoutTotals | null>(null);
  const [txns, setTxns] = useState<Transaction[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [busyCoach, setBusyCoach] = useState<string | null>(null);
  const [markPaidTarget, setMarkPaidTarget] = useState<PayoutCoach | null>(null);
  const [payoutReference, setPayoutReference] = useState("");

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const [payouts, transactions] = await Promise.all([
        coachAdminApi<{ coaches: PayoutCoach[]; totals: PayoutTotals }>(
          "/api/admin/coaching/payouts",
        ),
        coachAdminApi<{ transactions: Transaction[] }>(
          "/api/admin/coaching/transactions?limit=200",
        ),
      ]);
      setCoaches(payouts.coaches);
      setTotals(payouts.totals);
      setTxns(transactions.transactions);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Failed to load payouts.");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const openMarkPaid = useCallback((coach: PayoutCoach) => {
    setPayoutReference("");
    setMarkPaidTarget(coach);
  }, []);

  const closeMarkPaid = useCallback(() => {
    if (busyCoach) return;
    setMarkPaidTarget(null);
    setPayoutReference("");
  }, [busyCoach]);

  const confirmMarkPaid = useCallback(async () => {
    if (!markPaidTarget) return;
    const coach = markPaidTarget;
    setBusyCoach(coach.coach_id);
    try {
      await coachAdminApi(`/api/admin/coaching/payouts/${coach.coach_id}/mark-paid`, {
        method: "POST",
        body: JSON.stringify({
          reference: payoutReference.trim() || undefined,
        }),
      });
      setMarkPaidTarget(null);
      setPayoutReference("");
      await load();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not mark paid.");
    } finally {
      setBusyCoach(null);
    }
  }, [load, markPaidTarget, payoutReference]);

  return (
    <div className="pb-10">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <p className="text-sm text-text-secondary">
          Earnings, platform fees, and creator payout status.
        </p>
        <button
          type="button"
          onClick={() => void load()}
          disabled={loading}
          className="rounded-lg border border-border-soft px-2.5 py-1 text-[11px] font-medium text-text-secondary transition hover:border-primary/40 hover:text-text-primary disabled:opacity-50"
        >
          {loading ? "Refreshing…" : "Refresh"}
        </button>
      </div>

      {error ? (
        <p className="mt-4 rounded-xl border border-red-500/30 bg-red-500/10 px-4 py-2.5 text-sm text-red-300">
          {error}
        </p>
      ) : null}

      {totals ? (
        <div className="mt-5 grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-6">
          <SummaryTile label="Gross collected" value={money(totals.gross_cents)} />
          <SummaryTile label="Platform fee (20%)" value={money(totals.platform_fee_cents)} />
          <SummaryTile label="Stripe fees" value={`-${money(totals.stripe_fee_cents)}`} />
          <SummaryTile
            label="True platform net"
            value={money(totals.platform_net_cents)}
            accent
          />
          <SummaryTile label="Owed to creators" value={money(totals.net_unpaid_cents)} />
          <SummaryTile label="Transactions" value={String(totals.transactions)} />
        </div>
      ) : null}

      <h2 className="mt-8 text-[11px] font-semibold uppercase tracking-wide text-text-muted">
        By creator
      </h2>
      <div className="mt-2 overflow-hidden rounded-2xl border border-border-soft bg-surface">
        <div className="overflow-x-auto">
          <table className="w-full text-left text-sm">
            <thead className="bg-surface-muted/40 text-[11px] font-semibold uppercase tracking-wide text-text-muted">
              <tr className="border-b border-border-soft">
                <th className="px-4 py-2.5 font-medium">Creator</th>
                <th className="px-4 py-2.5 font-medium text-right">Gross</th>
                <th className="px-4 py-2.5 font-medium text-right">Fee (20%)</th>
                <th className="px-4 py-2.5 font-medium text-right">Stripe</th>
                <th className="px-4 py-2.5 font-medium text-right">Platform net</th>
                <th className="px-4 py-2.5 font-medium text-right">Coach earned</th>
                <th className="px-4 py-2.5 font-medium text-right">Owed now</th>
                <th className="px-4 py-2.5 font-medium text-right">Txns</th>
                <th className="px-4 py-2.5" />
              </tr>
            </thead>
            <tbody>
              {coaches.map((c) => (
                <tr key={c.coach_id} className="border-b border-border-soft/50 last:border-0">
                  <td className="px-4 py-3">
                    <span className="font-medium text-text-primary">{c.coach_name}</span>
                    {c.handle ? (
                      <span className="ml-2 text-xs text-text-muted">@{c.handle}</span>
                    ) : null}
                  </td>
                  <td className="px-4 py-3 text-right text-text-secondary">
                    {money(c.gross_cents, c.currency)}
                  </td>
                  <td className="px-4 py-3 text-right text-text-muted">
                    {money(c.platform_fee_cents, c.currency)}
                  </td>
                  <td className="px-4 py-3 text-right text-text-muted">
                    -{money(c.stripe_fee_cents, c.currency)}
                  </td>
                  <td className="px-4 py-3 text-right font-medium text-primary">
                    {money(c.platform_net_cents, c.currency)}
                  </td>
                  <td className="px-4 py-3 text-right text-text-secondary">
                    {money(c.net_cents, c.currency)}
                  </td>
                  <td className="px-4 py-3 text-right font-semibold text-text-primary">
                    {money(c.net_unpaid_cents, c.currency)}
                  </td>
                  <td className="px-4 py-3 text-right text-text-muted">{c.transactions}</td>
                  <td className="px-4 py-3 text-right">
                    <button
                      disabled={c.net_unpaid_cents <= 0 || busyCoach === c.coach_id}
                      onClick={() => openMarkPaid(c)}
                      className="rounded-lg bg-primary px-3 py-1.5 text-xs font-semibold text-black transition hover:bg-primary-bright disabled:cursor-not-allowed disabled:opacity-30"
                    >
                      {busyCoach === c.coach_id ? "…" : "Mark paid"}
                    </button>
                  </td>
                </tr>
              ))}
              {coaches.length === 0 && !loading ? (
                <tr>
                  <td colSpan={9} className="px-4 py-10 text-center text-text-muted">
                    No transactions yet.
                  </td>
                </tr>
              ) : null}
            </tbody>
          </table>
        </div>
      </div>

      <h2 className="mt-8 text-[11px] font-semibold uppercase tracking-wide text-text-muted">
        All transactions
      </h2>
      <div className="mt-2 overflow-hidden rounded-2xl border border-border-soft bg-surface">
        <div className="overflow-x-auto">
          <table className="w-full text-left text-sm">
            <thead className="bg-surface-muted/40 text-[11px] font-semibold uppercase tracking-wide text-text-muted">
              <tr className="border-b border-border-soft">
                <th className="px-4 py-2.5 font-medium">Date</th>
                <th className="px-4 py-2.5 font-medium">Creator</th>
                <th className="px-4 py-2.5 font-medium">Buyer</th>
                <th className="px-4 py-2.5 font-medium">Type</th>
                <th className="px-4 py-2.5 font-medium text-right">Gross</th>
                <th className="px-4 py-2.5 font-medium text-right">Stripe</th>
                <th className="px-4 py-2.5 font-medium text-right">Net</th>
                <th className="px-4 py-2.5 font-medium">Status</th>
              </tr>
            </thead>
            <tbody>
              {txns.map((t) => (
                <tr key={t.id} className="border-b border-border-soft/50 last:border-0">
                  <td className="px-4 py-3 text-text-muted">{fmtDate(t.created_at)}</td>
                  <td className="px-4 py-3 text-text-primary">{t.coach_name}</td>
                  <td className="px-4 py-3 text-text-secondary">{t.buyer_email || "—"}</td>
                  <td className="px-4 py-3 text-text-muted">
                    {KIND_LABEL[t.kind] ?? t.kind}
                  </td>
                  <td className="px-4 py-3 text-right text-text-secondary">
                    {money(t.gross_cents, t.currency)}
                  </td>
                  <td className="px-4 py-3 text-right text-text-muted">
                    {t.stripe_fee_cents == null
                      ? "—"
                      : `-${money(t.stripe_fee_cents, t.currency)}`}
                  </td>
                  <td className="px-4 py-3 text-right text-text-secondary">
                    {money(t.net_cents, t.currency)}
                  </td>
                  <td className="px-4 py-3">
                    <span
                      className={
                        t.paid_out_at
                          ? "text-text-muted"
                          : t.status === "paid"
                            ? "text-primary"
                            : "text-red-400"
                      }
                    >
                      {t.paid_out_at ? "Paid out" : t.status}
                    </span>
                  </td>
                </tr>
              ))}
              {txns.length === 0 && !loading ? (
                <tr>
                  <td colSpan={8} className="px-4 py-10 text-center text-text-muted">
                    No transactions yet.
                  </td>
                </tr>
              ) : null}
            </tbody>
          </table>
        </div>
      </div>

      {markPaidTarget ? (
        <MarkPaidModal
          coach={markPaidTarget}
          reference={payoutReference}
          onReferenceChange={setPayoutReference}
          onClose={closeMarkPaid}
          onConfirm={() => void confirmMarkPaid()}
          submitting={busyCoach === markPaidTarget.coach_id}
        />
      ) : null}
    </div>
  );
}

function MarkPaidModal({
  coach,
  reference,
  onReferenceChange,
  onClose,
  onConfirm,
  submitting,
}: {
  coach: PayoutCoach;
  reference: string;
  onReferenceChange: (value: string) => void;
  onClose: () => void;
  onConfirm: () => void;
  submitting: boolean;
}) {
  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4"
      onClick={onClose}
      role="presentation"
    >
      <div
        className="w-full max-w-md rounded-2xl border border-border bg-surface p-5 shadow-2xl"
        onClick={(e) => e.stopPropagation()}
        role="dialog"
        aria-labelledby="mark-paid-title"
      >
        <div className="flex items-start justify-between gap-3">
          <div>
            <p className="text-xs font-semibold uppercase tracking-[0.14em] text-primary">
              Mark paid out
            </p>
            <h3 id="mark-paid-title" className="mt-1 text-lg font-bold text-text-primary">
              {coach.coach_name}
            </h3>
            {coach.handle ? (
              <p className="text-sm text-text-muted">@{coach.handle.replace(/^@/, "")}</p>
            ) : null}
          </div>
          <button
            type="button"
            onClick={onClose}
            disabled={submitting}
            className="rounded-lg border border-border-soft p-1.5 text-text-muted hover:text-text-primary disabled:opacity-50"
            aria-label="Close"
          >
            <X size={16} />
          </button>
        </div>

        <div className="mt-5 rounded-xl border border-border-soft bg-surface-muted/50 p-4">
          <p className="text-[11px] font-semibold uppercase tracking-wide text-text-muted">
            Settling
          </p>
          <p className="mt-1 text-3xl font-bold text-text-primary">
            {money(coach.net_unpaid_cents, coach.currency)}
          </p>
          <p className="mt-1 text-xs text-text-secondary">
            {coach.transactions} transaction{coach.transactions === 1 ? "" : "s"} · records that
            FitFo paid this creator
          </p>
        </div>

        <label className="mt-4 block">
          <span className="text-xs font-medium text-text-secondary">
            Payout reference <span className="text-text-muted">(optional)</span>
          </span>
          <input
            value={reference}
            onChange={(e) => onReferenceChange(e.target.value)}
            placeholder="Wire id, PayPal batch, etc."
            disabled={submitting}
            className="mt-1.5 h-11 w-full rounded-lg border border-border bg-surface-muted px-3 text-sm text-text-primary outline-none placeholder:text-text-muted focus:border-primary-bright disabled:opacity-50"
          />
        </label>

        <div className="mt-5 flex gap-3">
          <button
            type="button"
            onClick={onClose}
            disabled={submitting}
            className="flex-1 rounded-xl border border-border-soft px-4 py-2.5 text-sm font-semibold text-text-secondary hover:text-text-primary disabled:opacity-50"
          >
            Cancel
          </button>
          <button
            type="button"
            onClick={onConfirm}
            disabled={submitting}
            className="cta-lift flex-1 rounded-xl bg-primary px-4 py-2.5 text-sm font-semibold text-black shadow-lg shadow-primary/20 hover:opacity-90 disabled:cursor-not-allowed disabled:opacity-50"
          >
            {submitting ? "Saving…" : "Confirm payout"}
          </button>
        </div>
      </div>
    </div>
  );
}

function SummaryTile({
  label,
  value,
  accent,
}: {
  label: string;
  value: string;
  accent?: boolean;
}) {
  return (
    <div className="rounded-xl border border-border-soft bg-surface p-3.5">
      <p className={`text-xl font-bold ${accent ? "text-primary" : "text-text-primary"}`}>
        {value}
      </p>
      <p className="mt-0.5 text-[11px] font-medium text-text-muted">{label}</p>
    </div>
  );
}
