"use client";

import { useEffect, useState } from "react";
import Link from "next/link";

import { MetricGroup, MetricStat } from "@/components/admin/BusinessDashboard";

const AUDIENCE_API = "/api/admin/audience";

interface AudienceTotals {
  total_users: number;
  new_users_7d: number;
  active_users_7d: number;
  activated_users: number;
  total_workouts: number;
  workouts_7d: number;
  paying_users: number;
}

interface AudiencePayload {
  totals: AudienceTotals;
}

function pct(part: number, whole: number): string {
  if (whole <= 0) {
    return "—";
  }
  return `${Math.round((part / whole) * 100)}%`;
}

export function DataProductPulseSection() {
  const [data, setData] = useState<AudiencePayload | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    void fetch(AUDIENCE_API, { credentials: "include" })
      .then(async (res) => {
        if (!res.ok) {
          throw new Error(`Audience metrics failed (${res.status})`);
        }
        return (await res.json()) as { totals?: AudienceTotals };
      })
      .then((payload) => {
        if (cancelled || !payload.totals) {
          return;
        }
        setData({ totals: payload.totals });
      })
      .catch((fetchError) => {
        if (!cancelled) {
          setError(
            fetchError instanceof Error
              ? fetchError.message
              : "Could not load product metrics.",
          );
        }
      });
    return () => {
      cancelled = true;
    };
  }, []);

  const totals = data?.totals;

  return (
    <section
      id="data-product"
      className="scroll-mt-24 space-y-4 rounded-2xl border border-border bg-surface/40 p-5 sm:p-6"
    >
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h2
            className="text-lg font-bold text-text-primary"
            style={{ fontFamily: "var(--font-display)" }}
          >
            Product pulse
          </h2>
          <p className="mt-1 text-sm text-text-secondary">
            Database-backed usage from Audience — funnels and micro-steps live in
            PostHog above.
          </p>
        </div>
        <Link
          href="/admin/audience"
          className="text-sm font-semibold text-primary hover:underline"
        >
          Full Audience →
        </Link>
      </div>

      {error ? <p className="text-sm text-red-400">{error}</p> : null}

      {totals ? (
        <MetricGroup title="Last 7 days" hint="From Supabase product tables">
          <MetricStat label="Total users" value={totals.total_users.toLocaleString()} />
          <MetricStat
            label="New signups (7d)"
            value={totals.new_users_7d.toLocaleString()}
          />
          <MetricStat
            label="Active users (7d)"
            value={totals.active_users_7d.toLocaleString()}
            sub={`${pct(totals.active_users_7d, totals.total_users)} of all users`}
          />
          <MetricStat
            label="Activated"
            value={totals.activated_users.toLocaleString()}
            sub={`${pct(totals.activated_users, totals.total_users)} activation rate`}
          />
          <MetricStat
            label="Workouts (7d)"
            value={totals.workouts_7d.toLocaleString()}
            sub={`${totals.total_workouts.toLocaleString()} all time`}
          />
          <MetricStat
            label="Paying users"
            value={totals.paying_users.toLocaleString()}
          />
        </MetricGroup>
      ) : !error ? (
        <p className="text-sm text-text-muted">Loading product metrics…</p>
      ) : null}
    </section>
  );
}
