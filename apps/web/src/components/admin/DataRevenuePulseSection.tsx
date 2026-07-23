"use client";

import { useEffect, useState } from "react";
import Link from "next/link";

import { MetricGroup, MetricStat } from "@/components/admin/BusinessDashboard";

const BUSINESS_API = "/api/admin/business";

function formatUsd(cents: number): string {
  return new Intl.NumberFormat("en-US", {
    style: "currency",
    currency: "USD",
    maximumFractionDigits: 0,
  }).format(cents / 100);
}

interface BusinessStripeMetrics {
  mrr_cents?: number | null;
  gross_volume_7d_cents?: number | null;
}

interface BusinessRevenueCatMetrics {
  mrr_cents?: number | null;
  active_subscriptions?: number | null;
}

interface BusinessAppMetrics {
  weekly_active_users?: number | null;
  total_users?: number | null;
}

interface BusinessPayload {
  stripe_metrics?: BusinessStripeMetrics;
  revenuecat_metrics?: BusinessRevenueCatMetrics;
  app_metrics?: BusinessAppMetrics;
  totals?: {
    gmv_cents?: number;
    projected_arr_cents?: number;
  };
}

export function DataRevenuePulseSection() {
  const [data, setData] = useState<BusinessPayload | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    void fetch(BUSINESS_API, { credentials: "include" })
      .then(async (res) => {
        if (!res.ok) {
          throw new Error(`Business metrics failed (${res.status})`);
        }
        return (await res.json()) as BusinessPayload;
      })
      .then((payload) => {
        if (!cancelled) {
          setData(payload);
        }
      })
      .catch((fetchError) => {
        if (!cancelled) {
          setError(
            fetchError instanceof Error
              ? fetchError.message
              : "Could not load revenue metrics.",
          );
        }
      });
    return () => {
      cancelled = true;
    };
  }, []);

  return (
    <section
      id="data-revenue"
      className="scroll-mt-24 space-y-4 rounded-2xl border border-border bg-surface/40 p-5 sm:p-6"
    >
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h2
            className="text-lg font-bold text-text-primary"
            style={{ fontFamily: "var(--font-display)" }}
          >
            Revenue pulse
          </h2>
          <p className="mt-1 text-sm text-text-secondary">
            Stripe, RevenueCat, and coaching GMV — full ledger in Business.
          </p>
        </div>
        <Link
          href="/admin/business"
          className="text-sm font-semibold text-primary hover:underline"
        >
          Full Business →
        </Link>
      </div>

      {error ? <p className="text-sm text-red-400">{error}</p> : null}

      {data ? (
        <>
          <MetricGroup title="Subscriptions" hint="Live from Stripe + RevenueCat">
            <MetricStat
              label="Stripe MRR"
              value={
                data.stripe_metrics?.mrr_cents != null
                  ? formatUsd(data.stripe_metrics.mrr_cents)
                  : "—"
              }
            />
            <MetricStat
              label="RC MRR"
              value={
                data.revenuecat_metrics?.mrr_cents != null
                  ? formatUsd(data.revenuecat_metrics.mrr_cents)
                  : "—"
              }
            />
            <MetricStat
              label="RC active subs"
              value={
                data.revenuecat_metrics?.active_subscriptions?.toLocaleString() ??
                "—"
              }
            />
            <MetricStat
              label="Stripe 7d volume"
              value={
                data.stripe_metrics?.gross_volume_7d_cents != null
                  ? formatUsd(data.stripe_metrics.gross_volume_7d_cents)
                  : "—"
              }
            />
          </MetricGroup>
          <MetricGroup title="Coaching & product">
            <MetricStat
              label="Coaching GMV"
              value={
                data.totals?.gmv_cents != null
                  ? formatUsd(data.totals.gmv_cents)
                  : "—"
              }
            />
            <MetricStat
              label="Projected coaching ARR"
              value={
                data.totals?.projected_arr_cents != null
                  ? formatUsd(data.totals.projected_arr_cents)
                  : "—"
              }
            />
            <MetricStat
              label="WAU"
              value={
                data.app_metrics?.weekly_active_users?.toLocaleString() ?? "—"
              }
            />
            <MetricStat
              label="Users (product)"
              value={data.app_metrics?.total_users?.toLocaleString() ?? "—"}
            />
          </MetricGroup>
        </>
      ) : !error ? (
        <p className="text-sm text-text-muted">Loading revenue metrics…</p>
      ) : null}
    </section>
  );
}
