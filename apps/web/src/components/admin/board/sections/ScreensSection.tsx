"use client";

import { useMemo } from "react";

import {
  Badge,
  BoardSection,
  Callout,
  type Column,
  DataTable,
  fmtNum,
  fmtPct,
  Funnel,
  Kpi,
  RankedBars,
  SectionBody,
  SubHead,
  TileGrid,
  type Tone,
} from "@/components/admin/board/primitives";
import { useBoardSection } from "@/components/admin/board/useBoardSection";

/* ────────────────────────────── payload types ─────────────────────────── */

type SignalTier = "screen" | "shared" | "none";

interface ScreenInventoryRow {
  screen: string;
  area: string;
  tier: SignalTier;
  posthog_bucket: string | null;
  unique_viewers: number | null;
  total_views: number | null;
  views_per_viewer: number | null;
  exit_rate_pct: number | null;
  next_screen_most_common: string | null;
  next_screen_share_pct: number | null;
}

interface CoverageSummary {
  total_screens: number;
  screen_level_count: number;
  shared_bucket_count: number;
  not_instrumented_count: number;
  not_instrumented_screens: string[];
  not_instrumented_by_area: Array<{ label: string; value: number }>;
  coach_subfolder_note: string;
}

interface RankedRow {
  label: string;
  value: number;
  sub?: string;
}

interface PlatformSplitRow {
  screen: string;
  ios_views: number;
  android_views: number;
  other_views: number;
}

interface FunnelStep {
  label: string;
  value: number;
  note?: string;
}

interface ErrorTypeRow {
  error_type: string;
  count: number;
}

interface ErrorSurfaces {
  total_in_window: number;
  top_error_types: ErrorTypeRow[];
  note: string;
}

interface DbProxies {
  available: boolean;
  workout_proxy_rows: number;
  workout_proxy_users: number;
  saved_library_proxy_rows: number;
  saved_library_proxy_users: number;
  scheduled_calendar_proxy_rows: number;
  scheduled_calendar_proxy_users: number;
  community_post_proxy_rows: number;
  community_post_proxy_users: number;
  direct_message_proxy_rows: number;
  direct_message_proxy_users: number;
  referral_proxy_rows: number;
  referral_proxy_users: number;
  coaching_link_proxy_rows: number;
  coaching_link_proxy_users: number;
}

interface ScreensPayload {
  available: boolean;
  unavailable_reason?: string;
  posthog_available: boolean;
  posthog_missing_config: string[];
  posthog_error: string | null;
  days: number;
  generated_at: string;
  screen_inventory: ScreenInventoryRow[];
  coverage: CoverageSummary;
  tab_usage: RankedRow[];
  dead_ends: RankedRow[];
  platform_split: PlatformSplitRow[];
  funnels: {
    onboarding: FunnelStep[];
    workout: FunnelStep[];
    paywall: FunnelStep[];
    coaching: FunnelStep[];
  };
  error_surfaces: ErrorSurfaces;
  db_proxies: DbProxies;
}

/* ──────────────────────────────── helpers ─────────────────────────────── */

const TIER_LABEL: Record<SignalTier, string> = {
  screen: "Screen-level",
  shared: "Shared bucket",
  none: "Not instrumented",
};

const TIER_TONE: Record<SignalTier, Tone> = {
  screen: "good",
  shared: "warn",
  none: "bad",
};

interface ProxyRow {
  label: string;
  proxiesScreens: string;
  rows: number;
  users: number;
}

/* ──────────────────────────────── component ───────────────────────────── */

export function ScreensSection({ days }: { days: number }) {
  const { data, loading, error, reload } = useBoardSection<ScreensPayload>("screens", { days });

  const inventoryRows = data?.screen_inventory ?? [];

  const proxyRows: ProxyRow[] = useMemo(() => {
    const p = data?.db_proxies;
    if (!p) return [];
    return [
      {
        label: "Workout completed",
        proxiesScreens: "ActiveWorkout, WorkoutSummary, WorkoutCelebration",
        rows: p.workout_proxy_rows,
        users: p.workout_proxy_users,
      },
      {
        label: "Workout saved",
        proxiesScreens: "SavedLibraryScreen, SavedWorkoutsScreen",
        rows: p.saved_library_proxy_rows,
        users: p.saved_library_proxy_users,
      },
      {
        label: "Workout scheduled",
        proxiesScreens: "ScheduledCalendarScreen, ScheduledConfirmationScreen",
        rows: p.scheduled_calendar_proxy_rows,
        users: p.scheduled_calendar_proxy_users,
      },
      {
        label: "Community post authored",
        proxiesScreens: "CommunityScreen (feed tab)",
        rows: p.community_post_proxy_rows,
        users: p.community_post_proxy_users,
      },
      {
        label: "Direct message sent",
        proxiesScreens: "DM surface (nested in feed tab, no dedicated screen file)",
        rows: p.direct_message_proxy_rows,
        users: p.direct_message_proxy_users,
      },
      {
        label: "Referral sent",
        proxiesScreens: "ReferralScreen",
        rows: p.referral_proxy_rows,
        users: p.referral_proxy_users,
      },
      {
        label: "Coaching account linked",
        proxiesScreens: "CoachingCodeEntryScreen, CoachingIntroScreen",
        rows: p.coaching_link_proxy_rows,
        users: p.coaching_link_proxy_users,
      },
    ];
  }, [data?.db_proxies]);

  const screenColumns: Column<ScreenInventoryRow>[] = [
    {
      key: "screen",
      header: "Screen",
      render: (r) => (
        <div>
          <span className="font-medium text-text-primary">{r.screen}</span>
          {r.posthog_bucket ? (
            <span className="ml-2 text-xs text-text-muted">→ {r.posthog_bucket}</span>
          ) : null}
        </div>
      ),
      sortValue: (r) => r.screen,
    },
    {
      key: "area",
      header: "Area",
      render: (r) => <span className="text-text-secondary">{r.area}</span>,
      sortValue: (r) => r.area,
    },
    {
      key: "signal",
      header: "Signal",
      render: (r) => <Badge tone={TIER_TONE[r.tier]}>{TIER_LABEL[r.tier]}</Badge>,
      sortValue: (r) => r.tier,
    },
    {
      key: "viewers",
      header: "Unique viewers",
      align: "right",
      render: (r) => fmtNum(r.unique_viewers),
      sortValue: (r) => r.unique_viewers ?? -1,
    },
    {
      key: "views",
      header: "Total views",
      align: "right",
      render: (r) => fmtNum(r.total_views),
      sortValue: (r) => r.total_views ?? -1,
    },
    {
      key: "vpv",
      header: "Views / viewer",
      align: "right",
      render: (r) => fmtNum(r.views_per_viewer),
      sortValue: (r) => r.views_per_viewer ?? -1,
    },
    {
      key: "exit",
      header: "Exit rate",
      align: "right",
      render: (r) => fmtPct(r.exit_rate_pct),
      sortValue: (r) => r.exit_rate_pct ?? -1,
    },
    {
      key: "next",
      header: "Most common next screen",
      render: (r) =>
        r.next_screen_most_common ? (
          <span>
            {r.next_screen_most_common}
            {r.next_screen_share_pct !== null ? (
              <span className="ml-1 text-xs text-text-muted">({fmtPct(r.next_screen_share_pct)})</span>
            ) : null}
          </span>
        ) : (
          <span className="text-text-muted">—</span>
        ),
      sortValue: (r) => r.next_screen_share_pct ?? -1,
    },
  ];

  const platformColumns: Column<PlatformSplitRow>[] = [
    { key: "screen", header: "Screen bucket", render: (r) => r.screen, sortValue: (r) => r.screen },
    {
      key: "ios",
      header: "iOS",
      align: "right",
      render: (r) => fmtNum(r.ios_views),
      sortValue: (r) => r.ios_views,
    },
    {
      key: "android",
      header: "Android",
      align: "right",
      render: (r) => fmtNum(r.android_views),
      sortValue: (r) => r.android_views,
    },
    {
      key: "other",
      header: "Other",
      align: "right",
      render: (r) => fmtNum(r.other_views),
      sortValue: (r) => r.other_views,
    },
  ];

  const proxyColumns: Column<ProxyRow>[] = [
    {
      key: "label",
      header: "Proxy metric",
      render: (r) => (
        <div>
          <span className="font-medium text-text-primary">{r.label}</span>
          <Badge tone="neutral">Proxy</Badge>
        </div>
      ),
      sortValue: (r) => r.label,
    },
    {
      key: "screens",
      header: "Proxies for",
      render: (r) => <span className="text-xs text-text-muted">{r.proxiesScreens}</span>,
      sortValue: (r) => r.proxiesScreens,
    },
    { key: "rows", header: "Rows", align: "right", render: (r) => fmtNum(r.rows), sortValue: (r) => r.rows },
    { key: "users", header: "Distinct users", align: "right", render: (r) => fmtNum(r.users), sortValue: (r) => r.users },
  ];

  const errorColumns: Column<ErrorTypeRow>[] = [
    { key: "type", header: "Error type", render: (r) => r.error_type, sortValue: (r) => r.error_type },
    { key: "count", header: "Reports", align: "right", render: (r) => fmtNum(r.count), sortValue: (r) => r.count },
  ];

  return (
    <BoardSection
      id="board-screens"
      title="Screen by screen"
      description="Page-to-page usage across the whole mobile app: which screens PostHog actually reports events for, which ones it doesn't, and the DB-derived proxies that fill part of the gap."
    >
      <SectionBody loading={loading} error={error} available={data?.available !== false} onRetry={reload}>
        {!data?.posthog_available ? (
          <Callout tone="warn" title="PostHog is not fully configured — showing screen inventory + DB proxies only">
            <p>
              True per-screen view counts require PostHog. Set{" "}
              {(data?.posthog_missing_config ?? ["POSTHOG_PERSONAL_API_KEY", "POSTHOG_PROJECT_ID", "POSTHOG_API_HOST"]).map(
                (name, i) => (
                  <code key={name} className="mx-1 rounded bg-surface-muted px-1 py-0.5 text-xs">
                    {i > 0 ? ", " : ""}
                    {name}
                  </code>
                ),
              )}
              {data?.posthog_error ? <span> ({data.posthog_error})</span> : null} on the API to populate viewer/view
              counts, exit rates, and funnels below.
            </p>
          </Callout>
        ) : null}

        <TileGrid cols={4}>
          <Kpi
            label="Screens in inventory"
            value={fmtNum(data?.coverage.total_screens)}
            definition="Every top-level file in apps/mobile/src/screens/, hand-maintained in board_screens.py. Update it when screens are added or removed."
          />
          <Kpi
            label="Screen-level signal"
            value={fmtNum(data?.coverage.screen_level_count)}
            tone="good"
            definition="Screens with their own unambiguous PostHog $screen_name value — a number here describes exactly this screen."
          />
          <Kpi
            label="Shared-bucket signal"
            value={fmtNum(data?.coverage.shared_bucket_count)}
            tone="warn"
            definition="Screens that fire a real $screen event, but share the bucket with other screens (e.g. every pre-auth screen reports 'authentication'). The number is real; which specific screen it was is not distinguishable."
          />
          <Kpi
            label="Not instrumented"
            value={fmtNum(data?.coverage.not_instrumented_count)}
            tone="bad"
            higherIsBetter={false}
            definition="No condition in App.tsx's analyticsScreenName covers this screen — it silently inherits whatever bucket was already active, so it isn't just missing data, it's mislabeled data."
          />
        </TileGrid>

        <div>
          <SubHead
            title="Instrumentation coverage — the work list"
            hint="The single most actionable finding on this page"
          />
          <Callout tone="bad" title={`${data?.coverage.not_instrumented_count ?? 0} screens have zero dedicated tracking`}>
            <p>
              {(data?.coverage.not_instrumented_screens ?? []).join(", ") || "None — every screen maps to at least a shared bucket."}
            </p>
            <p className="mt-2 text-xs text-text-muted">{data?.coverage.coach_subfolder_note}</p>
          </Callout>
          <div className="mt-3">
            <RankedBars
              rows={data?.coverage.not_instrumented_by_area ?? []}
              tone="bad"
              emptyLabel="Every screen has at least shared-bucket coverage."
            />
          </div>
        </div>

        <div>
          <SubHead title="Screen inventory" hint={`Trailing ${data?.days ?? days} days`} />
          <DataTable
            columns={screenColumns}
            rows={inventoryRows}
            rowKey={(r) => r.screen}
            initialSort={{ key: "views", dir: "desc" }}
            maxRows={60}
            emptyLabel="No screen inventory available."
          />
          <p className="mt-2 text-xs text-text-muted">
            Median time on screen is not shown: posthog.screen() calls carry no duration property, and no dedicated
            screen-duration event exists in the mobile app today, so it cannot be computed from current instrumentation.
          </p>
        </div>

        <div>
          <SubHead title="Dead ends" hint="High traffic, high same-session exit rate" />
          <RankedBars
            rows={data?.dead_ends ?? []}
            tone="bad"
            valueFormat={(v) => fmtPct(v)}
            emptyLabel="No screen bucket has enough volume yet to flag a dead end."
          />
        </div>

        <div>
          <SubHead title="Key flow funnels" hint="Built only from buckets/proxies that actually exist — gaps are noted inline" />
          <div className="grid gap-6 lg:grid-cols-2">
            <div>
              <p className="mb-2 text-xs font-semibold uppercase tracking-wide text-text-muted">Onboarding</p>
              <Funnel steps={data?.funnels.onboarding ?? []} />
            </div>
            <div>
              <p className="mb-2 text-xs font-semibold uppercase tracking-wide text-text-muted">Workout</p>
              <Funnel steps={data?.funnels.workout ?? []} />
            </div>
            <div>
              <p className="mb-2 text-xs font-semibold uppercase tracking-wide text-text-muted">Paywall</p>
              <Funnel steps={data?.funnels.paywall ?? []} />
            </div>
            <div>
              <p className="mb-2 text-xs font-semibold uppercase tracking-wide text-text-muted">Coaching</p>
              <Funnel steps={data?.funnels.coaching ?? []} />
            </div>
          </div>
        </div>

        <div>
          <SubHead title="Tab usage" hint="Bottom nav (BottomNav.tsx)" />
          <RankedBars rows={data?.tab_usage ?? []} emptyLabel="No tab usage recorded in this window." />
        </div>

        {(data?.platform_split ?? []).length > 0 ? (
          <div>
            <SubHead title="Platform split" hint="Top screen buckets by views" />
            <DataTable
              columns={platformColumns}
              rows={data?.platform_split ?? []}
              rowKey={(r) => r.screen}
              initialSort={{ key: "ios", dir: "desc" }}
            />
          </div>
        ) : null}

        <div>
          <SubHead title="Rage / error surfaces" />
          <Callout tone="warn" title={`${fmtNum(data?.error_surfaces.total_in_window)} app_error_reports rows in this window`}>
            <p>{data?.error_surfaces.note}</p>
          </Callout>
          <div className="mt-3">
            <DataTable
              columns={errorColumns}
              rows={data?.error_surfaces.top_error_types ?? []}
              rowKey={(r) => r.error_type}
              initialSort={{ key: "count", dir: "desc" }}
              emptyLabel="No error reports in this window."
            />
          </div>
        </div>

        <div>
          <SubHead title="DB proxies" hint="Row-derived, never a substitute for a real screen view" />
          <DataTable
            columns={proxyColumns}
            rows={proxyRows}
            rowKey={(r) => r.label}
            initialSort={{ key: "rows", dir: "desc" }}
            emptyLabel="DB proxy metrics unavailable (migration 217 may not be applied yet)."
          />
        </div>
      </SectionBody>
    </BoardSection>
  );
}
