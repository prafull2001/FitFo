"use client";

import Link from "next/link";
import { useCallback, useEffect, useState } from "react";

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
    ? d.toLocaleString("en-US", { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" })
    : "—";
}

const KIND_LABEL: Record<string, string> = {
  one_time: "One-time",
  subscription_initial: "Sub · first",
  subscription_renewal: "Sub · renewal",
};

export default function AdminPayoutsPage() {
  const [coaches, setCoaches] = useState<PayoutCoach[]>([]);
  const [totals, setTotals] = useState<PayoutTotals | null>(null);
  const [txns, setTxns] = useState<Transaction[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [busyCoach, setBusyCoach] = useState<string | null>(null);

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

  const markPaid = useCallback(
    async (coach: PayoutCoach) => {
      if (
        !window.confirm(
          `Mark ${money(coach.net_unpaid_cents, coach.currency)} to ${coach.coach_name} as paid out? This records that FitFo has settled these transactions.`,
        )
      ) {
        return;
      }
      const reference = window.prompt("Payout reference (optional — e.g. wire/PayPal id):") ?? undefined;
      setBusyCoach(coach.coach_id);
      try {
        await coachAdminApi(`/api/admin/coaching/payouts/${coach.coach_id}/mark-paid`, {
          method: "POST",
          body: JSON.stringify({ reference }),
        });
        await load();
      } catch (e) {
        setError(e instanceof Error ? e.message : "Could not mark paid.");
      } finally {
        setBusyCoach(null);
      }
    },
    [load],
  );

  return (
    <div className="mx-auto max-w-6xl px-5 py-8">
      <div className="flex items-center justify-between">
        <div>
          <h1 className="text-2xl font-bold text-text-primary">Creator payouts</h1>
          <p className="mt-1 text-sm text-text-secondary">
            Every coaching payment on FitFo&apos;s platform account. &quot;True platform net&quot; is
            the 20% fee minus the Stripe processing fee FitFo absorbs.
          </p>
        </div>
        <Link href="/admin/coaching" className="text-sm text-primary hover:underline">
          ← Coaching
        </Link>
      </div>

      {error ? <p className="mt-4 text-sm text-red-400">{error}</p> : null}

      {/* Totals */}
      {totals ? (
        <div className="mt-6 grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-6">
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

      {/* Per-creator */}
      <h2 className="mt-10 text-sm font-semibold uppercase tracking-wide text-text-muted">
        By creator
      </h2>
      <div className="mt-3 overflow-hidden rounded-2xl border border-border-soft bg-surface">
        <div className="overflow-x-auto">
          <table className="w-full text-left text-sm">
            <thead className="text-text-muted">
              <tr className="border-b border-border-soft">
                <th className="px-4 py-3 font-medium">Creator</th>
                <th className="px-4 py-3 font-medium text-right">Gross</th>
                <th className="px-4 py-3 font-medium text-right">Fee (20%)</th>
                <th className="px-4 py-3 font-medium text-right">Stripe</th>
                <th className="px-4 py-3 font-medium text-right">Platform net</th>
                <th className="px-4 py-3 font-medium text-right">Coach earned</th>
                <th className="px-4 py-3 font-medium text-right">Owed now</th>
                <th className="px-4 py-3 font-medium text-right">Txns</th>
                <th className="px-4 py-3" />
              </tr>
            </thead>
            <tbody>
              {coaches.map((c) => (
                <tr key={c.coach_id} className="border-b border-border-soft/60 last:border-0">
                  <td className="px-4 py-3">
                    <span className="font-medium text-text-primary">{c.coach_name}</span>
                    {c.handle ? (
                      <span className="ml-2 text-xs text-text-muted">@{c.handle}</span>
                    ) : null}
                  </td>
                  <td className="px-4 py-3 text-right text-text-secondary">{money(c.gross_cents, c.currency)}</td>
                  <td className="px-4 py-3 text-right text-text-muted">{money(c.platform_fee_cents, c.currency)}</td>
                  <td className="px-4 py-3 text-right text-text-muted">-{money(c.stripe_fee_cents, c.currency)}</td>
                  <td className="px-4 py-3 text-right font-medium text-primary">{money(c.platform_net_cents, c.currency)}</td>
                  <td className="px-4 py-3 text-right text-text-secondary">{money(c.net_cents, c.currency)}</td>
                  <td className="px-4 py-3 text-right font-semibold text-text-primary">
                    {money(c.net_unpaid_cents, c.currency)}
                  </td>
                  <td className="px-4 py-3 text-right text-text-muted">{c.transactions}</td>
                  <td className="px-4 py-3 text-right">
                    <button
                      disabled={c.net_unpaid_cents <= 0 || busyCoach === c.coach_id}
                      onClick={() => void markPaid(c)}
                      className="rounded-lg bg-primary px-3 py-1.5 text-xs font-semibold text-black transition hover:opacity-90 disabled:cursor-not-allowed disabled:opacity-30"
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

      {/* All transactions */}
      <h2 className="mt-10 text-sm font-semibold uppercase tracking-wide text-text-muted">
        All transactions
      </h2>
      <div className="mt-3 overflow-hidden rounded-2xl border border-border-soft bg-surface">
        <div className="overflow-x-auto">
          <table className="w-full text-left text-sm">
            <thead className="text-text-muted">
              <tr className="border-b border-border-soft">
                <th className="px-4 py-3 font-medium">Date</th>
                <th className="px-4 py-3 font-medium">Creator</th>
                <th className="px-4 py-3 font-medium">Buyer</th>
                <th className="px-4 py-3 font-medium">Type</th>
                <th className="px-4 py-3 font-medium text-right">Gross</th>
                <th className="px-4 py-3 font-medium text-right">Stripe</th>
                <th className="px-4 py-3 font-medium text-right">Net</th>
                <th className="px-4 py-3 font-medium">Status</th>
              </tr>
            </thead>
            <tbody>
              {txns.map((t) => (
                <tr key={t.id} className="border-b border-border-soft/60 last:border-0">
                  <td className="px-4 py-3 text-text-muted">{fmtDate(t.created_at)}</td>
                  <td className="px-4 py-3 text-text-primary">{t.coach_name}</td>
                  <td className="px-4 py-3 text-text-secondary">{t.buyer_email || "—"}</td>
                  <td className="px-4 py-3 text-text-muted">{KIND_LABEL[t.kind] ?? t.kind}</td>
                  <td className="px-4 py-3 text-right text-text-secondary">{money(t.gross_cents, t.currency)}</td>
                  <td className="px-4 py-3 text-right text-text-muted">
                    {t.stripe_fee_cents == null ? "—" : `-${money(t.stripe_fee_cents, t.currency)}`}
                  </td>
                  <td className="px-4 py-3 text-right text-text-secondary">{money(t.net_cents, t.currency)}</td>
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
    <div className="rounded-2xl border border-border-soft bg-surface p-4">
      <p className={`text-2xl font-bold ${accent ? "text-primary" : "text-text-primary"}`}>
        {value}
      </p>
      <p className="mt-0.5 text-xs font-medium text-text-muted">{label}</p>
    </div>
  );
}
