"use client";

import { useCallback, useEffect, useState } from "react";
import { Loader2, RefreshCw, ShieldCheck } from "lucide-react";

interface ProAccess {
  has_fitfo_pro_access: boolean;
  has_revenuecat_pro: boolean;
  has_pro_bonus: boolean;
  has_coaching_entitlement: boolean;
  has_creator_pass: boolean;
  has_creator_code_trial: boolean;
  pro_bonus_expires_at: string | null;
  pro_bonus_source: string | null;
}

interface PaymentRow {
  kind: string;
  product_id?: string | null;
  entitlement_id?: string | null;
  store?: string | null;
  period_type?: string | null;
  purchase_date?: string | null;
  expires_date?: string | null;
  is_sandbox?: boolean | null;
}

interface CoachingEntitlement {
  entitlement_id: string;
  coach_name?: string | null;
  coach_handle?: string | null;
  status?: string | null;
  access_active?: boolean;
  granted_at?: string | null;
  current_period_end?: string | null;
  stripe_subscription_id?: string | null;
}

interface SubscriptionOverview {
  user_id: string;
  pro_access: ProAccess;
  payment_history: PaymentRow[];
  coaching_entitlements: CoachingEntitlement[];
  revenuecat_error?: string | null;
  subscription_state_rows?: Array<Record<string, unknown>>;
  restored?: boolean;
  granted_days?: number;
  granted_kind?: string;
  already_had_pass?: boolean;
  notified?: boolean;
}

function formatWhen(value: string | null | undefined) {
  if (!value) return "—";
  const d = new Date(value);
  if (Number.isNaN(d.getTime())) return value;
  return d.toLocaleString();
}

async function subscriptionApi<T>(
  path: string,
  userId: string,
  init?: RequestInit,
): Promise<T> {
  const res = await fetch(`/api/admin/users/subscription/${path}`, {
    ...init,
    headers: {
      "Content-Type": "application/json",
      ...(init?.headers ?? {}),
    },
    body: init?.body ?? JSON.stringify({ user_id: userId }),
  });
  const body = await res.json().catch(() => ({ detail: `HTTP ${res.status}` }));
  if (!res.ok) {
    const detail = typeof body.detail === "string" ? body.detail : `HTTP ${res.status}`;
    throw new Error(detail);
  }
  return body as T;
}

function AccessPill({ label, active }: { label: string; active: boolean }) {
  return (
    <span
      className={
        active
          ? "rounded-full bg-emerald-500/15 px-2 py-0.5 text-xs font-medium text-emerald-400"
          : "rounded-full bg-surface-elevated px-2 py-0.5 text-xs text-text-muted"
      }
    >
      {label}
    </span>
  );
}

export function SubscriptionAccessPanel({
  userId,
  onUpdated,
}: {
  userId: string;
  onUpdated: () => void;
}) {
  const [overview, setOverview] = useState<SubscriptionOverview | null>(null);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState<"restore" | "grant" | "pass" | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [success, setSuccess] = useState<string | null>(null);
  const [grantDays, setGrantDays] = useState(30);

  const loadOverview = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const data = await subscriptionApi<SubscriptionOverview>("overview", userId, {
        method: "POST",
      });
      setOverview(data);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Failed to load subscription data.");
    } finally {
      setLoading(false);
    }
  }, [userId]);

  useEffect(() => {
    void loadOverview();
  }, [loadOverview]);

  const restorePurchases = async () => {
    setBusy("restore");
    setError(null);
    setSuccess(null);
    try {
      const data = await subscriptionApi<SubscriptionOverview>("restore", userId, {
        method: "POST",
      });
      setOverview(data);
      setSuccess("Restored subscription state from RevenueCat.");
      onUpdated();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Restore failed.");
    } finally {
      setBusy(null);
    }
  };

  const grantPro = async () => {
    setBusy("grant");
    setError(null);
    setSuccess(null);
    try {
      const data = await subscriptionApi<SubscriptionOverview>("grant-pro", userId, {
        method: "POST",
        body: JSON.stringify({ user_id: userId, days: grantDays, kind: "bonus" }),
      });
      setOverview(data);
      setSuccess(
        data.notified
          ? `Granted ${grantDays} days of Pro access. They were notified.`
          : `Granted ${grantDays} days of Pro access.`,
      );
      onUpdated();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Grant failed.");
    } finally {
      setBusy(null);
    }
  };

  const grantPermanentPro = async () => {
    if (
      !window.confirm(
        "Give this user permanent FitFo Pro (creator pass)? This does not expire.",
      )
    ) {
      return;
    }
    setBusy("pass");
    setError(null);
    setSuccess(null);
    try {
      const data = await subscriptionApi<SubscriptionOverview>("grant-pro", userId, {
        method: "POST",
        body: JSON.stringify({ user_id: userId, kind: "pass" }),
      });
      setOverview(data);
      setSuccess(
        data.already_had_pass
          ? "User already has permanent FitFo Pro."
          : data.notified
            ? "Granted permanent FitFo Pro. They were notified."
            : "Granted permanent FitFo Pro.",
      );
      onUpdated();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Grant failed.");
    } finally {
      setBusy(null);
    }
  };

  const pro = overview?.pro_access;

  return (
    <section className="rounded-lg border border-border bg-surface p-5">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
        <div>
          <h3 className="text-xs font-bold uppercase tracking-[0.2em] text-primary">
            Pro access & billing
          </h3>
          <p className="mt-1 text-sm text-text-muted">
            Restore RevenueCat purchases, give permanent Pro, or grant timed Pro days.
          </p>
        </div>
        <button
          type="button"
          onClick={() => void loadOverview()}
          disabled={loading || busy !== null}
          className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-border px-3 text-xs text-text-muted hover:text-text-primary disabled:opacity-60"
        >
          {loading ? <Loader2 size={12} className="animate-spin" /> : <RefreshCw size={12} />}
          Refresh
        </button>
      </div>

      {loading && !overview ? (
        <p className="mt-4 text-sm text-text-muted">Loading billing data…</p>
      ) : null}

      {pro ? (
        <div className="mt-4 flex flex-wrap gap-2">
          <AccessPill
            label={pro.has_fitfo_pro_access ? "Pro access: yes" : "Pro access: no"}
            active={pro.has_fitfo_pro_access}
          />
          <AccessPill label="RevenueCat" active={pro.has_revenuecat_pro} />
          <AccessPill label="Pro bonus" active={pro.has_pro_bonus} />
          <AccessPill label="Coaching" active={pro.has_coaching_entitlement} />
          <AccessPill label="Creator pass" active={pro.has_creator_pass} />
          <AccessPill label="Creator trial" active={pro.has_creator_code_trial} />
        </div>
      ) : null}

      {pro?.pro_bonus_expires_at ? (
        <p className="mt-2 text-xs text-text-muted">
          Pro bonus until {formatWhen(pro.pro_bonus_expires_at)}
          {pro.pro_bonus_source ? ` (${pro.pro_bonus_source})` : ""}
        </p>
      ) : null}

      <div className="mt-4 flex flex-wrap items-end gap-3">
        <button
          type="button"
          onClick={() => void restorePurchases()}
          disabled={busy !== null}
          className="inline-flex h-9 items-center gap-2 rounded-lg border border-border px-4 text-sm font-semibold text-text-primary disabled:opacity-60"
        >
          {busy === "restore" ? (
            <Loader2 size={14} className="animate-spin" />
          ) : (
            <RefreshCw size={14} />
          )}
          Restore purchases
        </button>

        <button
          type="button"
          onClick={() => void grantPermanentPro()}
          disabled={busy !== null || !!pro?.has_creator_pass}
          className="inline-flex h-9 items-center gap-2 rounded-lg bg-primary px-4 text-sm font-semibold text-black disabled:opacity-60"
          title={
            pro?.has_creator_pass
              ? "Already has permanent Pro"
              : "Give permanent FitFo Pro"
          }
        >
          {busy === "pass" ? (
            <Loader2 size={14} className="animate-spin" />
          ) : (
            <ShieldCheck size={14} />
          )}
          {pro?.has_creator_pass ? "Has permanent Pro" : "Give permanent Pro"}
        </button>

        <div className="flex items-center gap-2">
          <label className="text-xs text-text-muted" htmlFor={`grant-days-${userId}`}>
            Grant Pro days
          </label>
          <input
            id={`grant-days-${userId}`}
            type="number"
            min={1}
            max={3650}
            value={grantDays}
            onChange={(e) => setGrantDays(Number(e.target.value) || 30)}
            className="h-9 w-20 rounded-lg border border-border bg-background px-2 text-sm"
          />
          <button
            type="button"
            onClick={() => void grantPro()}
            disabled={busy !== null}
            className="inline-flex h-9 items-center gap-2 rounded-lg border border-primary/40 px-4 text-sm font-semibold text-primary disabled:opacity-60"
          >
            {busy === "grant" ? (
              <Loader2 size={14} className="animate-spin" />
            ) : (
              <ShieldCheck size={14} />
            )}
            Grant days
          </button>
        </div>
      </div>

      {error ? <p className="mt-3 text-sm text-red-400">{error}</p> : null}
      {success ? <p className="mt-3 text-sm text-emerald-400">{success}</p> : null}
      {overview?.revenuecat_error ? (
        <p className="mt-3 text-sm text-amber-400">{overview.revenuecat_error}</p>
      ) : null}

      {overview?.payment_history?.length ? (
        <div className="mt-5 overflow-x-auto">
          <h4 className="text-xs font-semibold uppercase tracking-wide text-text-muted">
            Payment history (RevenueCat)
          </h4>
          <table className="mt-2 w-full min-w-[520px] text-left text-xs">
            <thead>
              <tr className="border-b border-border text-text-muted">
                <th className="py-2 pr-3 font-medium">Type</th>
                <th className="py-2 pr-3 font-medium">Product</th>
                <th className="py-2 pr-3 font-medium">Store</th>
                <th className="py-2 pr-3 font-medium">Purchased</th>
                <th className="py-2 font-medium">Expires</th>
              </tr>
            </thead>
            <tbody>
              {overview.payment_history.map((row, i) => (
                <tr key={`${row.kind}-${row.product_id}-${i}`} className="border-b border-border/60">
                  <td className="py-2 pr-3 capitalize">{row.kind}</td>
                  <td className="py-2 pr-3 font-mono">
                    {row.product_id || row.entitlement_id || "—"}
                  </td>
                  <td className="py-2 pr-3">{row.store || "—"}</td>
                  <td className="py-2 pr-3">{formatWhen(row.purchase_date)}</td>
                  <td className="py-2">{formatWhen(row.expires_date)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : overview && !loading ? (
        <p className="mt-4 text-sm text-text-muted">No RevenueCat payment history found.</p>
      ) : null}

      {overview?.coaching_entitlements?.length ? (
        <div className="mt-5">
          <h4 className="text-xs font-semibold uppercase tracking-wide text-text-muted">
            Coaching entitlements
          </h4>
          <ul className="mt-2 space-y-2 text-sm">
            {overview.coaching_entitlements.map((ent) => (
              <li
                key={ent.entitlement_id}
                className="rounded-lg border border-border-soft px-3 py-2"
              >
                <span className="font-medium">
                  {ent.coach_name || ent.coach_handle || ent.entitlement_id}
                </span>
                <span className="ml-2 text-xs text-text-muted">
                  {ent.access_active ? "active" : ent.status || "inactive"}
                </span>
                {ent.current_period_end ? (
                  <span className="ml-2 text-xs text-text-muted">
                    until {formatWhen(ent.current_period_end)}
                  </span>
                ) : null}
              </li>
            ))}
          </ul>
        </div>
      ) : null}
    </section>
  );
}
