"use client";

import type { CoachingReferralLink, CoachingReferralTimeseries } from "@/lib/coachingApi";

function formatMoney(cents: number): string {
  return new Intl.NumberFormat("en-US", {
    style: "currency",
    currency: "USD",
    minimumFractionDigits: 0,
    maximumFractionDigits: 0,
  }).format(cents / 100);
}

function shortDay(iso: string): string {
  const d = new Date(`${iso}T12:00:00Z`);
  return d.toLocaleDateString("en-US", { month: "short", day: "numeric" });
}

export function ReferralFunnelChart({
  clicks,
  signups,
  payments,
  clickToSignupPct,
  signupToPaymentPct,
}: {
  clicks: number;
  signups: number;
  payments: number;
  clickToSignupPct: number;
  signupToPaymentPct: number;
}) {
  const max = Math.max(clicks, signups, payments, 1);
  const steps = [
    { label: "Clicks", value: clicks, pct: 100, color: "from-sky-500/80 to-sky-400/40" },
    {
      label: "Signups",
      value: signups,
      pct: clickToSignupPct,
      color: "from-violet-500/80 to-violet-400/40",
    },
    {
      label: "Payments",
      value: payments,
      pct: signupToPaymentPct,
      color: "from-primary/90 to-primary/40",
    },
  ];

  return (
    <div className="rounded-2xl border border-border-soft bg-surface p-6">
      <p className="text-sm font-semibold text-text-primary">Conversion funnel</p>
      <p className="mt-1 text-xs text-text-muted">Clicks → signups → paid checkouts</p>
      <div className="mt-6 grid gap-4 sm:grid-cols-3">
        {steps.map((step, index) => (
          <div key={step.label} className="relative">
            {index > 0 ? (
              <div
                aria-hidden
                className="absolute -left-2 top-1/2 hidden h-px w-4 -translate-y-1/2 bg-border-soft sm:block"
              />
            ) : null}
            <div className="rounded-xl border border-border-soft bg-surface-muted/60 p-4">
              <div className="flex items-end justify-between gap-2">
                <div>
                  <p className="text-[10px] font-bold uppercase tracking-wide text-text-muted">
                    {step.label}
                  </p>
                  <p className="mt-1 text-2xl font-bold tabular-nums text-text-primary">
                    {step.value.toLocaleString()}
                  </p>
                </div>
                {index > 0 ? (
                  <p className="text-xs font-semibold text-primary">{step.pct}%</p>
                ) : null}
              </div>
              <div className="mt-3 h-2 overflow-hidden rounded-full bg-black/20">
                <div
                  className={`h-full rounded-full bg-linear-to-r ${step.color}`}
                  style={{ width: `${Math.max(8, (step.value / max) * 100)}%` }}
                />
              </div>
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}

export function ReferralTimelineChart({ series }: { series: CoachingReferralTimeseries }) {
  const width = 640;
  const height = 220;
  const padX = 28;
  const padY = 24;
  const innerW = width - padX * 2;
  const innerH = height - padY * 2;
  const points = series.days.length ? series.days : [];
  const maxY = Math.max(
    1,
    ...series.clicks,
    ...series.payments,
    ...series.revenue_cents.map((c) => Math.ceil(c / 1000)),
  );

  const xAt = (index: number) =>
    padX + (points.length <= 1 ? innerW / 2 : (index / (points.length - 1)) * innerW);
  const yAt = (value: number) => padY + innerH - (value / maxY) * innerH;

  const clickPath = series.clicks
    .map((value, index) => `${index === 0 ? "M" : "L"} ${xAt(index)} ${yAt(value)}`)
    .join(" ");
  const paymentPath = series.payments
    .map((value, index) => `${index === 0 ? "M" : "L"} ${xAt(index)} ${yAt(value)}`)
    .join(" ");

  const tickIndexes = [0, Math.floor((points.length - 1) / 2), points.length - 1].filter(
    (v, i, arr) => points.length > 0 && arr.indexOf(v) === i,
  );

  const totalClicks = series.clicks.reduce((sum, n) => sum + n, 0);
  const totalPayments = series.payments.reduce((sum, n) => sum + n, 0);
  const totalRevenue = series.revenue_cents.reduce((sum, n) => sum + n, 0);

  return (
    <div className="rounded-2xl border border-border-soft bg-surface p-6">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <p className="text-sm font-semibold text-text-primary">Last 30 days</p>
          <p className="mt-1 text-xs text-text-muted">Daily clicks vs payments</p>
        </div>
        <div className="flex flex-wrap gap-4 text-xs text-text-muted">
          <span className="inline-flex items-center gap-1.5">
            <span className="h-2 w-2 rounded-full bg-sky-400" />
            {totalClicks} clicks
          </span>
          <span className="inline-flex items-center gap-1.5">
            <span className="h-2 w-2 rounded-full bg-primary" />
            {totalPayments} payments
          </span>
          <span>{formatMoney(totalRevenue)} collected</span>
        </div>
      </div>

      <div className="mt-4 overflow-x-auto">
        <svg viewBox={`0 0 ${width} ${height}`} className="min-w-[320px] w-full">
          <defs>
            <linearGradient id="clickFill" x1="0" y1="0" x2="0" y2="1">
              <stop offset="0%" stopColor="rgb(56 189 248 / 0.35)" />
              <stop offset="100%" stopColor="rgb(56 189 248 / 0)" />
            </linearGradient>
          </defs>
          {[0, 0.25, 0.5, 0.75, 1].map((ratio) => {
            const y = padY + innerH * ratio;
            return (
              <line
                key={ratio}
                x1={padX}
                x2={width - padX}
                y1={y}
                y2={y}
                stroke="rgba(255,255,255,0.06)"
                strokeWidth="1"
              />
            );
          })}
          {clickPath ? (
            <>
              <path
                d={`${clickPath} L ${xAt(series.clicks.length - 1)} ${padY + innerH} L ${xAt(0)} ${padY + innerH} Z`}
                fill="url(#clickFill)"
              />
              <path d={clickPath} fill="none" stroke="rgb(56 189 248)" strokeWidth="2.5" />
            </>
          ) : null}
          {paymentPath ? (
            <path d={paymentPath} fill="none" stroke="rgb(255 106 44)" strokeWidth="2.5" />
          ) : null}
          {tickIndexes.map((index) => (
            <text
              key={points[index]}
              x={xAt(index)}
              y={height - 4}
              textAnchor="middle"
              fill="rgba(255,255,255,0.45)"
              fontSize="10"
            >
              {shortDay(points[index])}
            </text>
          ))}
        </svg>
      </div>
    </div>
  );
}

const LINK_COLORS = ["#ff6a2c", "#38bdf8", "#a78bfa", "#34d399", "#f472b6", "#fbbf24"];

export function ReferralLinkPerformanceChart({ links }: { links: CoachingReferralLink[] }) {
  const ranked = [...links]
    .sort((a, b) => (b.stats?.arr_cents ?? 0) - (a.stats?.arr_cents ?? 0))
    .slice(0, 6);
  const maxArr = Math.max(1, ...ranked.map((link) => link.stats?.arr_cents ?? 0));

  if (!ranked.length) {
    return (
      <div className="rounded-2xl border border-dashed border-border-soft p-8 text-center text-sm text-text-muted">
        Link performance will show up once you have referral links.
      </div>
    );
  }

  return (
    <div className="rounded-2xl border border-border-soft bg-surface p-6">
      <p className="text-sm font-semibold text-text-primary">Top links by ARR</p>
      <p className="mt-1 text-xs text-text-muted">Clicks and payments per post</p>
      <div className="mt-5 space-y-4">
        {ranked.map((link, index) => {
          const stats = link.stats;
          const arr = stats?.arr_cents ?? 0;
          const widthPct = Math.max(6, (arr / maxArr) * 100);
          const color = LINK_COLORS[index % LINK_COLORS.length];
          return (
            <div key={link.id}>
              <div className="mb-1.5 flex items-center justify-between gap-3 text-sm">
                <span className="truncate font-medium text-text-primary">{link.label}</span>
                <span className="shrink-0 font-semibold tabular-nums text-primary">
                  {formatMoney(arr)}
                </span>
              </div>
              <div className="h-3 overflow-hidden rounded-full bg-black/25">
                <div
                  className="h-full rounded-full transition-all duration-700"
                  style={{ width: `${widthPct}%`, background: color }}
                />
              </div>
              <div className="mt-1.5 flex gap-4 text-[11px] text-text-muted">
                <span>{stats?.clicks ?? 0} clicks</span>
                <span>{stats?.payments ?? 0} payments</span>
                <span>{stats?.signups ?? 0} signups</span>
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}

export function ReferralArrDonut({ links }: { links: CoachingReferralLink[] }) {
  const slices = links
    .map((link) => ({ label: link.label, value: link.stats?.your_cut_cents ?? 0 }))
    .filter((slice) => slice.value > 0)
    .sort((a, b) => b.value - a.value)
    .slice(0, 6);
  const total = slices.reduce((sum, slice) => sum + slice.value, 0);

  if (!total) {
    return (
      <div className="rounded-2xl border border-border-soft bg-surface p-6">
        <p className="text-sm font-semibold text-text-primary">Earnings split</p>
        <p className="mt-6 text-sm text-text-muted">Your 70% cut by link appears once revenue rolls in.</p>
      </div>
    );
  }

  const radius = 54;
  const cx = 70;
  const cy = 70;
  let cursor = 0;
  const arcs = slices.map((slice, index) => {
    const start = cursor;
    const angle = (slice.value / total) * Math.PI * 2;
    cursor += angle;
    const x1 = cx + radius * Math.cos(start - Math.PI / 2);
    const y1 = cy + radius * Math.sin(start - Math.PI / 2);
    const x2 = cx + radius * Math.cos(cursor - Math.PI / 2);
    const y2 = cy + radius * Math.sin(cursor - Math.PI / 2);
    const large = angle > Math.PI ? 1 : 0;
    const color = LINK_COLORS[index % LINK_COLORS.length];
    return {
      ...slice,
      color,
      d: `M ${cx} ${cy} L ${x1} ${y1} A ${radius} ${radius} 0 ${large} 1 ${x2} ${y2} Z`,
      pct: Math.round((slice.value / total) * 100),
    };
  });

  return (
    <div className="rounded-2xl border border-border-soft bg-surface p-6">
      <p className="text-sm font-semibold text-text-primary">Your 70% by link</p>
      <div className="mt-4 flex flex-col gap-5 sm:flex-row sm:items-center">
        <svg viewBox="0 0 140 140" className="mx-auto h-36 w-36 shrink-0 sm:mx-0">
          {arcs.map((arc) => (
            <path key={arc.label} d={arc.d} fill={arc.color} opacity={0.92} />
          ))}
          <circle cx={cx} cy={cy} r={30} fill="rgb(10 10 12)" />
          <text
            x={cx}
            y={cy - 2}
            textAnchor="middle"
            fill="white"
            fontSize="11"
            fontWeight="700"
          >
            {formatMoney(total)}
          </text>
          <text x={cx} y={cy + 12} textAnchor="middle" fill="rgba(255,255,255,0.5)" fontSize="8">
            / yr
          </text>
        </svg>
        <ul className="min-w-0 flex-1 space-y-2">
          {arcs.map((arc) => (
            <li key={arc.label} className="flex items-center gap-2 text-xs">
              <span className="h-2.5 w-2.5 shrink-0 rounded-full" style={{ background: arc.color }} />
              <span className="min-w-0 flex-1 truncate text-text-secondary">{arc.label}</span>
              <span className="shrink-0 tabular-nums text-text-muted">{arc.pct}%</span>
            </li>
          ))}
        </ul>
      </div>
    </div>
  );
}
