"use client";

/**
 * /admin/campaigns — the single surface for every FitFo marketing send.
 *
 * This page replaced two: the broadcast composer that used to live here, and
 * the separate /admin/sms page (now a redirect). Both are tabs now, alongside
 * the automated campaign engine. One page because the things an operator has
 * to reason about together — who is suppressed, what today's carrier cap is,
 * what a message costs — were split across two pages that each showed half.
 *
 * The page itself only routes and holds shared state; every tab's real work
 * lives in components/admin/marketing/.
 */

import { Suspense, useCallback, useEffect, useMemo, useState } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import {
  Activity,
  BarChart3,
  DollarSign,
  Inbox,
  LayoutList,
  Megaphone,
  MessageSquareText,
  Settings2,
  ShieldBan,
} from "lucide-react";

import {
  AdminPageHeader,
  ADMIN_PAGE_MAIN_WIDE_CLASS,
} from "@/components/admin/AdminPageHeader";
import { AnalyticsPanel } from "@/components/admin/marketing/AnalyticsPanel";
import { AudiencePanel } from "@/components/admin/marketing/AudiencePanel";
import { BroadcastPanel } from "@/components/admin/marketing/BroadcastPanel";
import { CampaignList } from "@/components/admin/marketing/CampaignList";
import { CampaignSettingsPanel } from "@/components/admin/marketing/CampaignSettingsPanel";
import { EngineSettingsPanel } from "@/components/admin/marketing/EngineSettingsPanel";
import { InboxPanel } from "@/components/admin/marketing/InboxPanel";
import { PricingPanel } from "@/components/admin/marketing/PricingPanel";
import { SmsHealthPanel } from "@/components/admin/marketing/SmsHealthPanel";
import { StepEditor } from "@/components/admin/marketing/StepEditor";
import { SuppressionPanel } from "@/components/admin/marketing/SuppressionPanel";
import { marketingApi } from "@/components/admin/marketing/api";
import type {
  BlocksMeta,
  Campaign,
  CampaignSummary,
  Overview,
  Step,
  TestRecipient,
} from "@/components/admin/marketing/types";
import {
  Card,
  ConfirmModal,
  EmptyState,
  ErrorNote,
  InfoNote,
  Metric,
  StatusPill,
  ToastStack,
  WarnNote,
  cardTitleClass,
  formatUsd,
  ghostButtonClass,
  primaryButtonClass,
  useToasts,
} from "@/components/admin/marketing/ui";

type TabKey =
  | "overview"
  | "campaigns"
  | "broadcast"
  | "inbox"
  | "suppression"
  | "sms"
  | "pricing"
  | "settings";

const TABS: { key: TabKey; label: string; icon: typeof Megaphone }[] = [
  { key: "overview", label: "Overview", icon: Activity },
  { key: "campaigns", label: "Campaigns", icon: LayoutList },
  { key: "broadcast", label: "Broadcast", icon: Megaphone },
  { key: "inbox", label: "Inbox", icon: Inbox },
  { key: "suppression", label: "Suppression", icon: ShieldBan },
  { key: "sms", label: "SMS health", icon: MessageSquareText },
  { key: "pricing", label: "Pricing", icon: DollarSign },
  { key: "settings", label: "Settings", icon: Settings2 },
];

type CampaignTabKey = "steps" | "settings" | "audience" | "analytics";

const CAMPAIGN_TABS: { key: CampaignTabKey; label: string; icon: typeof Megaphone }[] = [
  { key: "steps", label: "Messages", icon: LayoutList },
  { key: "settings", label: "Schedule & setup", icon: Settings2 },
  { key: "audience", label: "Audience", icon: Inbox },
  { key: "analytics", label: "Analytics", icon: BarChart3 },
];

function isTabKey(value: string | null): value is TabKey {
  return TABS.some((tab) => tab.key === value);
}

function errorText(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function CampaignsDashboard() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const { toasts, pushOk, pushError } = useToasts();

  const requestedTab = searchParams.get("tab");
  const [tab, setTab] = useState<TabKey>(isTabKey(requestedTab) ? requestedTab : "overview");

  const [overview, setOverview] = useState<Overview | null>(null);
  const [overviewError, setOverviewError] = useState<string | null>(null);
  const [meta, setMeta] = useState<BlocksMeta | null>(null);
  const [testRecipients, setTestRecipients] = useState<TestRecipient[]>([]);

  const [campaigns, setCampaigns] = useState<Campaign[]>([]);
  const [campaignsLoading, setCampaignsLoading] = useState(true);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [detail, setDetail] = useState<CampaignSummary | null>(null);
  const [detailLoading, setDetailLoading] = useState(false);
  const [campaignTab, setCampaignTab] = useState<CampaignTabKey>("steps");
  const [selectedStepId, setSelectedStepId] = useState<string | null>(null);

  const [seedPlan, setSeedPlan] = useState<Record<string, unknown> | null>(null);
  const [seedBusy, setSeedBusy] = useState(false);
  const [confirmSeed, setConfirmSeed] = useState(false);

  const selectTab = useCallback(
    (next: TabKey) => {
      setTab(next);
      const params = new URLSearchParams(Array.from(searchParams.entries()));
      params.set("tab", next);
      router.replace(`/admin/campaigns?${params.toString()}`, { scroll: false });
    },
    [router, searchParams],
  );

  const loadOverview = useCallback(async () => {
    try {
      setOverview(await marketingApi.overview());
      setOverviewError(null);
    } catch (error) {
      setOverviewError(errorText(error));
    }
  }, []);

  const loadCampaigns = useCallback(async () => {
    setCampaignsLoading(true);
    try {
      const { campaigns: rows } = await marketingApi.campaigns();
      setCampaigns(rows);
      setSelectedId((current) => current ?? rows[0]?.id ?? null);
    } catch (error) {
      pushError(errorText(error));
    } finally {
      setCampaignsLoading(false);
    }
  }, [pushError]);

  const loadDetail = useCallback(
    async (campaignId: string) => {
      setDetailLoading(true);
      try {
        const summary = await marketingApi.campaign(campaignId);
        setDetail(summary);
        setSelectedStepId((current) =>
          summary.steps.some((step) => step.id === current)
            ? current
            : (summary.steps[0]?.id ?? null),
        );
      } catch (error) {
        pushError(errorText(error));
        setDetail(null);
      } finally {
        setDetailLoading(false);
      }
    },
    [pushError],
  );

  const loadTestRecipients = useCallback(async () => {
    try {
      const { recipients } = await marketingApi.testRecipients();
      setTestRecipients(recipients);
    } catch {
      // Only needed for test sends; a failure here must not stop the rest of
      // the dashboard from loading.
      setTestRecipients([]);
    }
  }, []);

  useEffect(() => {
    void loadOverview();
  }, [loadOverview]);

  // Everything below needs the marketing tables. Skipping the calls until the
  // migration is applied means a fresh environment shows one clear banner
  // rather than half a dozen identical 503 toasts.
  useEffect(() => {
    if (!overview?.tables_ready) return;
    void loadCampaigns();
    void loadTestRecipients();
    marketingApi
      .blocksMeta()
      .then(setMeta)
      .catch(() => setMeta(null));
  }, [overview?.tables_ready, loadCampaigns, loadTestRecipients]);

  useEffect(() => {
    if (selectedId) void loadDetail(selectedId);
    else setDetail(null);
  }, [selectedId, loadDetail]);

  const selectedStep: Step | null = useMemo(
    () => detail?.steps.find((step) => step.id === selectedStepId) ?? null,
    [detail, selectedStepId],
  );

  const tablesReady = Boolean(overview?.tables_ready);

  const openSeedPlan = async () => {
    try {
      setSeedPlan(await marketingApi.seedPlan());
      setConfirmSeed(true);
    } catch (error) {
      pushError(errorText(error));
    }
  };

  const runSeed = async () => {
    setSeedBusy(true);
    try {
      const result = await marketingApi.seed({ dry_run: false, include_sms_template: true });
      const created = Array.isArray(result.created) ? result.created.length : 0;
      const skipped = Array.isArray(result.skipped) ? result.skipped.length : 0;
      pushOk(
        `Seeded ${created} campaign${created === 1 ? "" : "s"} as drafts` +
          (skipped ? `; skipped ${skipped} that already existed.` : "."),
      );
      setConfirmSeed(false);
      await loadCampaigns();
    } catch (error) {
      pushError(errorText(error));
    } finally {
      setSeedBusy(false);
    }
  };

  const addStep = async () => {
    if (!detail) return;
    try {
      const channel = detail.campaign.channel === "sms" ? "sms" : "email";
      const { step } = await marketingApi.createStep(detail.campaign.id, {
        channel,
        ...(channel === "email" ? { subject: "New message" } : {}),
      });
      pushOk(`Added step ${step.step_index}.`);
      await loadDetail(detail.campaign.id);
      setSelectedStepId(step.id);
    } catch (error) {
      pushError(errorText(error));
    }
  };

  return (
    <main className={ADMIN_PAGE_MAIN_WIDE_CLASS}>
      <AdminPageHeader
        title="Campaigns"
        description="Automated campaigns, one-off broadcasts, SMS health, suppression and replies — all in one place."
      />

      <ErrorNote message={overviewError} />

      {overview && !tablesReady ? (
        <div className="mt-4">
          <WarnNote>
            The marketing tables are not deployed yet. Run{" "}
            <code className="rounded bg-surface-muted px-1.5 py-0.5 text-[11px]">
              apps/api/sql/{overview.migration_file}
            </code>{" "}
            in the Supabase SQL editor, then reload. Broadcast, SMS health and suppression all
            keep working in the meantime.
          </WarnNote>
        </div>
      ) : null}

      <nav className="mt-6 flex flex-wrap gap-1 border-b border-border-soft pb-2">
        {TABS.map(({ key, label, icon: Icon }) => (
          <button
            key={key}
            type="button"
            onClick={() => selectTab(key)}
            aria-current={tab === key ? "page" : undefined}
            className={`flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-semibold transition-colors ${
              tab === key
                ? "bg-primary-soft text-primary-soft-text"
                : "text-text-secondary hover:text-text-primary"
            }`}
          >
            <Icon size={14} aria-hidden />
            {label}
          </button>
        ))}
      </nav>

      <div className="mt-6">
        {tab === "overview" ? (
          <OverviewTab
            overview={overview}
            campaigns={campaigns}
            onSeed={() => void openSeedPlan()}
            onGoToCampaigns={() => selectTab("campaigns")}
            onRefresh={() => {
              void loadOverview();
              if (tablesReady) void loadCampaigns();
            }}
          />
        ) : null}

        {tab === "campaigns" ? (
          !tablesReady ? (
            <EmptyState
              title="Campaigns need the marketing tables"
              hint="Run the migration named in the banner above, then reload this page."
            />
          ) : (
            <div className="grid gap-5 xl:grid-cols-[330px_minmax(0,1fr)]">
              <CampaignList
                campaigns={campaigns}
                selectedId={selectedId}
                loading={campaignsLoading}
                onSelect={setSelectedId}
                onRefresh={() => void loadCampaigns()}
                onError={pushError}
                onNotice={pushOk}
              />

              <div className="min-w-0">
                {!detail ? (
                  <EmptyState
                    title={detailLoading ? "Loading campaign…" : "Pick a campaign"}
                    hint={
                      campaigns.length
                        ? undefined
                        : "Nothing here yet — seed the community campaigns from the Overview tab."
                    }
                  />
                ) : (
                  <>
                    <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
                      <div className="min-w-0">
                        <h2 className={cardTitleClass}>{detail.campaign.name}</h2>
                        <p className="mt-1 flex flex-wrap items-center gap-2 text-xs text-text-muted">
                          <StatusPill status={detail.campaign.status} />
                          <span>{detail.campaign.key}</span>
                          <span aria-hidden>·</span>
                          <span>{detail.steps.length} messages</span>
                          <span aria-hidden>·</span>
                          <span>{detail.enrollment_counts.active ?? 0} people active</span>
                        </p>
                      </div>
                      <div className="flex flex-wrap gap-1">
                        {CAMPAIGN_TABS.map(({ key, label, icon: Icon }) => (
                          <button
                            key={key}
                            type="button"
                            onClick={() => setCampaignTab(key)}
                            aria-current={campaignTab === key ? "page" : undefined}
                            className={`flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-semibold ${
                              campaignTab === key
                                ? "bg-primary-soft text-primary-soft-text"
                                : "text-text-secondary hover:text-text-primary"
                            }`}
                          >
                            <Icon size={14} aria-hidden />
                            {label}
                          </button>
                        ))}
                      </div>
                    </div>

                    {campaignTab === "steps" ? (
                      <div className="grid gap-4 lg:grid-cols-[230px_minmax(0,1fr)]">
                        <Card
                          title="Messages"
                          actions={
                            <button
                              type="button"
                              onClick={() => void addStep()}
                              className={ghostButtonClass}
                            >
                              + Add
                            </button>
                          }
                        >
                          <ol className="max-h-[70vh] space-y-1 overflow-y-auto">
                            {detail.steps.map((step) => (
                              <li key={step.id}>
                                <button
                                  type="button"
                                  onClick={() => setSelectedStepId(step.id)}
                                  className={`w-full rounded-lg px-2.5 py-2 text-left ${
                                    selectedStepId === step.id
                                      ? "bg-primary-soft text-primary-soft-text"
                                      : "text-text-secondary hover:bg-border-soft/40"
                                  }`}
                                >
                                  <span className="flex items-center justify-between gap-2">
                                    <span className="text-xs font-semibold">
                                      Day {step.step_index}
                                    </span>
                                    <StatusPill status={step.status} />
                                  </span>
                                  <span className="mt-0.5 block truncate text-[11px] text-text-muted">
                                    {step.channel === "sms"
                                      ? step.sms_body || "No text yet"
                                      : step.subject || "No subject yet"}
                                  </span>
                                </button>
                              </li>
                            ))}
                            {!detail.steps.length ? (
                              <li className="px-2 py-6 text-center text-xs text-text-muted">
                                No messages yet.
                              </li>
                            ) : null}
                          </ol>
                        </Card>

                        {selectedStep ? (
                          <StepEditor
                            key={selectedStep.id}
                            campaign={detail.campaign}
                            step={selectedStep}
                            mergeTags={meta?.merge_tags ?? []}
                            testRecipients={testRecipients}
                            onSaved={() => void loadDetail(detail.campaign.id)}
                            onDeleted={() => {
                              setSelectedStepId(null);
                              void loadDetail(detail.campaign.id);
                            }}
                            onError={pushError}
                            onNotice={pushOk}
                          />
                        ) : (
                          <EmptyState title="Pick a message to edit" />
                        )}
                      </div>
                    ) : null}

                    {campaignTab === "settings" ? (
                      <CampaignSettingsPanel
                        campaign={detail.campaign}
                        readiness={detail.readiness}
                        onSaved={() => void loadDetail(detail.campaign.id)}
                        onRefresh={() => {
                          void loadDetail(detail.campaign.id);
                          void loadCampaigns();
                        }}
                        onError={pushError}
                        onNotice={pushOk}
                      />
                    ) : null}

                    {campaignTab === "audience" ? (
                      <AudiencePanel
                        campaign={detail.campaign}
                        lists={detail.lists}
                        onRefresh={() => void loadDetail(detail.campaign.id)}
                        onError={pushError}
                        onNotice={pushOk}
                      />
                    ) : null}

                    {campaignTab === "analytics" ? (
                      <AnalyticsPanel campaign={detail.campaign} onError={pushError} />
                    ) : null}
                  </>
                )}
              </div>
            </div>
          )
        ) : null}

        {tab === "broadcast" ? <BroadcastPanel onError={pushError} onNotice={pushOk} /> : null}
        {tab === "inbox" ? <InboxPanel onError={pushError} onNotice={pushOk} /> : null}
        {tab === "suppression" ? (
          <SuppressionPanel onError={pushError} onNotice={pushOk} />
        ) : null}
        {tab === "sms" ? <SmsHealthPanel onError={pushError} onNotice={pushOk} /> : null}
        {tab === "pricing" ? <PricingPanel onError={pushError} onNotice={pushOk} /> : null}
        {tab === "settings" ? (
          overview ? (
            <EngineSettingsPanel
              overview={overview}
              onRefresh={() => void loadOverview()}
              onError={pushError}
              onNotice={pushOk}
            />
          ) : (
            <EmptyState title="Loading settings…" />
          )
        ) : null}
      </div>

      <ConfirmModal
        open={confirmSeed}
        title="Seed the community campaigns"
        confirmLabel="Create drafts"
        busy={seedBusy}
        onConfirm={() => void runSeed()}
        onCancel={() => setConfirmSeed(false)}
      >
        <p>
          Creates one 31-day nurture campaign per community (Jacob &amp; Nuno, Jesse, Gabe,
          Nirv) plus the SMS template, each with its own lead list.
        </p>
        <p className="font-medium text-text-primary">
          Everything is created as a draft. Nothing sends, and anything that already exists is
          skipped rather than overwritten.
        </p>
        {seedPlan ? <SeedPlanSummary plan={seedPlan} /> : null}
      </ConfirmModal>

      <ToastStack toasts={toasts} />
    </main>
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
              <StatusPill
                status={exists ? "skipped" : "draft"}
                label={exists ? "exists" : "will create"}
              />
            </span>
            {note ? <span className="mt-1 block text-[11px] text-amber-300">{note}</span> : null}
          </li>
        );
      })}
    </ul>
  );
}

function OverviewTab({
  overview,
  campaigns,
  onSeed,
  onGoToCampaigns,
  onRefresh,
}: {
  overview: Overview | null;
  campaigns: Campaign[];
  onSeed: () => void;
  onGoToCampaigns: () => void;
  onRefresh: () => void;
}) {
  if (!overview) return <EmptyState title="Loading…" />;

  const { caps, summary, channels, settings } = overview;
  const activeCount = campaigns.filter((campaign) => campaign.status === "active").length;

  return (
    <div className="space-y-5">
      {!settings.engine_enabled ? (
        <WarnNote>
          The marketing engine master switch is <strong>off</strong>. Campaigns can be edited and
          activated, but nothing actually sends until you turn it on under Settings. This is the
          emergency brake — leave it off until you have sent yourself a test.
        </WarnNote>
      ) : null}

      <Card
        title="Today"
        actions={
          <button type="button" onClick={onRefresh} className={ghostButtonClass}>
            Refresh
          </button>
        }
      >
        <div className="grid gap-3 sm:grid-cols-3 lg:grid-cols-6">
          <Metric label="Sends" value={summary?.today.sends ?? 0} />
          <Metric label="Email" value={summary?.today.email ?? 0} />
          <Metric label="SMS" value={summary?.today.sms ?? 0} />
          <Metric label="Segments" value={summary?.today.segments ?? 0} />
          <Metric label="Spend" value={formatUsd(summary?.today.cost_usd ?? 0)} />
          <Metric
            label="Failed"
            value={summary?.today.failed ?? 0}
            tone={(summary?.today.failed ?? 0) > 0 ? "bad" : "default"}
          />
        </div>
      </Card>

      <div className="grid gap-5 lg:grid-cols-2">
        <Card title="Daily carrier cap">
          <div className="grid gap-3 sm:grid-cols-2">
            <Metric
              label="SMS segments"
              value={caps.sms.cap ? `${caps.sms.used} / ${caps.sms.cap}` : String(caps.sms.used)}
              tone={caps.sms.exhausted ? "bad" : "default"}
              sub={caps.sms.cap ? `${caps.sms.remaining ?? 0} left today` : "No cap set"}
            />
            <Metric
              label="Emails"
              value={
                caps.email.cap ? `${caps.email.used} / ${caps.email.cap}` : String(caps.email.used)
              }
              sub={caps.email.cap ? `${caps.email.remaining ?? 0} left today` : "No cap set"}
            />
          </div>
          {!caps.sms.carrier_verified ? (
            <div className="mt-3">
              <InfoNote>
                Carrier verification is pending, so T-Mobile caps the brand at{" "}
                {caps.sms.cap ?? 2000} segments a day and silently drops anything past it. The
                engine stops at the cap rather than trusting the carrier to tell us.
              </InfoNote>
            </div>
          ) : null}
        </Card>

        <Card title="Channels">
          <div className="space-y-2">
            <HealthRow label="Email (Resend)" ok={channels.email.configured} />
            <HealthRow label="SMS (Telnyx)" ok={channels.sms.configured} />
            <HealthRow label="Marketing tables" ok={overview.tables_ready} />
            <HealthRow label="Engine enabled" ok={settings.engine_enabled} />
          </div>
          <p className="mt-3 text-[11px] text-text-muted">
            Live SMS is limited to {overview.allowed_prefixes.join(", ")} numbers.
          </p>
        </Card>
      </div>

      <Card
        title="Community campaigns"
        actions={
          <div className="flex flex-wrap gap-2">
            <button type="button" onClick={onSeed} className={ghostButtonClass}>
              Seed community campaigns
            </button>
            <button type="button" onClick={onGoToCampaigns} className={primaryButtonClass}>
              Open campaigns
            </button>
          </div>
        }
      >
        {campaigns.length ? (
          <>
            <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
              {campaigns.slice(0, 8).map((campaign) => (
                <button
                  key={campaign.id}
                  type="button"
                  onClick={onGoToCampaigns}
                  className="rounded-xl border border-border-soft px-3 py-2.5 text-left hover:border-border"
                >
                  <span className="flex items-center justify-between gap-2">
                    <span className="truncate text-sm font-medium text-text-primary">
                      {campaign.name}
                    </span>
                    <StatusPill status={campaign.status} />
                  </span>
                  <span className="mt-1 block text-[11px] text-text-muted">
                    {campaign.step_count ?? 0} messages ·{" "}
                    {campaign.enrollment_counts?.active ?? 0} active
                  </span>
                </button>
              ))}
            </div>
            {activeCount ? (
              <p className="mt-3 text-xs text-text-secondary">
                {activeCount} campaign{activeCount === 1 ? " is" : "s are"} active.
              </p>
            ) : null}
          </>
        ) : (
          <EmptyState
            title="No campaigns yet"
            hint="Seed the four community campaigns to get the 31-day sequences as editable drafts."
          />
        )}
      </Card>
    </div>
  );
}

function HealthRow({ label, ok }: { label: string; ok: boolean }) {
  return (
    <p className="flex items-center gap-2 text-sm text-text-secondary">
      <span
        aria-hidden
        className={`h-2 w-2 shrink-0 rounded-full ${ok ? "bg-emerald-400" : "bg-red-500"}`}
      />
      {label}
      <span className="ml-auto text-xs text-text-muted">{ok ? "Ready" : "Not set up"}</span>
    </p>
  );
}

export default function CampaignsPage() {
  // useSearchParams needs a Suspense boundary in the App Router.
  return (
    <Suspense fallback={<main className={ADMIN_PAGE_MAIN_WIDE_CLASS} />}>
      <CampaignsDashboard />
    </Suspense>
  );
}
