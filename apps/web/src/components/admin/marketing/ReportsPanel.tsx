"use client";

/**
 * Reports — campaigns UX spec §2.8, built against the aggregate that shipped
 * after the spec was written: `GET /admin/marketing/reports?days=`
 * (`marketing_analytics.reports_overview`), which returns one row per
 * non-archived campaign plus a `by_creator` rollup. One request feeds this
 * whole screen — never one `analytics()` call per campaign, which the spec
 * itself calls out as the N+1 this endpoint exists to avoid (§2.8, §6-G2).
 *
 * Creator comparison leads the page (~95% of usage is per-creator, §1.2),
 * the full per-campaign table sits beneath it, and a hand-rolled SVG chart
 * closes it out. The chart compares Open % against Human open % rather than
 * a sends-over-time trend: `reports_overview()` returns one summed total per
 * creator for the whole date-range window, not a per-day series broken out
 * by creator, so a trend line would have to be invented — the rule this
 * component follows throughout is every number comes from a real endpoint.
 * Open %-vs-human-open % is real, per-creator, and doubles as the visual for
 * the measurement caveat every number on this screen carries (see the
 * InfoNote below): open_pct includes privacy-proxy opens (Apple Mail Privacy
 * Protection, Gmail's image cache), human_open_pct does not.
 *
 * Self-fetching, like every other panel in this directory.
 */

import { Fragment, useCallback, useEffect, useMemo, useState } from "react";
import { ArrowDown, ArrowUp, ChevronDown, ChevronRight, Download, Search } from "lucide-react";

import { marketingApi } from "./api";
import {
  buildCreatorOptions,
  CreatorSwitcher,
  findCreatorOption,
  matchesCreatorSelection,
  PLATFORM_CREATOR_ID,
  type CreatorOption,
  type RawCoach,
} from "./CreatorSwitcher";
import type { CampaignChannel, CreatorReportRow, ReportsOverview } from "./types";
import { Card, EmptyState, InfoNote, StatusPill, cardTitleClass, formatUsd, ghostButtonClass, inputClass, pct } from "./ui";

function errorMessage(err: unknown, fallback: string): string {
  return err instanceof Error ? err.message : fallback;
}

/** Same rounding as marketing_analytics._rate() — kept in lockstep so a
 * combined-creator-group total (e.g. Jacob + Nuno) never disagrees with the
 * backend's own per-coach percentage by a rounding quirk. */
function rate(numerator: number, denominator: number): number {
  return denominator ? Math.round(((100 * numerator) / denominator) * 10) / 10 : 0;
}

const DAY_OPTIONS: { value: number; label: string }[] = [
  { value: 7, label: "7 days" },
  { value: 30, label: "30 days" },
  { value: 90, label: "90 days" },
];

const CHANNEL_LABEL: Record<CampaignChannel, string> = { email: "Email", sms: "SMS", multi: "Email + SMS" };

type CreatorComparisonRow = {
  option: CreatorOption;
  campaigns: number;
  sent: number;
  delivered: number;
  opens: number;
  human_opens: number;
  clicks: number;
  unsubscribes: number;
  cost_usd: number;
  open_pct: number;
  human_open_pct: number;
  click_pct: number;
  unsubscribe_pct: number;
};

const UNKNOWN_CREATOR_OPTION: CreatorOption = { id: "__unknown", label: "Other creator", handles: [], coachIds: [] };

/** Re-buckets the backend's by-coach_id rollup into the UI's display groups
 * (e.g. Jacob + Nuno's separate coach_ids combine into one "Jacob & Nuno"
 * row) — the backend has no concept of that pairing, it's UI-only (see
 * CreatorSwitcher.tsx's COMBINED_CREATOR_GROUPS). */
function buildCreatorComparison(byCreator: CreatorReportRow[], options: CreatorOption[]): CreatorComparisonRow[] {
  const buckets = new Map<string, CreatorComparisonRow>();

  const bucketFor = (option: CreatorOption): CreatorComparisonRow => {
    const existing = buckets.get(option.id);
    if (existing) return existing;
    const fresh: CreatorComparisonRow = {
      option,
      campaigns: 0,
      sent: 0,
      delivered: 0,
      opens: 0,
      human_opens: 0,
      clicks: 0,
      unsubscribes: 0,
      cost_usd: 0,
      open_pct: 0,
      human_open_pct: 0,
      click_pct: 0,
      unsubscribe_pct: 0,
    };
    buckets.set(option.id, fresh);
    return fresh;
  };

  for (const row of byCreator) {
    const option = findCreatorOption(row.coach_id, options) ?? UNKNOWN_CREATOR_OPTION;
    const bucket = bucketFor(option);
    bucket.campaigns += row.campaigns;
    bucket.sent += row.sent;
    bucket.delivered += row.delivered;
    bucket.opens += row.opens;
    bucket.human_opens += row.human_opens;
    bucket.clicks += row.clicks;
    bucket.unsubscribes += row.unsubscribes;
    bucket.cost_usd += row.cost_usd;
  }

  const out = Array.from(buckets.values()).map((b) => ({
    ...b,
    cost_usd: Math.round(b.cost_usd * 100) / 100,
    open_pct: rate(b.opens, b.delivered),
    human_open_pct: rate(b.human_opens, b.delivered),
    click_pct: rate(b.clicks, b.delivered),
    unsubscribe_pct: rate(b.unsubscribes, b.delivered),
  }));

  out.sort((a, b) => b.sent - a.sent);
  // FitFo's own platform-wide bucket renders last, visually secondary — the
  // same convention as Home's rollup and the creator switcher's own option
  // order (~95% of usage is creator-scoped, not FitFo-app-level, §1.2).
  out.sort((a, b) => {
    if (a.option.id === PLATFORM_CREATOR_ID) return 1;
    if (b.option.id === PLATFORM_CREATOR_ID) return -1;
    return 0;
  });
  return out;
}

type CreatorSortKey = "creator" | "campaigns" | "sent" | "delivered" | "open_pct" | "human_open_pct" | "click_pct" | "unsubscribe_pct" | "cost_usd";
type CampaignSortKey = "name" | "creator" | "channel" | "status" | "sent" | "delivered" | "open_pct" | "human_open_pct" | "click_pct" | "unsubscribe_pct" | "cost_usd";

function SortTh<K extends string>({
  label,
  sortKey,
  sort,
  onClick,
  align,
}: {
  label: string;
  sortKey: K;
  sort: { key: K; dir: 1 | -1 };
  onClick: (key: K) => void;
  align?: "right";
}) {
  const active = sort.key === sortKey;
  return (
    <th className={`px-3 py-2 ${align === "right" ? "text-right" : "text-left"}`}>
      <button
        type="button"
        onClick={() => onClick(sortKey)}
        className={`inline-flex items-center gap-1 ${active ? "text-text-primary" : "hover:text-text-primary"}`}
      >
        {label}
        {active ? sort.dir === 1 ? <ArrowUp className="h-3 w-3" aria-hidden /> : <ArrowDown className="h-3 w-3" aria-hidden /> : null}
      </button>
    </th>
  );
}

export function ReportsPanel(props: {
  onCampaignClick: (campaignId: string) => void;
  onError: (message: string) => void;
}): React.JSX.Element {
  const { onCampaignClick, onError } = props;

  const [days, setDays] = useState(30);
  const [data, setData] = useState<ReportsOverview | null>(null);
  const [coaches, setCoaches] = useState<RawCoach[]>([]);
  const [loading, setLoading] = useState(true);
  const [loaded, setLoaded] = useState(false);

  const [expanded, setExpanded] = useState<Set<string>>(new Set());
  const [creatorSort, setCreatorSort] = useState<{ key: CreatorSortKey; dir: 1 | -1 }>({ key: "sent", dir: -1 });

  const [tableCreator, setTableCreator] = useState<string | "all">("all");
  const [search, setSearch] = useState("");
  const [campaignSort, setCampaignSort] = useState<{ key: CampaignSortKey; dir: 1 | -1 }>({ key: "sent", dir: -1 });

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const [reportsRes, optionsRes] = await Promise.all([marketingApi.reports({ days }), marketingApi.options()]);
      setData(reportsRes);
      setCoaches(optionsRes.coaches);
      setLoaded(true);
    } catch (err) {
      onError(errorMessage(err, "Could not load reports."));
    } finally {
      setLoading(false);
    }
  }, [days, onError]);

  useEffect(() => {
    void load();
  }, [load]);

  const creatorOptions = useMemo(() => buildCreatorOptions(coaches, { includeFitfo: true }), [coaches]);
  const rows = useMemo(() => data?.rows ?? [], [data]);
  const totalSent = useMemo(() => rows.reduce((sum, r) => sum + r.sent, 0), [rows]);

  const comparison = useMemo(
    () => buildCreatorComparison(data?.by_creator ?? [], creatorOptions),
    [data, creatorOptions],
  );

  const sortedComparison = useMemo(() => {
    const list = comparison.slice();
    const { key, dir } = creatorSort;
    list.sort((a, b) => {
      let cmp = 0;
      if (key === "creator") cmp = a.option.label.localeCompare(b.option.label);
      else cmp = (a[key] as number) - (b[key] as number);
      return cmp !== 0 ? cmp * dir : 0;
    });
    return list;
  }, [comparison, creatorSort]);

  const toggleCreatorSort = (key: CreatorSortKey) =>
    setCreatorSort((current) => (current.key === key ? { key, dir: current.dir === 1 ? -1 : 1 } : { key, dir: -1 }));

  const toggleExpanded = (id: string) =>
    setExpanded((current) => {
      const next = new Set(current);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });

  const campaignsFor = useCallback(
    (option: CreatorOption) => rows.filter((r) => matchesCreatorSelection(r.coach_id, option.id, creatorOptions)),
    [rows, creatorOptions],
  );

  const filteredCampaignRows = useMemo(() => {
    const term = search.trim().toLowerCase();
    return rows
      .filter((r) => matchesCreatorSelection(r.coach_id, tableCreator, creatorOptions))
      .filter((r) => !term || r.name.toLowerCase().includes(term) || r.key.toLowerCase().includes(term));
  }, [rows, tableCreator, creatorOptions, search]);

  const sortedCampaignRows = useMemo(() => {
    const list = filteredCampaignRows.slice();
    const { key, dir } = campaignSort;
    list.sort((a, b) => {
      let cmp = 0;
      if (key === "name") cmp = a.name.localeCompare(b.name);
      else if (key === "creator") {
        const aLabel = findCreatorOption(a.coach_id, creatorOptions)?.label ?? "";
        const bLabel = findCreatorOption(b.coach_id, creatorOptions)?.label ?? "";
        cmp = aLabel.localeCompare(bLabel);
      } else if (key === "channel") cmp = CHANNEL_LABEL[a.channel].localeCompare(CHANNEL_LABEL[b.channel]);
      else if (key === "status") cmp = a.status.localeCompare(b.status);
      else cmp = (a[key] as number) - (b[key] as number);
      return cmp !== 0 ? cmp * dir : a.name.localeCompare(b.name);
    });
    return list;
  }, [filteredCampaignRows, campaignSort, creatorOptions]);

  const toggleCampaignSort = (key: CampaignSortKey) =>
    setCampaignSort((current) => (current.key === key ? { key, dir: current.dir === 1 ? -1 : 1 } : { key, dir: -1 }));

  const showCreatorColumn = tableCreator === "all";

  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className={cardTitleClass}>Reports</h2>
          <p className="text-xs text-text-muted">Creator comparison first, then every campaign — §2.8.</p>
        </div>
        <div className="flex flex-wrap gap-1.5">
          {DAY_OPTIONS.map((opt) => (
            <button
              key={opt.value}
              type="button"
              onClick={() => setDays(opt.value)}
              className={`rounded-full px-3 py-1 text-[11px] font-medium ${
                days === opt.value
                  ? "bg-primary-soft text-primary-soft-text"
                  : "border border-border-soft text-text-secondary hover:text-text-primary"
              }`}
            >
              {opt.label}
            </button>
          ))}
        </div>
      </div>

      <InfoNote>
        <strong className="text-text-secondary">Open %</strong> includes automated opens triggered by privacy proxies
        (Apple Mail Privacy Protection, Gmail&rsquo;s image cache) as well as opens by a real person.{" "}
        <strong className="text-text-secondary">Human open %</strong> counts only opens the proxy filter didn&rsquo;t
        catch — it is always the lower, more honest number. Both are shown on every row below; never read Open % alone
        as &ldquo;how many people looked at this.&rdquo; All figures are real sends/events from the last {days} days —
        nothing here is estimated.
      </InfoNote>

      {loading && !loaded ? (
        <p className="text-sm text-text-muted">Loading reports…</p>
      ) : rows.length === 0 ? (
        <EmptyState title="No campaigns yet" hint="Reports fill in once a campaign exists and sends something." />
      ) : totalSent === 0 ? (
        <EmptyState title="Nothing has sent yet" hint="Reports fill in once a campaign goes out." />
      ) : (
        <>
          <Card title="By creator">
            <div className="-mx-4 -mt-4 overflow-x-auto sm:-mx-5 sm:-mt-5">
              <table className="w-full min-w-[760px] border-collapse text-sm">
                <thead>
                  <tr className="border-b border-border-soft text-left text-[11px] font-semibold uppercase tracking-wide text-text-muted">
                    <SortTh label="Creator" sortKey="creator" sort={creatorSort} onClick={toggleCreatorSort} />
                    <SortTh label="Campaigns" sortKey="campaigns" sort={creatorSort} onClick={toggleCreatorSort} align="right" />
                    <SortTh label="Sent" sortKey="sent" sort={creatorSort} onClick={toggleCreatorSort} align="right" />
                    <SortTh label="Delivered" sortKey="delivered" sort={creatorSort} onClick={toggleCreatorSort} align="right" />
                    <SortTh label="Open %" sortKey="open_pct" sort={creatorSort} onClick={toggleCreatorSort} align="right" />
                    <SortTh label="Human open %" sortKey="human_open_pct" sort={creatorSort} onClick={toggleCreatorSort} align="right" />
                    <SortTh label="Click %" sortKey="click_pct" sort={creatorSort} onClick={toggleCreatorSort} align="right" />
                    <SortTh label="Unsub %" sortKey="unsubscribe_pct" sort={creatorSort} onClick={toggleCreatorSort} align="right" />
                    <SortTh label="Cost" sortKey="cost_usd" sort={creatorSort} onClick={toggleCreatorSort} align="right" />
                  </tr>
                </thead>
                <tbody>
                  {sortedComparison.map((row) => {
                    const isOpen = expanded.has(row.option.id);
                    const nested = isOpen ? campaignsFor(row.option) : [];
                    return (
                      // Fragment carries the key: React needs it on the
                      // outermost node the map returns, not on a child.
                      <Fragment key={row.option.id}>
                        <tr
                          className="cursor-pointer border-b border-border-soft last:border-0 hover:bg-surface-muted/40"
                          onClick={() => toggleExpanded(row.option.id)}
                        >
                          <td className="py-2 pr-3 text-text-primary">
                            <span className="inline-flex items-center gap-1.5">
                              {isOpen ? (
                                <ChevronDown className="h-3.5 w-3.5 text-text-muted" aria-hidden />
                              ) : (
                                <ChevronRight className="h-3.5 w-3.5 text-text-muted" aria-hidden />
                              )}
                              <span className={row.option.id === PLATFORM_CREATOR_ID ? "text-text-secondary" : "font-medium"}>
                                {row.option.label}
                              </span>
                            </span>
                          </td>
                          <td className="px-3 py-2 text-right text-text-secondary">{row.campaigns}</td>
                          <td className="px-3 py-2 text-right text-text-secondary">{row.sent.toLocaleString()}</td>
                          <td className="px-3 py-2 text-right text-text-secondary">{row.delivered.toLocaleString()}</td>
                          <td className="px-3 py-2 text-right text-text-primary">{pct(row.open_pct)}</td>
                          <td className="px-3 py-2 text-right text-text-secondary">{pct(row.human_open_pct)}</td>
                          <td className="px-3 py-2 text-right text-text-secondary">{pct(row.click_pct)}</td>
                          <td className="px-3 py-2 text-right text-text-secondary">{pct(row.unsubscribe_pct)}</td>
                          <td className="px-3 py-2 text-right text-text-secondary">{formatUsd(row.cost_usd)}</td>
                        </tr>
                        {isOpen
                          ? nested.map((campaign) => (
                              <tr
                                key={campaign.campaign_id}
                                className="cursor-pointer border-b border-border-soft bg-surface-muted/20 text-xs last:border-0 hover:bg-surface-muted/50"
                                onClick={(e) => {
                                  e.stopPropagation();
                                  onCampaignClick(campaign.campaign_id);
                                }}
                              >
                                <td className="py-2 pl-8 pr-3 text-text-secondary">
                                  {campaign.name} <StatusPill status={campaign.status} />
                                </td>
                                <td className="px-3 py-2 text-right text-text-muted">—</td>
                                <td className="px-3 py-2 text-right text-text-muted">{campaign.sent.toLocaleString()}</td>
                                <td className="px-3 py-2 text-right text-text-muted">{campaign.delivered.toLocaleString()}</td>
                                <td className="px-3 py-2 text-right text-text-muted">{pct(campaign.open_pct)}</td>
                                <td className="px-3 py-2 text-right text-text-muted">{pct(campaign.human_open_pct)}</td>
                                <td className="px-3 py-2 text-right text-text-muted">{pct(campaign.click_pct)}</td>
                                <td className="px-3 py-2 text-right text-text-muted">{pct(campaign.unsubscribe_pct)}</td>
                                <td className="px-3 py-2 text-right text-text-muted">{formatUsd(campaign.cost_usd)}</td>
                              </tr>
                            ))
                          : null}
                      </Fragment>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </Card>

          <Card title="Open % vs. human open %, by creator">
            <CreatorRateChart rows={sortedComparison} />
          </Card>

          <Card
            title="Every campaign"
            actions={
              <div className="flex flex-wrap items-center gap-2">
                <div className="relative w-full sm:w-52">
                  <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-text-muted" />
                  <input
                    type="text"
                    value={search}
                    onChange={(e) => setSearch(e.target.value)}
                    placeholder="Search campaigns…"
                    className={`${inputClass} pl-8`}
                  />
                </div>
                <CreatorSwitcher coaches={coaches} value={tableCreator} onChange={setTableCreator} />
              </div>
            }
          >
            {sortedCampaignRows.length === 0 ? (
              <EmptyState title="No campaigns match." hint="Try clearing the search or creator filter." />
            ) : (
              <div className="-mx-4 -mt-4 overflow-x-auto sm:-mx-5 sm:-mt-5">
                <table className="w-full min-w-[820px] border-collapse text-sm">
                  <thead>
                    <tr className="border-b border-border-soft text-left text-[11px] font-semibold uppercase tracking-wide text-text-muted">
                      <SortTh label="Name" sortKey="name" sort={campaignSort} onClick={toggleCampaignSort} />
                      {showCreatorColumn ? (
                        <SortTh label="Creator" sortKey="creator" sort={campaignSort} onClick={toggleCampaignSort} />
                      ) : null}
                      <SortTh label="Channel" sortKey="channel" sort={campaignSort} onClick={toggleCampaignSort} />
                      <SortTh label="Status" sortKey="status" sort={campaignSort} onClick={toggleCampaignSort} />
                      <SortTh label="Sent" sortKey="sent" sort={campaignSort} onClick={toggleCampaignSort} align="right" />
                      <SortTh label="Delivered" sortKey="delivered" sort={campaignSort} onClick={toggleCampaignSort} align="right" />
                      <SortTh label="Open %" sortKey="open_pct" sort={campaignSort} onClick={toggleCampaignSort} align="right" />
                      <SortTh label="Human open %" sortKey="human_open_pct" sort={campaignSort} onClick={toggleCampaignSort} align="right" />
                      <SortTh label="Click %" sortKey="click_pct" sort={campaignSort} onClick={toggleCampaignSort} align="right" />
                      <SortTh label="Unsub %" sortKey="unsubscribe_pct" sort={campaignSort} onClick={toggleCampaignSort} align="right" />
                      <SortTh label="Cost" sortKey="cost_usd" sort={campaignSort} onClick={toggleCampaignSort} align="right" />
                      <th className="px-3 py-2 text-right">CSV</th>
                    </tr>
                  </thead>
                  <tbody>
                    {sortedCampaignRows.map((row) => (
                      <tr
                        key={row.campaign_id}
                        className="cursor-pointer border-b border-border-soft last:border-0 hover:bg-surface-muted/40"
                        onClick={() => onCampaignClick(row.campaign_id)}
                      >
                        <td className="max-w-[220px] truncate py-2 pr-3 font-medium text-text-primary" title={row.name}>
                          {row.name}
                        </td>
                        {showCreatorColumn ? (
                          <td className="px-3 py-2 text-text-secondary">
                            {findCreatorOption(row.coach_id, creatorOptions)?.label ?? "Unknown creator"}
                          </td>
                        ) : null}
                        <td className="px-3 py-2 text-text-secondary">{CHANNEL_LABEL[row.channel]}</td>
                        <td className="px-3 py-2">
                          <StatusPill status={row.status} />
                        </td>
                        <td className="px-3 py-2 text-right text-text-secondary">{row.sent.toLocaleString()}</td>
                        <td className="px-3 py-2 text-right text-text-secondary">{row.delivered.toLocaleString()}</td>
                        <td className="px-3 py-2 text-right text-text-primary">{pct(row.open_pct)}</td>
                        <td className="px-3 py-2 text-right text-text-secondary">{pct(row.human_open_pct)}</td>
                        <td className="px-3 py-2 text-right text-text-secondary">{pct(row.click_pct)}</td>
                        <td className="px-3 py-2 text-right text-text-secondary">{pct(row.unsubscribe_pct)}</td>
                        <td className="px-3 py-2 text-right text-text-secondary">{formatUsd(row.cost_usd)}</td>
                        <td className="px-3 py-2 text-right">
                          <a
                            href={marketingApi.exportUrl(row.campaign_id)}
                            onClick={(e) => e.stopPropagation()}
                            className={`${ghostButtonClass} inline-flex items-center gap-1`}
                            title="Export this campaign's per-recipient sends as CSV"
                          >
                            <Download className="h-3 w-3" aria-hidden />
                          </a>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
            <p className="mt-3 text-[11px] text-text-muted">
              Export is per campaign (the ⬇ above) — there is no single combined export across every campaign yet.
            </p>
          </Card>
        </>
      )}
    </div>
  );
}

/**
 * Hand-rolled grouped bar chart, bars-only inside the svg (no text) — same
 * convention as AnalyticsPanel's TimelineChart: a `preserveAspectRatio="none"`
 * svg distorts glyph aspect ratio, so labels live as HTML siblings instead.
 */
function CreatorRateChart({ rows }: { rows: CreatorComparisonRow[] }) {
  if (rows.length === 0) {
    return <EmptyState title="Nothing to chart yet" hint="Appears once at least one creator has a delivered send." />;
  }
  const W = 640;
  const H = 180;
  const PAD = 8;
  const n = rows.length;
  const groupW = (W - PAD * 2) / n;
  const barW = Math.max(6, Math.min(26, groupW * 0.26));
  const gap = barW * 0.3;
  const yFor = (value: number) => H - PAD - (Math.min(100, Math.max(0, value)) / 100) * (H - PAD * 2);

  return (
    <div>
      <div className="relative h-40 w-full sm:h-48">
        <svg viewBox={`0 0 ${W} ${H}`} preserveAspectRatio="none" width="100%" height="100%" className="absolute inset-0">
          <line x1={0} y1={H - PAD} x2={W} y2={H - PAD} stroke="currentColor" strokeWidth={1} className="text-border-soft" />
          {rows.map((row, i) => {
            const cx = PAD + groupW * i + groupW / 2;
            const openY = yFor(row.open_pct);
            const humanY = yFor(row.human_open_pct);
            const xOpen = cx - gap / 2 - barW;
            const xHuman = cx + gap / 2;
            return (
              <g key={row.option.id}>
                <rect x={xOpen} y={openY} width={barW} height={H - PAD - openY} className="text-primary" fill="currentColor" opacity={0.85} />
                <rect x={xHuman} y={humanY} width={barW} height={H - PAD - humanY} className="text-emerald-400" fill="currentColor" />
              </g>
            );
          })}
        </svg>
      </div>
      <div
        className="mt-2 grid gap-1 text-center text-[10px] text-text-muted"
        style={{ gridTemplateColumns: `repeat(${n}, minmax(0, 1fr))` }}
      >
        {rows.map((row) => (
          <span key={row.option.id} className="truncate" title={row.option.label}>
            {row.option.label}
          </span>
        ))}
      </div>
      <div className="mt-2 flex flex-wrap items-center justify-center gap-3 text-[11px] text-text-muted">
        <span className="flex items-center gap-1.5">
          <span className="inline-block h-2 w-2 rounded-full bg-primary" /> Open % (incl. proxy opens)
        </span>
        <span className="flex items-center gap-1.5">
          <span className="inline-block h-2 w-2 rounded-full bg-emerald-400" /> Human open %
        </span>
      </div>
      <p className="mt-2 text-[11px] text-text-muted">
        A totals snapshot for the selected date range, not a trend over time — the reports endpoint returns one summed
        figure per creator per window, not a daily series broken out by creator.
      </p>
    </div>
  );
}
