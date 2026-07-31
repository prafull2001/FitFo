"use client";

/**
 * Campaign analytics: funnels, per-step drop-off, links, geography, devices.
 *
 * The backend module docstring (marketing_analytics.py) is explicit that open
 * rate and human open rate are two different, both-true numbers — Apple Mail
 * Privacy Protection and Gmail's image cache inflate the first one. This panel
 * never collapses them into a single "open rate" stat; every place opens show
 * up, both numbers are visible.
 */

import { useEffect, useMemo, useState } from "react";

import type { Analytics, Campaign, StepPerformance } from "./types";
import { marketingApi } from "./api";
import {
  Card,
  EmptyState,
  InfoNote,
  Metric,
  StatusPill,
  formatMs,
  formatUsd,
  pct,
} from "./ui";

const fmtNum = (value: number) => value.toLocaleString();

type StepColumnKey =
  | "step_index"
  | "name"
  | "channel"
  | "status"
  | "sent"
  | "delivered"
  | "opens"
  | "human_opens"
  | "clicks"
  | "unsubscribes"
  | "open_pct"
  | "human_open_pct"
  | "click_pct"
  | "click_to_open_pct"
  | "unsubscribe_pct"
  | "median_read_ms"
  | "cost_usd";

type StepColumn = {
  key: StepColumnKey;
  label: string;
  align?: "right";
  sortValue: (row: StepPerformance) => number | string;
  render: (row: StepPerformance) => React.ReactNode;
};

const STEP_COLUMNS: StepColumn[] = [
  { key: "step_index", label: "#", sortValue: (r) => r.step_index, render: (r) => r.step_index },
  { key: "name", label: "Step", sortValue: (r) => r.name, render: (r) => r.name },
  { key: "channel", label: "Channel", sortValue: (r) => r.channel, render: (r) => r.channel.toUpperCase() },
  {
    key: "status",
    label: "Status",
    sortValue: (r) => r.status,
    render: (r) => <StatusPill status={r.status} />,
  },
  { key: "sent", label: "Sent", align: "right", sortValue: (r) => r.sent, render: (r) => fmtNum(r.sent) },
  {
    key: "delivered",
    label: "Delivered",
    align: "right",
    sortValue: (r) => r.delivered,
    render: (r) => fmtNum(r.delivered),
  },
  { key: "opens", label: "Opens", align: "right", sortValue: (r) => r.opens, render: (r) => fmtNum(r.opens) },
  {
    key: "human_opens",
    label: "Human opens",
    align: "right",
    sortValue: (r) => r.human_opens,
    render: (r) => fmtNum(r.human_opens),
  },
  { key: "clicks", label: "Clicks", align: "right", sortValue: (r) => r.clicks, render: (r) => fmtNum(r.clicks) },
  {
    key: "unsubscribes",
    label: "Unsubs",
    align: "right",
    sortValue: (r) => r.unsubscribes,
    render: (r) => fmtNum(r.unsubscribes),
  },
  { key: "open_pct", label: "Open %", align: "right", sortValue: (r) => r.open_pct, render: (r) => pct(r.open_pct) },
  {
    key: "human_open_pct",
    label: "Human open %",
    align: "right",
    sortValue: (r) => r.human_open_pct,
    render: (r) => pct(r.human_open_pct),
  },
  {
    key: "click_pct",
    label: "Click %",
    align: "right",
    sortValue: (r) => r.click_pct,
    render: (r) => pct(r.click_pct),
  },
  {
    key: "click_to_open_pct",
    label: "CTOR",
    align: "right",
    sortValue: (r) => r.click_to_open_pct,
    render: (r) => pct(r.click_to_open_pct),
  },
  {
    key: "unsubscribe_pct",
    label: "Unsub %",
    align: "right",
    sortValue: (r) => r.unsubscribe_pct,
    render: (r) => pct(r.unsubscribe_pct),
  },
  {
    key: "median_read_ms",
    label: "Read time",
    align: "right",
    sortValue: (r) => r.median_read_ms ?? -1,
    render: (r) => (r.read_sample > 0 ? `${formatMs(r.median_read_ms)} (n=${r.read_sample})` : "—"),
  },
  {
    key: "cost_usd",
    label: "Cost",
    align: "right",
    sortValue: (r) => r.cost_usd,
    render: (r) => formatUsd(r.cost_usd),
  },
];

function StepTable({ steps }: { steps: StepPerformance[] }) {
  const [sortKey, setSortKey] = useState<StepColumnKey>("step_index");
  const [sortDir, setSortDir] = useState<1 | -1>(1);

  const maxUnsubPct = useMemo(
    () => (steps.length ? Math.max(...steps.map((s) => s.unsubscribe_pct)) : 0),
    [steps],
  );

  const sorted = useMemo(() => {
    const column = STEP_COLUMNS.find((c) => c.key === sortKey);
    if (!column) return steps;
    return [...steps].sort((a, b) => {
      const av = column.sortValue(a);
      const bv = column.sortValue(b);
      if (typeof av === "number" && typeof bv === "number") return sortDir * (av - bv);
      return sortDir * String(av).localeCompare(String(bv));
    });
  }, [steps, sortKey, sortDir]);

  const onSort = (key: StepColumnKey) => {
    if (key === sortKey) {
      setSortDir((dir) => (dir === 1 ? -1 : 1));
    } else {
      setSortKey(key);
      setSortDir(1);
    }
  };

  if (steps.length === 0) {
    return <EmptyState title="No steps yet" hint="Per-step performance appears once messages start sending." />;
  }

  return (
    <div className="overflow-x-auto">
      <table className="w-full min-w-[900px] text-left text-xs">
        <thead>
          <tr className="text-text-muted">
            {STEP_COLUMNS.map((column) => (
              <th key={column.key} className={`pb-2 pr-3 font-medium ${column.align === "right" ? "text-right" : ""}`}>
                <button
                  type="button"
                  onClick={() => onSort(column.key)}
                  className={`hover:text-text-primary ${sortKey === column.key ? "text-text-primary" : ""}`}
                >
                  {column.label}
                  {sortKey === column.key ? (sortDir === 1 ? " ▲" : " ▼") : ""}
                </button>
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {sorted.map((row) => {
            const isWorstUnsub = maxUnsubPct > 0 && row.unsubscribe_pct === maxUnsubPct;
            return (
              <tr
                key={row.step_id}
                className={`border-t border-border-soft ${isWorstUnsub ? "bg-red-500/10" : ""}`}
                title={isWorstUnsub ? "Highest unsubscribe rate in this campaign" : undefined}
              >
                {STEP_COLUMNS.map((column) => (
                  <td
                    key={column.key}
                    className={`py-2 pr-3 text-text-secondary ${column.align === "right" ? "text-right" : ""} ${
                      column.key === "name" ? "max-w-[220px] truncate text-text-primary" : ""
                    }`}
                  >
                    {column.render(row)}
                  </td>
                ))}
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

/**
 * Hand-rolled line/area chart. The plot itself lives in a `preserveAspectRatio="none"`
 * svg so it fills the card at any width; axis labels and the legend are plain
 * HTML siblings so they never get stretched along with the lines.
 */
function TimelineChart({ timeline }: { timeline: Analytics["timeline"] }) {
  if (timeline.length === 0) {
    return <EmptyState title="No activity yet" hint="Sends, opens, and clicks appear here once the campaign is live." />;
  }

  const W = 600;
  const H = 160;
  const PAD = 6;
  const maxValue = Math.max(1, ...timeline.flatMap((t) => [t.sent, t.opens, t.clicks]));
  const single = timeline.length === 1;
  const stepX = single ? 0 : (W - PAD * 2) / (timeline.length - 1);
  const xFor = (i: number) => (single ? W / 2 : PAD + i * stepX);
  const yFor = (v: number) => H - PAD - (v / maxValue) * (H - PAD * 2);

  const seriesDef: { key: "sent" | "opens" | "clicks"; label: string; className: string; fill?: boolean }[] = [
    { key: "sent", label: "Sent", className: "text-primary", fill: true },
    { key: "opens", label: "Opens", className: "text-emerald-400" },
    { key: "clicks", label: "Clicks", className: "text-sky-400" },
  ];

  return (
    <div>
      <div className="relative h-40 w-full sm:h-48">
        <svg
          viewBox={`0 0 ${W} ${H}`}
          preserveAspectRatio="none"
          width="100%"
          height="100%"
          className="absolute inset-0"
        >
          <line x1={0} y1={H - PAD} x2={W} y2={H - PAD} stroke="currentColor" strokeWidth={1} className="text-border-soft" />
          {seriesDef.map((series) => {
            const points = timeline.map((t, i) => [xFor(i), yFor(t[series.key])] as const);
            if (single) {
              const [x, y] = points[0];
              return <circle key={series.key} cx={x} cy={y} r={3} fill="currentColor" className={series.className} />;
            }
            const polyline = points.map(([x, y]) => `${x},${y}`).join(" ");
            const area = `M ${points.map(([x, y]) => `${x},${y}`).join(" L ")} L ${W - PAD},${H - PAD} L ${PAD},${H - PAD} Z`;
            return (
              <g key={series.key} className={series.className}>
                {series.fill ? <path d={area} fill="currentColor" opacity={0.12} /> : null}
                <polyline points={polyline} fill="none" stroke="currentColor" strokeWidth={2} />
              </g>
            );
          })}
        </svg>
      </div>
      <div className="mt-2 flex flex-wrap items-center justify-between gap-2 text-[11px] text-text-muted">
        <span>{timeline[0].date}</span>
        <span className="flex flex-wrap items-center gap-3">
          {seriesDef.map((series) => (
            <span key={series.key} className="flex items-center gap-1.5">
              <span className={`inline-block h-2 w-2 rounded-full bg-current ${series.className}`} />
              {series.label}
            </span>
          ))}
        </span>
        <span>{timeline[timeline.length - 1].date}</span>
      </div>
    </div>
  );
}

function BarRows({ items, emptyHint }: { items: { name: string; events: number }[]; emptyHint: string }) {
  if (items.length === 0) {
    return <p className="text-xs text-text-muted">{emptyHint}</p>;
  }
  const top = items.slice(0, 8);
  const max = Math.max(1, ...top.map((i) => i.events));
  return (
    <ul className="flex flex-col gap-1.5">
      {top.map((item) => (
        <li key={item.name} className="flex items-center gap-2 text-xs">
          <span className="w-28 shrink-0 truncate text-text-secondary" title={item.name}>
            {item.name}
          </span>
          <span className="h-2 flex-1 overflow-hidden rounded-full bg-surface-muted">
            <span
              className="block h-full rounded-full bg-primary"
              style={{ width: `${(item.events / max) * 100}%` }}
            />
          </span>
          <span className="w-10 shrink-0 text-right text-text-muted">{fmtNum(item.events)}</span>
        </li>
      ))}
    </ul>
  );
}

export function AnalyticsPanel({
  campaign,
  onError,
}: {
  campaign: Campaign;
  onError: (message: string) => void;
}): React.JSX.Element {
  const [analytics, setAnalytics] = useState<Analytics | null>(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    marketingApi
      .analytics(campaign.id)
      .then((data) => {
        if (!cancelled) setAnalytics(data);
      })
      .catch((err) => {
        if (!cancelled) onError(err instanceof Error ? err.message : "Failed to load analytics.");
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [campaign.id]);

  const sortedLinks = useMemo(
    () => (analytics ? [...analytics.links].sort((a, b) => b.clicks - a.clicks) : []),
    [analytics],
  );

  if (loading && !analytics) {
    return <Card title="Analytics"><p className="text-sm text-text-muted">Loading analytics…</p></Card>;
  }
  if (!analytics) {
    return <Card title="Analytics"><EmptyState title="Analytics unavailable" hint="Try refreshing the campaign." /></Card>;
  }

  const { overview, steps, geography, devices, timeline } = analytics;
  const bounceBad = overview.rates.bounce_pct > 2;
  const complaintBad = overview.rates.complaint_pct > 0.1;
  const readSampleOk = overview.read_time.sample >= 20;

  return (
    <div className="flex flex-col gap-6">
      <Card
        title="Headline metrics"
        actions={
          <a href={marketingApi.exportUrl(campaign.id)} download className="text-xs font-medium text-primary hover:underline">
            Export CSV
          </a>
        }
      >
        <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
          <Metric label="Sends" value={fmtNum(overview.totals.sends ?? 0)} />
          <Metric label="Delivered" value={fmtNum(overview.totals.delivered ?? 0)} />
          <Metric label="Unique opens" value={fmtNum(overview.totals.unique_opens ?? 0)} />
          <Metric label="Human opens" value={fmtNum(overview.totals.human_opens ?? 0)} />
          <Metric label="Clicks" value={fmtNum(overview.totals.unique_clicks ?? 0)} />
          <Metric label="Unsubscribes" value={fmtNum(overview.totals.unsubscribes ?? 0)} />
          <Metric label="Replies" value={fmtNum(overview.totals.replies ?? 0)} />
          <Metric label="Cost" value={formatUsd(overview.totals.cost_usd ?? 0)} sub={overview.cost_note} />
        </div>
      </Card>

      <Card title="Rates">
        <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
          <Metric label="Delivery rate" value={pct(overview.rates.delivery_pct)} />
          <Metric label="Open rate" value={pct(overview.rates.open_pct)} />
          <Metric label="Human open rate" value={pct(overview.rates.human_open_pct)} />
          <Metric label="Click rate" value={pct(overview.rates.click_pct)} />
          <Metric label="Click-to-open" value={pct(overview.rates.click_to_open_pct)} />
          <Metric label="Bounce rate" value={pct(overview.rates.bounce_pct)} tone={bounceBad ? "bad" : "default"} />
          <Metric label="Unsubscribe rate" value={pct(overview.rates.unsubscribe_pct)} />
          <Metric label="Complaint rate" value={pct(overview.rates.complaint_pct)} tone={complaintBad ? "bad" : "default"} />
        </div>
        <div className="mt-3">
          <InfoNote>
            Open rate counts every pixel fetch, including Apple Mail Privacy Protection and Gmail&apos;s image
            cache pre-fetching the tracking pixel before a human ever sees the message. Human open rate excludes
            those — treat the gap between the two as the size of the proxy problem, not as a discrepancy to
            reconcile.
          </InfoNote>
        </div>
      </Card>

      <Card title="Read time">
        <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
          <Metric
            label="Median read time"
            value={readSampleOk ? formatMs(overview.read_time.median_ms) : "Too small to be meaningful"}
            sub={`${fmtNum(overview.read_time.sample)} non-proxied opens measured`}
          />
        </div>
        <div className="mt-3">
          <InfoNote>{overview.read_time.note}</InfoNote>
        </div>
      </Card>

      <Card title="Timeline">
        <TimelineChart timeline={timeline} />
      </Card>

      <Card title="Per-step performance">
        <StepTable steps={steps} />
      </Card>

      <Card title="Links">
        {sortedLinks.length === 0 ? (
          <EmptyState title="No link clicks yet" />
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[480px] text-left text-xs">
              <thead>
                <tr className="text-text-muted">
                  <th className="pb-2 pr-3 font-medium">URL</th>
                  <th className="pb-2 pr-3 font-medium">Label</th>
                  <th className="pb-2 pr-3 text-right font-medium">Clicks</th>
                  <th className="pb-2 text-right font-medium">Unique clicks</th>
                </tr>
              </thead>
              <tbody>
                {sortedLinks.map((link) => (
                  <tr key={link.link_id} className="border-t border-border-soft">
                    <td className="max-w-[320px] truncate py-2 pr-3 text-text-secondary" title={link.url}>
                      {link.url}
                    </td>
                    <td className="py-2 pr-3 text-text-secondary">{link.label ?? "—"}</td>
                    <td className="py-2 pr-3 text-right text-text-primary">{fmtNum(link.clicks)}</td>
                    <td className="py-2 text-right text-text-primary">{fmtNum(link.unique_clicks)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Card>

      <Card title="Geography">
        <div className="grid gap-4 sm:grid-cols-2">
          <div>
            <p className="mb-2 text-[11px] font-medium uppercase tracking-wide text-text-muted">Countries</p>
            <BarRows
              items={geography.countries.map((c) => ({ name: c.country, events: c.events }))}
              emptyHint="No located opens or clicks yet."
            />
          </div>
          <div>
            <p className="mb-2 text-[11px] font-medium uppercase tracking-wide text-text-muted">Cities</p>
            <BarRows
              items={geography.cities.map((c) => ({ name: c.city, events: c.events }))}
              emptyHint="No city-level data yet."
            />
          </div>
        </div>
        <p className="mt-3 text-xs text-text-muted">{fmtNum(geography.unknown_events)} events with no location.</p>
        <div className="mt-2">
          <InfoNote>{geography.note}</InfoNote>
        </div>
      </Card>

      <Card title="Devices">
        <div className="grid gap-4 sm:grid-cols-3">
          <div>
            <p className="mb-2 text-[11px] font-medium uppercase tracking-wide text-text-muted">Devices</p>
            <BarRows items={devices.devices} emptyHint="No device data yet." />
          </div>
          <div>
            <p className="mb-2 text-[11px] font-medium uppercase tracking-wide text-text-muted">Operating systems</p>
            <BarRows items={devices.operating_systems} emptyHint="No OS data yet." />
          </div>
          <div>
            <p className="mb-2 text-[11px] font-medium uppercase tracking-wide text-text-muted">Clients</p>
            <BarRows items={devices.clients} emptyHint="No client data yet." />
          </div>
        </div>
        <p className="mt-3 text-xs text-text-muted">
          {fmtNum(devices.proxied_events)} events came through a privacy proxy (Apple MPP, Gmail image cache) and
          are excluded from the device breakdown above because they report the proxy&apos;s device, not the
          reader&apos;s.
        </p>
      </Card>
    </div>
  );
}
