"use client";

/**
 * Campaigns Home — the creator-first landing dashboard (campaigns UX spec, §2.1).
 *
 * What this answers: what's running for each creator, what's reachable, and
 * what needs a human right now. Per-creator rows lead the page; FitFo's own
 * platform-wide sends are one more row, visually secondary, rather than a
 * peer section — that ordering is the whole point (~95% of usage is
 * creator-scoped, see §1.2).
 *
 * Self-fetching, like every other panel in this directory (BroadcastPanel,
 * InboxPanel, …) — the parent page only owns `overview` today (it already
 * needs it for the tables-ready gate), so this component loads its own
 * campaigns/coaches/lists/reach numbers rather than expecting them lifted.
 *
 * Every number here comes from a real endpoint. Where the spec calls for a
 * number the backend can't produce yet (per-creator open/click rate,
 * per-creator spend — both need the cross-campaign reporting aggregate in
 * §6-G2), this renders a labelled placeholder instead of estimating one.
 */

import { useCallback, useEffect, useMemo, useState } from "react";

import { marketingApi } from "./api";
import {
  buildCreatorOptions,
  matchesCreatorSelection,
  PLATFORM_CREATOR_ID,
  resolveCreateCoachHint,
  type CreatorOption,
  type RawCoach,
} from "./CreatorSwitcher";
import type { Campaign, CampaignStatus, LeadList, Overview } from "./types";
import {
  Card,
  ConfirmModal,
  EmptyState,
  InfoNote,
  Metric,
  StatusPill,
  WarnNote,
  cardTitleClass,
  formatUsd,
  ghostButtonClass,
  primaryButtonClass,
} from "./ui";

const STATUS_ORDER: Record<CampaignStatus, number> = { active: 0, paused: 1, draft: 2, archived: 3 };

/** Per-creator rates keyed by coach_id; "" is the FitFo platform-wide bucket. */
type CreatorStats = Record<string, { open_pct: number; human_open_pct: number; click_pct: number; cost_usd: number }>;

function errorMessage(err: unknown, fallback: string): string {
  return err instanceof Error ? err.message : fallback;
}

type CreatorCounts = { active: number; paused: number; draft: number; archived: number };

type CreatorRollup = {
  option: CreatorOption;
  counts: CreatorCounts;
  totalCampaigns: number;
  reachable: number;
  campaigns: Campaign[];
};

type AttentionItem = {
  severity: "warn" | "bad";
  message: string;
  campaignId?: string;
};

export function HomeDashboard(props: {
  overview: Overview | null;
  onOpenCampaign: (campaignId: string) => void;
  onCreate: (coachId?: string | null) => void;
  onError: (message: string) => void;
}): React.JSX.Element {
  const { overview, onOpenCampaign, onCreate, onError } = props;
  const tablesReady = Boolean(overview?.tables_ready);

  const [campaigns, setCampaigns] = useState<Campaign[]>([]);
  const [coaches, setCoaches] = useState<RawCoach[]>([]);
  const [lists, setLists] = useState<LeadList[]>([]);
  const [loaded, setLoaded] = useState(false);
  const [loading, setLoading] = useState(true);
  const [reach, setReach] = useState<{ emailable: number | null; smsable: number | null }>({
    emailable: null,
    smsable: null,
  });

  const [creatorStats, setCreatorStats] = useState<CreatorStats>({});
  const [localNotice, setLocalNotice] = useState<string | null>(null);
  const [seedPlan, setSeedPlan] = useState<Record<string, unknown> | null>(null);
  const [confirmSeed, setConfirmSeed] = useState(false);
  const [seedBusy, setSeedBusy] = useState(false);

  const loadAll = useCallback(async () => {
    setLoading(true);
    try {
      const [campaignsRes, optionsRes, listsRes] = await Promise.all([
        marketingApi.campaigns(true),
        marketingApi.options(),
        marketingApi.lists(),
      ]);
      setCampaigns(campaignsRes.campaigns);
      setCoaches(optionsRes.coaches);
      setLists(listsRes.lists);
      setLoaded(true);
    } catch (err) {
      onError(errorMessage(err, "Could not load the campaigns dashboard."));
    } finally {
      setLoading(false);
    }
  }, [onError]);

  useEffect(() => {
    if (!tablesReady) return;
    void loadAll();
  }, [tablesReady, loadAll]);

  // The reach-reality-check numbers (§1.2): a real subscribed-contact count
  // per channel, not the hardcoded reference figures from the spec — those
  // are illustrative, not something to freeze into the UI.
  useEffect(() => {
    if (!tablesReady) return;
    let cancelled = false;
    Promise.all([
      marketingApi.contacts({ email_status: "subscribed", limit: 1 }),
      marketingApi.contacts({ sms_status: "subscribed", limit: 1 }),
    ])
      .then(([emailRes, smsRes]) => {
        if (!cancelled) setReach({ emailable: emailRes.total, smsable: smsRes.total });
      })
      .catch((err) => {
        if (!cancelled) onError(errorMessage(err, "Could not load reach numbers."));
      });
    return () => {
      cancelled = true;
    };
  }, [tablesReady, onError]);

  useEffect(() => {
    if (!tablesReady) return;
    let cancelled = false;
    marketingApi
      .reports({ days: 30 })
      .then((data) => {
        if (cancelled) return;
        const next: CreatorStats = {};
        for (const row of data.by_creator ?? []) {
          next[row.coach_id ?? ""] = {
            open_pct: row.open_pct,
            human_open_pct: row.human_open_pct,
            click_pct: row.click_pct,
            cost_usd: row.cost_usd,
          };
        }
        setCreatorStats(next);
      })
      .catch(() => {
        // Reporting is supplementary here — the rest of the dashboard is
        // still useful without it, so a failure stays silent rather than
        // throwing a toast over the whole screen.
        if (!cancelled) setCreatorStats({});
      });
    return () => {
      cancelled = true;
    };
  }, [tablesReady]);

  useEffect(() => {
    if (!localNotice) return;
    const timer = window.setTimeout(() => setLocalNotice(null), 6000);
    return () => window.clearTimeout(timer);
  }, [localNotice]);

  const creatorOptions = useMemo(() => buildCreatorOptions(coaches, { includeFitfo: true }), [coaches]);

  const rollups: CreatorRollup[] = useMemo(() => {
    return creatorOptions.map((option) => {
      const own = campaigns.filter((c) => matchesCreatorSelection(c.coach_id, option.id, creatorOptions));
      const counts = own.reduce(
        (acc, c) => {
          acc[c.status] += 1;
          return acc;
        },
        { active: 0, paused: 0, draft: 0, archived: 0 } as CreatorCounts,
      );
      const ownIds = new Set(own.map((c) => c.id));
      const reachable = lists
        .filter((l) => l.campaign_id && ownIds.has(l.campaign_id))
        .reduce((sum, l) => sum + (l.member_count ?? 0), 0);
      const sorted = own
        .slice()
        .sort(
          (a, b) => STATUS_ORDER[a.status] - STATUS_ORDER[b.status] || b.updated_at.localeCompare(a.updated_at),
        );
      return { option, counts, totalCampaigns: own.length, reachable, campaigns: sorted };
    });
  }, [campaigns, lists, creatorOptions]);

  // Home's first-run helper (§4): the big centered "nothing running" state
  // covers the true zero-campaign case; this narrower card covers "some
  // creators have campaigns, others don't yet" and hides once every named
  // creator has at least one.
  const showSeedHelper = rollups.some(
    (r) => r.option.id !== PLATFORM_CREATOR_ID && r.totalCampaigns === 0,
  );

  const attentionItems: AttentionItem[] = useMemo(() => {
    const items: AttentionItem[] = [];
    for (const rollup of rollups) {
      const emptyDrafts = rollup.campaigns.filter(
        (c) => c.status === "draft" && (c.step_count ?? 0) === 0,
      );
      if (emptyDrafts.length) {
        items.push({
          severity: "warn",
          message: `${rollup.option.label} has ${emptyDrafts.length} draft${
            emptyDrafts.length === 1 ? "" : "s"
          } with no steps yet`,
        });
      }
      for (const c of rollup.campaigns.filter((c) => c.status === "paused")) {
        items.push({
          severity: "warn",
          message: `${rollup.option.label}'s "${c.name}" is paused — resume or archive it`,
          campaignId: c.id,
        });
      }
    }
    if (overview?.caps.sms.cap) {
      const used = overview.caps.sms.used / overview.caps.sms.cap;
      if (used >= 0.9) {
        items.push({
          severity: used >= 1 ? "bad" : "warn",
          message: `SMS carrier cap is at ${Math.round(used * 100)}% for today`,
        });
      }
    }
    const failedForwards = overview?.inbox?.failed_forward ?? 0;
    if (failedForwards > 0) {
      items.push({
        severity: "bad",
        message: `${failedForwards} failed forward${failedForwards === 1 ? "" : "s"} in the reply inbox`,
      });
    }
    return items.slice(0, 8);
  }, [rollups, overview]);

  const openSeedPlan = async () => {
    try {
      setSeedPlan(await marketingApi.seedPlan());
      setConfirmSeed(true);
    } catch (err) {
      onError(errorMessage(err, "Could not load the seed plan."));
    }
  };

  const runSeed = async () => {
    setSeedBusy(true);
    try {
      const result = await marketingApi.seed({ dry_run: false, include_sms_template: true });
      const created = Array.isArray(result.created) ? result.created.length : 0;
      const skipped = Array.isArray(result.skipped) ? result.skipped.length : 0;
      setLocalNotice(
        `Seeded ${created} campaign${created === 1 ? "" : "s"} as drafts` +
          (skipped ? `; skipped ${skipped} that already existed.` : "."),
      );
      setConfirmSeed(false);
      await loadAll();
    } catch (err) {
      onError(errorMessage(err, "Could not seed community campaigns."));
    } finally {
      setSeedBusy(false);
    }
  };

  if (!overview) {
    return <EmptyState title="Loading…" />;
  }

  if (!overview.tables_ready) {
    return (
      <EmptyState
        title="Campaigns need the marketing tables"
        hint={`Run apps/api/sql/${overview.migration_file} in the Supabase SQL editor, then reload this page.`}
      />
    );
  }

  const totalCampaigns = campaigns.length;
  const today = overview.summary?.today;

  return (
    <div className="flex flex-col gap-5">
      {!overview.settings.engine_enabled ? (
        <WarnNote>
          The sending engine is <strong>off</strong>. Nothing goes out even if a campaign shows
          &ldquo;active&rdquo; — turn it on under Settings when you&rsquo;re ready to send for real.
        </WarnNote>
      ) : null}

      {localNotice ? <InfoNote>{localNotice}</InfoNote> : null}

      {loading && !loaded ? (
        <p className="text-sm text-text-muted">Loading creators…</p>
      ) : totalCampaigns === 0 ? (
        <div className="rounded-2xl border border-dashed border-border px-6 py-12 text-center">
          <p className={cardTitleClass}>Nothing is running yet.</p>
          <p className="mx-auto mt-1 max-w-md text-sm text-text-muted">
            Seed the four community starter sequences as editable drafts, or start a brand-new
            campaign for one creator.
          </p>
          <div className="mt-5 flex flex-wrap items-center justify-center gap-2">
            <button type="button" onClick={() => void openSeedPlan()} className={ghostButtonClass}>
              Seed community campaigns
            </button>
            <button type="button" onClick={() => onCreate()} className={primaryButtonClass}>
              + New campaign
            </button>
          </div>
        </div>
      ) : (
        <>
          <Card
            title="By creator"
            actions={
              <button type="button" onClick={() => onCreate()} className={primaryButtonClass}>
                + New campaign
              </button>
            }
          >
            <div className="flex flex-col">
              {rollups.map((rollup) => (
                <CreatorRow
                  key={rollup.option.id}
                  stats={statsFor(rollup.option, creatorStats)}
                  rollup={rollup}
                  onOpenCampaign={onOpenCampaign}
                  onCreate={() =>
                    onCreate(resolveCreateCoachHint(rollup.option.id, creatorOptions))
                  }
                />
              ))}
            </div>
            <p className="mt-3 text-[11px] leading-snug text-text-muted">
              Rates are the last 30 days. Open % shown is the human figure — it excludes
              opens triggered by Apple and Gmail privacy proxies, so it is lower and truer
              than the raw number. Full breakdown under Reports.
            </p>
          </Card>

          <Card title="Right now (all creators)">
            <div className="grid gap-3 sm:grid-cols-3 lg:grid-cols-6">
              <Metric label="Sent today" value={today?.sends ?? 0} />
              <Metric label="Cost today" value={formatUsd(today?.cost_usd ?? 0)} />
              <Metric
                label="Failed today"
                value={today?.failed ?? 0}
                tone={(today?.failed ?? 0) > 0 ? "bad" : "default"}
              />
              <Metric
                label="SMS carrier cap"
                value={
                  overview.caps.sms.cap
                    ? `${overview.caps.sms.used} / ${overview.caps.sms.cap}`
                    : String(overview.caps.sms.used)
                }
                tone={overview.caps.sms.exhausted ? "bad" : "default"}
              />
              <Metric
                label="Emailable"
                value={reach.emailable === null ? "…" : reach.emailable.toLocaleString()}
                sub="Subscribed contacts, email"
              />
              <Metric
                label="SMS-able"
                value={reach.smsable === null ? "…" : reach.smsable.toLocaleString()}
                sub="Consented contacts, SMS"
              />
            </div>
          </Card>

          {attentionItems.length ? (
            <Card title="Needs attention">
              <ul className="flex flex-col gap-2">
                {attentionItems.map((item, index) => (
                  <li key={index}>
                    {item.campaignId ? (
                      <button
                        type="button"
                        onClick={() => onOpenCampaign(item.campaignId as string)}
                        className="w-full text-left"
                      >
                        <AttentionRow item={item} />
                      </button>
                    ) : (
                      <AttentionRow item={item} />
                    )}
                  </li>
                ))}
              </ul>
            </Card>
          ) : null}

          <Card title="Channel health">
            <div className="grid gap-2 sm:grid-cols-2">
              <HealthRow label="Email (Resend)" ok={overview.channels.email.configured} />
              <HealthRow label="SMS (Telnyx)" ok={overview.channels.sms.configured} />
              <HealthRow label="Marketing tables" ok={overview.tables_ready} />
              <HealthRow label="Engine" ok={overview.settings.engine_enabled} onLabel="ON" offLabel="OFF" />
            </div>
          </Card>

          {showSeedHelper ? (
            <Card title="Community campaigns">
              <p className="text-sm text-text-secondary">
                Seed the 4 pre-written 31-day nurture sequences, one per creator, as editable
                drafts.
              </p>
              <div className="mt-3">
                <button type="button" onClick={() => void openSeedPlan()} className={ghostButtonClass}>
                  Seed community campaigns
                </button>
              </div>
            </Card>
          ) : null}
        </>
      )}

      <ConfirmModal
        open={confirmSeed}
        title="Seed the community campaigns"
        confirmLabel="Create drafts"
        busy={seedBusy}
        onConfirm={() => void runSeed()}
        onCancel={() => setConfirmSeed(false)}
      >
        <p>
          Creates one 31-day nurture campaign per community (Jacob &amp; Nuno, Jesse, Gabe, Nirv)
          plus the SMS template, each with its own lead list.
        </p>
        <p className="font-medium text-text-primary">
          Everything is created as a draft. Nothing sends, and anything that already exists is
          skipped rather than overwritten.
        </p>
        {seedPlan ? <SeedPlanSummary plan={seedPlan} /> : null}
      </ConfirmModal>
    </div>
  );
}

function statsFor(
  option: { id: string; coachIds: string[] },
  stats: CreatorStats,
): CreatorStats[string] | undefined {
  const keys = option.id === PLATFORM_CREATOR_ID ? [""] : option.coachIds;
  const parts = keys.map((key) => stats[key]).filter(Boolean) as CreatorStats[string][];
  if (!parts.length) return undefined;
  if (parts.length === 1) return parts[0];
  // Rates are averaged, spend is summed — averaging spend would understate a
  // duo's real cost by half.
  const mean = (pick: (p: CreatorStats[string]) => number) =>
    Math.round((parts.reduce((sum, p) => sum + pick(p), 0) / parts.length) * 10) / 10;
  return {
    open_pct: mean((p) => p.open_pct),
    human_open_pct: mean((p) => p.human_open_pct),
    click_pct: mean((p) => p.click_pct),
    cost_usd: parts.reduce((sum, p) => sum + p.cost_usd, 0),
  };
}

function CreatorRow({
  stats,
  rollup,
  onOpenCampaign,
  onCreate,
}: {
  stats?: { open_pct: number; human_open_pct: number; click_pct: number; cost_usd: number };
  rollup: CreatorRollup;
  onOpenCampaign: (campaignId: string) => void;
  onCreate: () => void;
}) {
  const { option, counts, totalCampaigns, reachable, campaigns } = rollup;
  const isPlatform = option.id === PLATFORM_CREATOR_ID;
  const chips = campaigns.slice(0, 4);
  const overflow = campaigns.length - chips.length;

  return (
    <div className={`flex flex-col gap-2 py-3 ${isPlatform ? "mt-2 border-t border-border-soft pt-4" : ""}`}>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="min-w-0">
          <p
            className={
              isPlatform
                ? "truncate text-sm font-medium text-text-secondary"
                : "truncate font-display text-base font-bold text-text-primary"
            }
          >
            {option.label}
          </p>
          {option.handles.length ? (
            <p className="truncate text-[11px] text-text-muted">
              {option.handles.map((h) => `@${h}`).join(" + ")}
            </p>
          ) : null}
        </div>

        <div className="flex flex-wrap items-center gap-3 text-xs">
          <CountBadges counts={counts} />
          <span className="text-text-secondary">
            {reachable.toLocaleString()} reachable
          </span>
          {stats ? (
            <span
              className="text-text-muted"
              title="Last 30 days. Human open % excludes privacy-proxy opens."
            >
              open {stats.human_open_pct}% · click {stats.click_pct}% · spend{" "}
              {formatUsd(stats.cost_usd)}
            </span>
          ) : (
            <span className="text-text-muted" title="No sends in the last 30 days">
              no sends yet
            </span>
          )}
        </div>
      </div>

      {totalCampaigns === 0 ? (
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-dashed border-border-soft px-3 py-2">
          <span className="text-xs text-text-muted">Nothing yet for {option.label}</span>
          <button type="button" onClick={onCreate} className={ghostButtonClass}>
            + New campaign for {option.label}
          </button>
        </div>
      ) : (
        <div className="flex flex-wrap gap-1.5">
          {chips.map((c) => (
            <button
              key={c.id}
              type="button"
              onClick={() => onOpenCampaign(c.id)}
              className="flex items-center gap-1.5 rounded-full border border-border-soft px-2.5 py-1 text-[11px] text-text-secondary hover:border-border hover:text-text-primary"
            >
              <StatusPill status={c.status} />
              <span className="max-w-[12rem] truncate">{c.name}</span>
            </button>
          ))}
          {overflow > 0 ? (
            <span className="self-center text-[11px] text-text-muted">+{overflow} more</span>
          ) : null}
        </div>
      )}
    </div>
  );
}

function CountBadges({ counts }: { counts: CreatorCounts }) {
  const parts: string[] = [];
  if (counts.active) parts.push(`● ${counts.active} active`);
  if (counts.paused) parts.push(`⏸ ${counts.paused} paused`);
  if (counts.draft) parts.push(`○ ${counts.draft} draft`);
  if (counts.archived) parts.push(`▪ ${counts.archived} archived`);
  if (!parts.length) return null;
  return <span className="text-text-secondary">{parts.join("  ")}</span>;
}

function AttentionRow({ item }: { item: AttentionItem }) {
  return (
    <div
      className={`flex items-start gap-2 rounded-lg border px-3 py-2 text-sm ${
        item.severity === "bad"
          ? "border-red-500/30 bg-red-500/10 text-red-200"
          : "border-amber-500/30 bg-amber-500/10 text-amber-200"
      }`}
    >
      <span aria-hidden>⚠</span>
      <span className="min-w-0">{item.message}</span>
    </div>
  );
}

function HealthRow({
  label,
  ok,
  onLabel = "Ready",
  offLabel = "Not set up",
}: {
  label: string;
  ok: boolean;
  onLabel?: string;
  offLabel?: string;
}) {
  return (
    <p className="flex items-center gap-2 text-sm text-text-secondary">
      <span aria-hidden className={`h-2 w-2 shrink-0 rounded-full ${ok ? "bg-emerald-400" : "bg-red-500"}`} />
      {label}
      <span className="ml-auto text-xs text-text-muted">{ok ? onLabel : offLabel}</span>
    </p>
  );
}

function SeedPlanSummary({ plan }: { plan: Record<string, unknown> }) {
  const communities = Array.isArray(plan.communities)
    ? (plan.communities as Record<string, unknown>[])
    : [];
  if (!communities.length) return null;
  return (
    <ul className="space-y-1 text-xs">
      {communities.map((entry, index) => {
        const name = String(entry.name ?? entry.slug ?? `Community ${index + 1}`);
        const exists = Boolean(entry.exists);
        const note = entry.note ? String(entry.note) : null;
        return (
          <li key={name} className="rounded-lg border border-border-soft px-2.5 py-1.5">
            <span className="flex items-center justify-between gap-2">
              <span className="font-medium text-text-primary">{name}</span>
              <StatusPill status={exists ? "skipped" : "draft"} label={exists ? "exists" : "will create"} />
            </span>
            {note ? <span className="mt-1 block text-[11px] text-amber-300">{note}</span> : null}
          </li>
        );
      })}
    </ul>
  );
}
