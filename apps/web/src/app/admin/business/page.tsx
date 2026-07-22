"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { Download, Search, X } from "lucide-react";
import { CREATOR_AVATAR_FALLBACK } from "@/components/admin/creatorAvatarFallback";
import {
  BusinessSectionNav,
  MetricGroup,
  MetricStat,
  OverviewPanel,
  pillClass,
  stageBadgeClass,
} from "@/components/admin/BusinessDashboard";
import { CompanyCostsSection } from "@/components/admin/CompanyCostsSection";
import { AdminPageHeader, ADMIN_PAGE_MAIN_WIDE_CLASS } from "@/components/admin/AdminPageHeader";
import { canLaunchSms, launchSmsHref } from "@/lib/coaching2on1Launch";

const API = "/api/admin/business";
const CONTACTED_LEADS_STORAGE_KEY = "fitfo-admin-business-leads-contacted";

interface BusinessTotals {
  gmv_cents: number;
  platform_fee_cents: number;
  net_cents: number;
  transactions: number;
  total_leads: number;
  open_leads: number;
  paid_leads: number;
  need_outreach: number;
  needs_help: number;
  card_down: number;
  in_conversation: number;
  collected_mrr_cents: number;
  pipeline_mrr_cents: number;
  projected_mrr_cents: number;
  collected_arr_cents: number;
  pipeline_arr_cents: number;
  projected_arr_cents: number;
  active_clients: number;
  creators: number;
}

interface BusinessCreatorMember {
  coach_id: string | null;
  name: string | null;
  handle: string | null;
  email: string | null;
  photo_url: string | null;
  active_clients: number;
  gross_cents: number;
  presale_leads: number;
}

interface BusinessCreator {
  id: string;
  kind: "solo" | "duo";
  name: string | null;
  handle: string | null;
  email: string | null;
  active: boolean;
  signups: number;
  paid: number;
  card_down: number;
  open: number;
  active_clients: number;
  gross_cents: number;
  transaction_count: number;
  collected_mrr_cents: number;
  pipeline_mrr_cents: number;
  members?: BusinessCreatorMember[];
}

interface BusinessTransaction {
  id: string;
  coach_id: string | null;
  coach_name: string;
  coach_handle: string | null;
  kind: string;
  gross_cents: number;
  platform_fee_cents: number;
  stripe_fee_cents: number | null;
  net_cents: number;
  refunded_cents: number;
  currency: string;
  status: string;
  buyer_email: string | null;
  stripe_checkout_session_id: string | null;
  stripe_payment_intent_id: string | null;
  stripe_subscription_id: string | null;
  stripe_invoice_id: string | null;
  paid_out_at: string | null;
  payout_reference: string | null;
  created_at: string;
}

interface BusinessLead {
  id: string;
  kind: "presale" | "2on1" | string;
  coach_id: string | null;
  coach_name: string | null;
  coach_handle: string | null;
  source: string | null;
  offer_label: string;
  name: string | null;
  phone: string | null;
  email: string | null;
  created_at: string | null;
  notified_at: string | null;
  card_saved_at: string | null;
  pipeline_status: string | null;
  texted_in_at: string | null;
  last_inbound_at: string | null;
  last_inbound_text: string | null;
  last_inbound_intent: string | null;
  launch_opened_at: string | null;
  launch_paid_at: string | null;
  community_access_code?: string | null;
  close_stage: string;
  is_paid: boolean;
  pipeline_mrr_cents: number;
  collected_mrr_cents: number;
}

interface FailedPayment {
  id: string;
  email: string;
  coach_id: string | null;
  coach_name: string | null;
  coach_handle: string | null;
  stripe_subscription_id: string | null;
  stripe_customer_id: string | null;
  current_period_end: string | null;
  failed_since: string | null;
  amount_label: string | null;
  invoice_url: string | null;
  source: "stripe" | "db";
}

interface FailedPaymentsResponse {
  failed_payments: FailedPayment[];
  count: number;
  source: "stripe" | "db";
  stripe_error: string | null;
}

const FAILED_PAYMENT_PREVIEW_TO = "arjunpkulkarni@gmail.com";

interface BusinessAppMetrics {
  weekly_active_users: number | null;
  prior_weekly_active_users: number | null;
  total_users: number | null;
  available: boolean;
  source?: string;
  version_adoption?: {
    available: boolean;
    days: number;
    total_active_users: number;
    newest_version: string | null;
    newest_version_users: number;
    newest_version_adoption: number | null;
  };
}

interface BusinessStripeMetrics {
  available: boolean;
  configured: boolean;
  mode: string | null;
  active_subscriptions: number | null;
  mrr_cents: number | null;
  arr_cents: number | null;
  gross_volume_7d_cents: number | null;
  net_volume_7d_cents: number | null;
  fees_7d_cents: number | null;
  new_customers_7d: number | null;
  next_payout_cents: number | null;
  balance_available_cents: number | null;
  balance_pending_cents: number | null;
  currency: string;
  source?: string | null;
  error?: string;
}

interface BusinessRevenueCatMetrics {
  available: boolean;
  configured: boolean;
  project_id?: string | null;
  dashboard_url?: string | null;
  active_subscriptions: number | null;
  active_trials: number | null;
  mrr_cents: number | null;
  arr_cents: number | null;
  revenue_7d_cents: number | null;
  currency: string;
  source?: string | null;
  error?: string;
}

interface BusinessOverview {
  lead_mrr_cents: number;
  app_metrics?: BusinessAppMetrics;
  stripe_metrics?: BusinessStripeMetrics;
  revenuecat_metrics?: BusinessRevenueCatMetrics;
  totals: BusinessTotals;
  creators: BusinessCreator[];
  transactions: BusinessTransaction[];
  leads: BusinessLead[];
}

const KIND_LABEL: Record<string, string> = {
  one_time: "One-time",
  subscription_initial: "Sub · first",
  subscription_renewal: "Sub · renewal",
};

const TEAM_AVATAR_BY_HANDLE: Record<string, string> = {
  jacob: "/assets/team/jacob1.jpeg",
  nuno: "/assets/team/nuno1.jpeg",
};

const JN_FALLBACK_MEMBERS: BusinessCreatorMember[] = [
  {
    coach_id: null,
    name: "Jacob",
    handle: "jacob",
    email: "jacob@fitfo.app",
    photo_url: null,
    active_clients: 0,
    gross_cents: 0,
    presale_leads: 0,
  },
  {
    coach_id: null,
    name: "Nuno",
    handle: "nuno",
    email: "nuno@fitfo.app",
    photo_url: null,
    active_clients: 0,
    gross_cents: 0,
    presale_leads: 0,
  },
];

const STAGE_META: Record<string, { label: string }> = {
  needs_help: { label: "Needs help" },
  new: { label: "New lead" },
  notified: { label: "Texted" },
  card_saved: { label: "Reserved" },
  texted_in: { label: "Texted in" },
  sent_link: { label: "Link sent" },
  ready: { label: "Ready" },
  clicked_app: { label: "Clicked app" },
  opened_launch: { label: "Opened launch" },
  redeemed: { label: "Redeemed" },
  paid: { label: "Paid" },
};

type StageFilter = "all" | "open" | "needs_help" | "new" | "paid" | "card_down";
type LeadKindFilter = "all" | "2on1";

function money(cents: number, currency = "USD"): string {
  return new Intl.NumberFormat("en-US", {
    style: "currency",
    currency: currency.toUpperCase(),
    minimumFractionDigits: 0,
    maximumFractionDigits: 2,
  }).format((cents || 0) / 100);
}

function metricOrDash(value: number | null | undefined): string {
  if (value == null) return "—";
  return String(value);
}

function stripeHint(metrics: BusinessStripeMetrics | undefined): string {
  if (!metrics?.configured) return "Set COACHING_STRIPE_SECRET_KEY on the API";
  if (!metrics.available) {
    return metrics.error ? `Stripe error · ${metrics.error}` : "Could not load Stripe";
  }
  const mode = metrics.mode ? `${metrics.mode} mode` : "Stripe";
  const source =
    metrics.source === "stripe_analytics"
      ? "Stripe analytics"
      : metrics.source === "subscription_fallback"
        ? "subscription fallback"
        : "Stripe API";
  return `${mode} · ${source}`;
}

function revenuecatHint(metrics: BusinessRevenueCatMetrics | undefined): string {
  if (!metrics?.available) {
    if (metrics?.configured && metrics.error) {
      return `RevenueCat error · ${metrics.error}`;
    }
    return "Webhook mirror empty — set REVENUECAT_V2_SECRET_API_KEY (V2, charts_metrics:overview:read) on the API";
  }
  if (metrics.source === "revenuecat_charts_v2") {
    return "RevenueCat Charts API · MRR = active subs × $6/mo";
  }
  if (metrics.source === "revenuecat_db_mirror") {
    return "Supabase webhook mirror · MRR = active subs × $6/mo";
  }
  return "RevenueCat";
}

function sumRecurringTotals(
  stripeMetrics: BusinessStripeMetrics | undefined,
  revenuecatMetrics: BusinessRevenueCatMetrics | undefined,
) {
  const stripeArr =
    stripeMetrics?.available && stripeMetrics.arr_cents != null ? stripeMetrics.arr_cents : null;
  const rcArr =
    revenuecatMetrics?.available && revenuecatMetrics.arr_cents != null
      ? revenuecatMetrics.arr_cents
      : null;
  const stripeMrr =
    stripeMetrics?.available && stripeMetrics.mrr_cents != null ? stripeMetrics.mrr_cents : null;
  const rcMrr =
    revenuecatMetrics?.available && revenuecatMetrics.mrr_cents != null
      ? revenuecatMetrics.mrr_cents
      : null;

  const arrParts: string[] = [];
  let totalArr = 0;
  if (stripeArr != null) {
    totalArr += stripeArr;
    arrParts.push(`Stripe ${money(stripeArr)}`);
  }
  if (rcArr != null) {
    totalArr += rcArr;
    arrParts.push(`RevenueCat ${money(rcArr)}`);
  }

  let totalMrr = 0;
  let mrrParts = 0;
  if (stripeMrr != null) {
    totalMrr += stripeMrr;
    mrrParts++;
  }
  if (rcMrr != null) {
    totalMrr += rcMrr;
    mrrParts++;
  }

  return {
    totalArrCents: arrParts.length > 0 ? totalArr : null,
    totalMrrCents: mrrParts > 0 ? totalMrr : null,
    breakdown: arrParts.join(" + "),
  };
}

function coachIdsForCreator(creator: BusinessCreator): string[] {
  if (creator.kind === "duo" && creator.members?.length) {
    return creator.members
      .map((m) => m.coach_id)
      .filter((id): id is string => Boolean(id));
  }
  return [creator.id];
}

function mrrPerMonth(cents: number): string {
  return `${Math.round((cents || 0) / 100)}/mo`;
}

function fmtDate(iso: string | null | undefined): string {
  if (!iso) return "-";
  const d = new Date(iso);
  if (!Number.isFinite(d.getTime())) return "-";
  return d.toLocaleString("en-US", {
    month: "short",
    day: "numeric",
    hour: "numeric",
    minute: "2-digit",
  });
}

function leadLabel(l: BusinessLead): string {
  return l.name?.trim() || l.phone?.trim() || "Unknown";
}

function leadLastActivity(lead: BusinessLead): string | null {
  return (
    lead.last_inbound_at ||
    lead.texted_in_at ||
    lead.launch_opened_at ||
    lead.notified_at
  );
}

function csvEscape(value: string | number | boolean | null | undefined): string {
  if (value == null) return "";
  const text = String(value);
  if (/[",\n\r]/.test(text)) {
    return `"${text.replace(/"/g, '""')}"`;
  }
  return text;
}

function fmtIsoCsv(iso: string | null | undefined): string {
  if (!iso) return "";
  const d = new Date(iso);
  if (!Number.isFinite(d.getTime())) return "";
  return d.toISOString();
}

function buildLeadsCsv(leads: BusinessLead[]): string {
  const headers = [
    "id",
    "name",
    "phone",
    "email",
    "kind",
    "offer",
    "coach",
    "coach_handle",
    "stage",
    "last_inbound_intent",
    "last_message",
    "signed_up_at",
    "last_activity_at",
    "is_paid",
    "pipeline_mrr_cents",
    "collected_mrr_cents",
    "source",
    "pipeline_status",
  ];
  const rows = leads.map((lead) => {
    const stage = STAGE_META[lead.close_stage]?.label ?? lead.close_stage;
    return [
      lead.id,
      lead.name,
      lead.phone,
      lead.email,
      lead.kind,
      lead.offer_label,
      lead.coach_name,
      lead.coach_handle,
      stage,
      lead.last_inbound_intent,
      lead.last_inbound_text,
      fmtIsoCsv(lead.created_at),
      fmtIsoCsv(leadLastActivity(lead)),
      lead.is_paid ? "yes" : "no",
      lead.pipeline_mrr_cents,
      lead.collected_mrr_cents,
      lead.source,
      lead.pipeline_status,
    ]
      .map(csvEscape)
      .join(",");
  });
  return `\uFEFF${[headers.join(","), ...rows].join("\n")}`;
}

function downloadLeadsCsv(leads: BusinessLead[], filterLabel: string): void {
  if (leads.length === 0 || typeof document === "undefined") return;
  const csv = buildLeadsCsv(leads);
  const blob = new Blob([csv], { type: "text/csv;charset=utf-8;" });
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement("a");
  const date = new Date().toISOString().slice(0, 10);
  anchor.href = url;
  anchor.download = `fitfo-leads-${filterLabel}-${date}.csv`;
  anchor.click();
  URL.revokeObjectURL(url);
}

function firstName(name: string | null | undefined): string {
  return (name || "").trim().split(/\s+/)[0] || "";
}

function leadStorageKey(lead: BusinessLead): string {
  return `${lead.kind}:${lead.id}`;
}

function loadContactedLeadKeys(): Set<string> {
  if (typeof window === "undefined") return new Set();
  try {
    const raw = window.localStorage.getItem(CONTACTED_LEADS_STORAGE_KEY);
    if (!raw) return new Set();
    const parsed = JSON.parse(raw) as unknown;
    return new Set(Array.isArray(parsed) ? parsed.filter((v) => typeof v === "string") : []);
  } catch {
    return new Set();
  }
}

function saveContactedLeadKeys(keys: Set<string>): void {
  if (typeof window === "undefined") return;
  window.localStorage.setItem(CONTACTED_LEADS_STORAGE_KEY, JSON.stringify([...keys]));
}

function businessLeadOutreachSmsMessage(name: string | null | undefined): string {
  const first = firstName(name) || "there";
  return (
    `yo ${first} its jacob. saw your interested in coaching, we have 80 guys already in going crazy, you wanna join?\n\n` +
    `me and nuno are running this together so that means two coaches who help with plans and stuff.\n\n` +
    `keeping the group pretty small fn so i can actually help out. if you've been looking for a solid routine and want to lock in and join the community let me know or just go to https://fitfo.app/coaching/jacob-and-nuno\n\n` +
    `just text back here or email me at jacob@fitfo.app for any questions. Let's get jacked.`
  );
}

async function copyToClipboard(text: string): Promise<boolean> {
  if (typeof navigator !== "undefined" && navigator.clipboard?.writeText) {
    try {
      await navigator.clipboard.writeText(text);
      return true;
    } catch {
      /* fall through */
    }
  }
  return false;
}

async function openLeadSms(
  event: React.MouseEvent<HTMLButtonElement>,
  lead: BusinessLead,
  onNotice: (message: string) => void,
  onError: (message: string) => void,
): Promise<void> {
  event.preventDefault();
  if (!canLaunchSms(lead.phone)) return;

  const body = businessLeadOutreachSmsMessage(lead.name);
  const href = launchSmsHref(lead.phone, lead.name, body);
  if (!href) {
    onError("No valid phone number");
    return;
  }

  const copied = await copyToClipboard(body);
  window.location.href = href;
  onNotice(
    copied
      ? "Outreach text copied. Paste into Messages if it didn't fill automatically."
      : "Messages opened. Paste the outreach text if needed.",
  );
}

export default function AdminBusinessPage() {
  const [data, setData] = useState<BusinessOverview | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [search, setSearch] = useState("");
  const [stageFilter, setStageFilter] = useState<StageFilter>("all");
  const [leadKindFilter, setLeadKindFilter] = useState<LeadKindFilter>("all");
  const [duoModal, setDuoModal] = useState<BusinessCreator | null>(null);
  const [creatorFilter, setCreatorFilter] = useState<string | null>(null);
  const [txnSearch, setTxnSearch] = useState("");
  const [textNotice, setTextNotice] = useState<string | null>(null);
  const [textError, setTextError] = useState<string | null>(null);
  const [contactedLeadKeys, setContactedLeadKeys] = useState<Set<string>>(() => new Set());

  useEffect(() => {
    setContactedLeadKeys(loadContactedLeadKeys());
  }, []);

  const toggleLeadContacted = useCallback((key: string) => {
    setContactedLeadKeys((current) => {
      const next = new Set(current);
      if (next.has(key)) {
        next.delete(key);
      } else {
        next.add(key);
      }
      saveContactedLeadKeys(next);
      return next;
    });
  }, []);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await fetch(API, { cache: "no-store" });
      if (!res.ok) {
        throw new Error(res.status === 401 ? "Admin login required." : `Failed (${res.status})`);
      }
      setData((await res.json()) as BusinessOverview);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to load");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const visibleLeads = useMemo(() => {
    if (!data) return [];
    const q = search.trim().toLowerCase();
    return data.leads.filter((l) => {
      if (leadKindFilter === "2on1" && l.kind !== "2on1") return false;
      if (stageFilter === "open" && l.is_paid) return false;
      if (stageFilter === "paid" && !l.is_paid) return false;
      if (stageFilter === "needs_help" && l.close_stage !== "needs_help") return false;
      if (stageFilter === "new" && l.close_stage !== "new") return false;
      if (stageFilter === "card_down" && (!l.card_saved_at || l.is_paid)) return false;
      if (!q) return true;
      const hay = [
        l.name,
        l.phone,
        l.email,
        l.coach_name,
        l.coach_handle,
        l.offer_label,
        l.last_inbound_text,
        l.last_inbound_intent,
        l.pipeline_status,
        l.close_stage,
      ]
        .filter(Boolean)
        .join(" ")
        .toLowerCase();
      return hay.includes(q);
    });
  }, [data, search, stageFilter, leadKindFilter]);

  const totals = data?.totals;
  const appMetrics = data?.app_metrics;
  const stripeMetrics = data?.stripe_metrics;
  const revenuecatMetrics = data?.revenuecat_metrics;

  const recurringTotals = useMemo(
    () => sumRecurringTotals(stripeMetrics, revenuecatMetrics),
    [stripeMetrics, revenuecatMetrics],
  );

  const wauSub = useMemo(() => {
    if (!appMetrics?.available) {
      return "Run sql/094 on Supabase if WAU is blank";
    }
    const total = appMetrics.total_users;
    const prior = appMetrics.prior_weekly_active_users;
    const wau = appMetrics.weekly_active_users ?? 0;
    const parts = [`${total?.toLocaleString() ?? "?"} total accounts`];
    if (prior != null) {
      const delta = wau - prior;
      if (delta !== 0) {
        parts.push(`${delta > 0 ? "+" : ""}${delta} vs prior week`);
      }
    }
    return parts.join(" · ");
  }, [appMetrics]);

  const visibleCreators = useMemo(() => {
    if (!data) return [];
    return data.creators.filter(
      (c) =>
        c.signups > 0 ||
        c.gross_cents > 0 ||
        c.active_clients > 0 ||
        (c.transaction_count ?? 0) > 0,
    );
  }, [data]);

  const filteredCreator = useMemo(
    () => visibleCreators.find((c) => c.id === creatorFilter) ?? null,
    [visibleCreators, creatorFilter],
  );

  const filteredCoachIds = useMemo(() => {
    if (!filteredCreator) return null;
    return new Set(coachIdsForCreator(filteredCreator));
  }, [filteredCreator]);

  const visibleTransactions = useMemo(() => {
    if (!data) return [];
    const q = txnSearch.trim().toLowerCase();
    return (data.transactions ?? []).filter((t) => {
      if (filteredCoachIds && !filteredCoachIds.has(String(t.coach_id || ""))) {
        return false;
      }
      if (!q) return true;
      const hay = [
        t.coach_name,
        t.coach_handle,
        t.buyer_email,
        t.kind,
        t.status,
        t.payout_reference,
      ]
        .filter(Boolean)
        .join(" ")
        .toLowerCase();
      return hay.includes(q);
    });
  }, [data, filteredCoachIds, txnSearch]);

  const filterByCreator = useCallback((creator: BusinessCreator) => {
    setCreatorFilter((prev) => (prev === creator.id ? null : creator.id));
    setTxnSearch("");
    document.getElementById("business-transactions")?.scrollIntoView({ behavior: "smooth" });
  }, []);

  const leadsExportLabel = useMemo(() => {
    const parts: string[] = [];
    if (leadKindFilter === "2on1") parts.push("2on1");
    if (stageFilter !== "all") parts.push(stageFilter);
    if (search.trim()) parts.push("search");
    return parts.length > 0 ? parts.join("-") : "all";
  }, [leadKindFilter, search, stageFilter]);

  const exportVisibleLeadsCsv = useCallback(() => {
    downloadLeadsCsv(visibleLeads, leadsExportLabel);
  }, [leadsExportLabel, visibleLeads]);

  const view2on1Leads = useCallback(() => {
    setLeadKindFilter("2on1");
    setStageFilter("all");
    setSearch("");
    setDuoModal(null);
    document.getElementById("business-leads")?.scrollIntoView({ behavior: "smooth" });
  }, []);

  return (
    <main className={ADMIN_PAGE_MAIN_WIDE_CLASS}>
      <AdminPageHeader
        title="Business"
        actions={
          <button
            type="button"
            onClick={() => void load()}
            disabled={loading}
            className="rounded-lg border border-border px-4 py-2 text-sm font-medium text-text-secondary hover:text-text-primary disabled:opacity-50"
          >
            {loading ? "Refreshing…" : "Refresh"}
          </button>
        }
      />

      {error ? (
        <div className="mt-6 rounded-lg border border-red-700/60 bg-red-950/40 p-4 text-sm text-red-300">
          {error}
        </div>
      ) : null}

      {textNotice ? (
        <div className="fixed bottom-5 right-5 z-50 max-w-sm rounded-lg border border-primary/30 bg-surface-raised px-4 py-3 text-sm font-medium text-text-primary shadow-2xl">
          {textNotice}
        </div>
      ) : null}

      {textError ? (
        <div className="fixed bottom-5 right-5 z-50 max-w-sm rounded-lg border border-red-700/60 bg-red-950/40 px-4 py-3 text-sm text-red-300 shadow-2xl">
          {textError}
        </div>
      ) : null}

      {totals ? (
        <>
          <section className="mt-6 grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
            <BusinessStatCard
              label="Total ARR"
              value={
                recurringTotals.totalArrCents != null
                  ? money(recurringTotals.totalArrCents)
                  : "—"
              }
              hint={
                recurringTotals.totalArrCents != null
                  ? [
                      recurringTotals.totalMrrCents != null
                        ? `${money(recurringTotals.totalMrrCents)} MRR`
                        : null,
                      recurringTotals.breakdown,
                    ]
                      .filter(Boolean)
                      .join(" · ")
                  : "Coaching (Stripe) + FitFo app (RevenueCat)"
              }
            />
          </section>

          <BusinessSectionNav />

          <OverviewPanel>
            <MetricGroup title="Stripe" hint={stripeHint(stripeMetrics)}>
              <MetricStat
                label="MRR"
                value={
                  stripeMetrics?.available && stripeMetrics.mrr_cents != null
                    ? money(stripeMetrics.mrr_cents)
                    : stripeMetrics?.configured
                      ? "—"
                      : "Off"
                }
                sub={
                  stripeMetrics?.available
                    ? `${metricOrDash(stripeMetrics.active_subscriptions)} active + past-due subs`
                    : undefined
                }
              />
              <MetricStat
                label="ARR"
                value={
                  stripeMetrics?.available && stripeMetrics.arr_cents != null
                    ? money(stripeMetrics.arr_cents)
                    : stripeMetrics?.configured
                      ? "—"
                      : "Off"
                }
                sub={
                  stripeMetrics?.available
                    ? stripeMetrics.source === "stripe_analytics"
                      ? "Stripe billing analytics"
                      : `${money(stripeMetrics.mrr_cents ?? 0)} MRR × 12`
                    : undefined
                }
              />
              <MetricStat
                label="Gross volume (7d)"
                value={
                  stripeMetrics?.available && stripeMetrics.gross_volume_7d_cents != null
                    ? money(stripeMetrics.gross_volume_7d_cents)
                    : "—"
                }
                sub={
                  stripeMetrics?.available && stripeMetrics.net_volume_7d_cents != null
                    ? `Net ${money(stripeMetrics.net_volume_7d_cents)}`
                    : undefined
                }
              />
              <MetricStat
                label="Available balance"
                value={
                  stripeMetrics?.available && stripeMetrics.balance_available_cents != null
                    ? money(stripeMetrics.balance_available_cents)
                    : "—"
                }
                sub={
                  stripeMetrics?.available && stripeMetrics.next_payout_cents != null
                    ? `${money(stripeMetrics.next_payout_cents)} next payout`
                    : undefined
                }
              />
              <MetricStat
                label="New customers (7d)"
                value={
                  stripeMetrics?.available && stripeMetrics.new_customers_7d != null
                    ? String(stripeMetrics.new_customers_7d)
                    : "—"
                }
                sub={
                  stripeMetrics?.available && stripeMetrics.balance_pending_cents != null
                    ? `${money(stripeMetrics.balance_pending_cents)} pending balance`
                    : undefined
                }
              />
              <MetricStat
                label="Coaching GMV (DB)"
                value={money(totals.gmv_cents)}
                sub={`${totals.transactions} txns · net ${money(totals.net_cents)}`}
              />
            </MetricGroup>

            <MetricGroup
              title="FitFo app (RevenueCat)"
              hint={revenuecatHint(revenuecatMetrics)}
            >
              <MetricStat
                label="MRR"
                value={
                  revenuecatMetrics?.available && revenuecatMetrics.mrr_cents != null
                    ? money(revenuecatMetrics.mrr_cents)
                    : "—"
                }
                sub={
                  revenuecatMetrics?.available && revenuecatMetrics.arr_cents != null
                    ? `${money(revenuecatMetrics.arr_cents)} ARR`
                    : undefined
                }
              />
              <MetricStat
                label="Active subscriptions"
                value={
                  revenuecatMetrics?.available && revenuecatMetrics.active_subscriptions != null
                    ? String(revenuecatMetrics.active_subscriptions)
                    : "—"
                }
                sub={
                  revenuecatMetrics?.available && revenuecatMetrics.active_trials != null
                    ? `${revenuecatMetrics.active_trials} active trials`
                    : undefined
                }
              />
              <MetricStat
                label="Proceeds (7d)"
                value={
                  revenuecatMetrics?.available && revenuecatMetrics.revenue_7d_cents != null
                    ? money(revenuecatMetrics.revenue_7d_cents)
                    : "—"
                }
                sub="App Store / Play proceeds"
              />
            </MetricGroup>

            <MetricGroup title="Pipeline" hint="Lead funnel · $100/mo per converted lead">
              <MetricStat
                label="Collected MRR"
                value={money(totals.collected_mrr_cents)}
                sub={`${totals.paid_leads} paid · ${money(totals.collected_arr_cents)} ARR`}
              />
              <MetricStat
                label="Pipeline MRR"
                value={money(totals.pipeline_mrr_cents)}
                sub={`${totals.open_leads} open leads`}
              />
              <MetricStat
                label="Need outreach"
                value={String(totals.need_outreach)}
                sub={`${totals.needs_help} need help · ${totals.in_conversation} in conversation`}
              />
              <MetricStat
                label="Reserved"
                value={String(totals.card_down)}
                sub="$1 / card on file · charged at launch"
              />
            </MetricGroup>

            <MetricGroup title="Product" hint="App database · last 7 days">
              <MetricStat
                label="Weekly active users"
                value={
                  appMetrics?.available && appMetrics.weekly_active_users != null
                    ? String(appMetrics.weekly_active_users)
                    : "—"
                }
                sub={wauSub}
              />
              <MetricStat
                label="Total users"
                value={
                  appMetrics?.total_users != null
                    ? appMetrics.total_users.toLocaleString()
                    : "—"
                }
                sub={`${totals.active_clients} active coaching clients`}
              />
              <MetricStat
                label="Newest app adoption"
                value={
                  appMetrics?.version_adoption?.available &&
                  appMetrics.version_adoption.newest_version_adoption != null
                    ? `${appMetrics.version_adoption.newest_version_adoption}%`
                    : "—"
                }
                sub={
                  appMetrics?.version_adoption?.newest_version
                    ? `${appMetrics.version_adoption.newest_version} · ${appMetrics.version_adoption.newest_version_users.toLocaleString()} / ${appMetrics.version_adoption.total_active_users.toLocaleString()} active (30d)`
                    : "Ship a build that sends X-App-Version"
                }
              />
              <MetricStat
                label="Projected ARR"
                value={money(totals.projected_arr_cents)}
                sub={`If all ${totals.total_leads} leads convert`}
              />
            </MetricGroup>
          </OverviewPanel>

          <section
            id="business-creators"
            className="scroll-mt-24 mt-10 overflow-hidden rounded-2xl border border-border bg-surface/40"
          >
            <div className="border-b border-border-soft px-5 py-4">
              <h2 className="text-base font-semibold text-text-primary">Creators</h2>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full min-w-[1100px] text-left text-sm">
                <thead>
                  <tr className="border-b border-border-soft text-[11px] font-semibold uppercase tracking-wide text-text-muted">
                    <th className="px-5 py-3">Creator</th>
                    <th className="px-5 py-3">Signups</th>
                    <th className="px-5 py-3">Paid</th>
                    <th className="px-5 py-3">Reserved</th>
                    <th className="px-5 py-3">Open</th>
                    <th className="px-5 py-3">Active clients</th>
                    <th className="px-5 py-3">GMV</th>
                    <th className="px-5 py-3">Txns</th>
                    <th className="px-5 py-3">Collected MRR</th>
                    <th className="px-5 py-3">Pipeline MRR</th>
                  </tr>
                </thead>
                <tbody>
                  {visibleCreators.length === 0 ? (
                    <tr>
                      <td colSpan={10} className="px-5 py-10 text-center text-text-muted">
                        No creator activity yet.
                      </td>
                    </tr>
                  ) : (
                    visibleCreators.map((c) => (
                      <tr key={c.id} className="border-b border-border-soft/60 last:border-0">
                        <td className="px-5 py-3">
                          {c.kind === "duo" ? (
                            <button
                              type="button"
                              onClick={() => setDuoModal(c)}
                              className="group text-left"
                            >
                              <span className="font-medium text-primary group-hover:underline">
                                {c.name}
                              </span>
                              <span className="mt-0.5 block text-xs text-text-muted">
                                2:1 launch · click for Jacob & Nuno
                              </span>
                            </button>
                          ) : (
                            <>
                              <Link
                                href={`/admin/coaching/${c.id}`}
                                className="font-medium text-primary hover:underline"
                              >
                                {c.name || c.handle || "Coach"}
                              </Link>
                              {c.handle ? (
                                <span className="mt-0.5 block text-xs text-text-muted">
                                  @{c.handle.replace(/^@/, "")}
                                </span>
                              ) : null}
                            </>
                          )}
                        </td>
                        <td className="px-5 py-3">{c.signups}</td>
                        <td className="px-5 py-3">{c.paid}</td>
                        <td className="px-5 py-3">{c.card_down}</td>
                        <td className="px-5 py-3">{c.open}</td>
                        <td className="px-5 py-3">{c.active_clients}</td>
                        <td className="px-5 py-3">{money(c.gross_cents)}</td>
                        <td className="px-5 py-3">
                          {c.transaction_count > 0 ? (
                            <button
                              type="button"
                              onClick={() => filterByCreator(c)}
                              className={`font-semibold hover:underline ${
                                creatorFilter === c.id ? "text-text-primary" : "text-text-secondary"
                              }`}
                            >
                              {c.transaction_count}
                            </button>
                          ) : (
                            <span className="text-text-muted">0</span>
                          )}
                        </td>
                        <td className="px-5 py-3">{money(c.collected_mrr_cents)}</td>
                        <td className="px-5 py-3">{money(c.pipeline_mrr_cents)}</td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          </section>

          {duoModal ? (
            <DuoCreatorModal
              creator={duoModal}
              onClose={() => setDuoModal(null)}
              onViewTransactions={() => {
                filterByCreator(duoModal);
                setDuoModal(null);
              }}
              onViewLeads={view2on1Leads}
            />
          ) : null}

          <section
            id="business-transactions"
            className="scroll-mt-24 mt-10 overflow-hidden rounded-2xl border border-border bg-surface/40"
          >
            <div className="flex flex-col gap-4 border-b border-border-soft px-5 py-4 lg:flex-row lg:items-center lg:justify-between">
              <div>
                <h2 className="text-base font-semibold text-text-primary">Transactions</h2>
                <p className="mt-0.5 text-xs text-text-muted">
                  {visibleTransactions.length} shown
                  {filteredCreator ? ` · ${filteredCreator.name}` : " · every coaching payment"}
                </p>
              </div>
              <div className="flex flex-col gap-3 sm:flex-row sm:items-center">
                <div className="flex flex-wrap gap-2">
                  <button
                    type="button"
                    onClick={() => setCreatorFilter(null)}
                    className={`rounded-full border px-3 py-1 text-xs font-medium transition ${pillClass(!creatorFilter)}`}
                  >
                    All creators
                  </button>
                  {visibleCreators
                    .filter((c) => c.transaction_count > 0)
                    .map((c) => (
                      <button
                        key={c.id}
                        type="button"
                        onClick={() => filterByCreator(c)}
                        className={`rounded-full border px-3 py-1 text-xs font-medium transition ${pillClass(creatorFilter === c.id)}`}
                      >
                        {c.name || c.handle} ({c.transaction_count})
                      </button>
                    ))}
                </div>
                <div className="flex items-center gap-2 rounded-xl border border-border-soft bg-surface-muted px-3 py-2 sm:w-72">
                  <Search size={15} className="shrink-0 text-text-muted" />
                  <input
                    value={txnSearch}
                    onChange={(e) => setTxnSearch(e.target.value)}
                    placeholder="Search buyer or creator…"
                    className="w-full bg-transparent text-sm outline-none placeholder:text-text-muted"
                  />
                </div>
              </div>
            </div>

            <div className="overflow-x-auto">
              <table className="w-full min-w-[900px] text-left text-sm">
                <thead>
                  <tr className="border-b border-border-soft text-[11px] font-semibold uppercase tracking-wide text-text-muted">
                    <th className="px-5 py-3">Date</th>
                    <th className="px-5 py-3">Creator</th>
                    <th className="px-5 py-3">Buyer</th>
                    <th className="px-5 py-3">Type</th>
                    <th className="px-5 py-3 text-right">Gross</th>
                    <th className="px-5 py-3 text-right">Platform</th>
                    <th className="px-5 py-3 text-right">Coach net</th>
                    <th className="px-5 py-3">Payout</th>
                  </tr>
                </thead>
                <tbody>
                  {visibleTransactions.length === 0 ? (
                    <tr>
                      <td colSpan={8} className="px-5 py-12 text-center text-text-muted">
                        No transactions match.
                      </td>
                    </tr>
                  ) : (
                    visibleTransactions.map((t) => (
                        <tr key={t.id} className="border-b border-border-soft/60 last:border-0">
                          <td className="px-5 py-3 text-xs text-text-secondary">{fmtDate(t.created_at)}</td>
                          <td className="px-5 py-3">
                            {t.coach_id ? (
                              <Link
                                href={`/admin/coaching/${t.coach_id}`}
                                className="font-medium text-primary hover:underline"
                              >
                                {t.coach_name}
                              </Link>
                            ) : (
                              t.coach_name
                            )}
                            {t.coach_handle ? (
                              <span className="mt-0.5 block text-[10px] text-text-muted">
                                @{t.coach_handle.replace(/^@/, "")}
                              </span>
                            ) : null}
                          </td>
                          <td className="px-5 py-3 text-xs text-text-secondary">
                            {t.buyer_email || "-"}
                          </td>
                          <td className="px-5 py-3 text-xs text-text-muted">
                            {KIND_LABEL[t.kind] ?? t.kind}
                          </td>
                          <td className="px-5 py-3 text-right text-text-primary">
                            {money(t.gross_cents, t.currency)}
                            {t.refunded_cents > 0 ? (
                              <span className="block text-[10px] text-red-400">
                                -{money(t.refunded_cents, t.currency)} refunded
                              </span>
                            ) : null}
                          </td>
                          <td className="px-5 py-3 text-right text-text-muted">
                            -{money(t.platform_fee_cents, t.currency)}
                          </td>
                          <td className="px-5 py-3 text-right font-medium text-text-primary">
                            {money(t.net_cents, t.currency)}
                          </td>
                          <td className="px-5 py-3 text-xs">
                            {t.paid_out_at ? (
                              <span className="text-text-muted" title={t.payout_reference || undefined}>
                                Paid out
                              </span>
                            ) : t.status === "paid" ? (
                              <span className="text-text-muted">Owed</span>
                            ) : (
                              <span className="text-text-muted">{t.status}</span>
                            )}
                          </td>
                        </tr>
                      ))
                  )}
                </tbody>
              </table>
            </div>
          </section>
        </>
      ) : null}

      <FailedPaymentsSection
        onNotice={(message) => {
          setTextError(null);
          setTextNotice(message);
          window.setTimeout(() => setTextNotice(null), 6000);
        }}
        onError={(message) => {
          setTextNotice(null);
          setTextError(message);
          window.setTimeout(() => setTextError(null), 6000);
        }}
      />

      <section
        id="business-leads"
        className="scroll-mt-24 mt-10 overflow-hidden rounded-2xl border border-border bg-surface/40"
      >
        <div className="flex flex-col gap-4 border-b border-border-soft px-5 py-4 lg:flex-row lg:items-center lg:justify-between">
          <div>
            <h2 className="text-base font-semibold text-text-primary">Leads</h2>
            <p className="mt-0.5 text-xs text-text-muted">
              {visibleLeads.length} shown · sorted by urgency (needs help & new first)
              {leadKindFilter === "2on1" ? " · Jacob & Nuno 2:1 only" : ""}
            </p>
          </div>
          <div className="flex flex-col gap-3 sm:flex-row sm:items-center">
            <div className="flex flex-wrap gap-2">
              {leadKindFilter === "2on1" ? (
                <button
                  type="button"
                  onClick={() => setLeadKindFilter("all")}
                  className="rounded-full border px-3 py-1 text-xs font-medium transition border-border bg-surface-raised text-text-primary"
                >
                  2:1 only ×
                </button>
              ) : null}
              {(
                [
                  ["open", "Open"],
                  ["card_down", "Reserved"],
                  ["needs_help", "Needs help"],
                  ["new", "New"],
                  ["paid", "Paid"],
                  ["all", "All"],
                ] as const
              ).map(([id, label]) => (
                <button
                  key={id}
                  type="button"
                  onClick={() => setStageFilter(id)}
                  className={`rounded-full border px-3 py-1 text-xs font-medium transition ${pillClass(stageFilter === id)}`}
                >
                  {label}
                </button>
              ))}
            </div>
            <div className="flex items-center gap-2 rounded-xl border border-border-soft bg-surface-muted px-3 py-2 sm:w-72">
              <Search size={15} className="shrink-0 text-text-muted" />
              <input
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Search leads…"
                className="w-full bg-transparent text-sm outline-none placeholder:text-text-muted"
              />
            </div>
            <button
              type="button"
              disabled={visibleLeads.length === 0}
              onClick={exportVisibleLeadsCsv}
              className="inline-flex items-center justify-center gap-2 rounded-xl border border-border-soft bg-surface-muted px-3 py-2 text-xs font-medium text-text-secondary transition hover:border-border hover:text-text-primary disabled:cursor-not-allowed disabled:opacity-50"
              title={
                visibleLeads.length === 0
                  ? "No leads to export"
                  : `Export ${visibleLeads.length} lead${visibleLeads.length === 1 ? "" : "s"} as CSV`
              }
            >
              <Download size={14} />
              Export CSV
            </button>
          </div>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full min-w-[1200px] text-left text-sm">
            <thead>
              <tr className="border-b border-border-soft text-[11px] font-semibold uppercase tracking-wide text-text-muted">
                <th className="w-12 px-3 py-3 text-center" title="Mark when you've emailed or texted">
                  ✓
                </th>
                <th className="px-5 py-3">Lead</th>
                <th className="px-5 py-3">Offer / creator</th>
                <th className="px-5 py-3">Stage</th>
                <th className="px-5 py-3">Last message</th>
                <th className="px-5 py-3">Signed up</th>
                <th className="px-5 py-3">Last activity</th>
                <th className="px-5 py-3">Value</th>
                <th className="px-5 py-3 text-right">Contact</th>
              </tr>
            </thead>
            <tbody>
              {loading && !data ? (
                <tr>
                  <td colSpan={9} className="px-5 py-12 text-center text-text-muted">
                    Loading…
                  </td>
                </tr>
              ) : visibleLeads.length === 0 ? (
                <tr>
                  <td colSpan={9} className="px-5 py-12 text-center text-text-muted">
                    No leads match.
                  </td>
                </tr>
              ) : (
                visibleLeads.map((lead) => {
                  const stage = STAGE_META[lead.close_stage] ?? {
                    label: lead.close_stage,
                  };
                  const lastActivity = leadLastActivity(lead);
                  const storageKey = leadStorageKey(lead);
                  const contacted = contactedLeadKeys.has(storageKey);

                  return (
                    <tr
                      key={`${lead.kind}-${lead.id}`}
                      className={`border-b border-border-soft/60 last:border-0 ${contacted ? "opacity-60" : ""}`}
                    >
                      <td className="px-3 py-3 text-center">
                        <input
                          aria-label={`Mark ${leadLabel(lead)} as contacted`}
                          checked={contacted}
                          className="h-4 w-4 cursor-pointer accent-[#ff6f22]"
                          onChange={() => toggleLeadContacted(storageKey)}
                          type="checkbox"
                        />
                      </td>
                      <td className="px-5 py-3">
                        <p className="font-medium text-text-primary">{leadLabel(lead)}</p>
                        {lead.phone ? (
                          <p className="text-xs text-text-muted">{lead.phone}</p>
                        ) : null}
                        {lead.email ? (
                          <p className="text-xs text-text-muted">{lead.email}</p>
                        ) : null}
                      </td>
                      <td className="px-5 py-3">
                        <p className="text-text-primary">{lead.offer_label}</p>
                        {lead.coach_name ? (
                          <p className="text-xs text-text-muted">{lead.coach_name}</p>
                        ) : null}
                        <p className="text-[10px] uppercase tracking-wide text-text-muted">{lead.kind}</p>
                      </td>
                      <td className="px-5 py-3">
                        <span className={stageBadgeClass()}>{stage.label}</span>
                        {lead.last_inbound_intent ? (
                          <p className="mt-1 text-[10px] text-text-muted">{lead.last_inbound_intent}</p>
                        ) : null}
                      </td>
                      <td className="max-w-[220px] px-5 py-3">
                        <p className="line-clamp-2 text-xs text-text-secondary">
                          {lead.last_inbound_text?.trim() || "-"}
                        </p>
                      </td>
                      <td className="px-5 py-3 text-xs text-text-secondary">{fmtDate(lead.created_at)}</td>
                      <td className="px-5 py-3 text-xs text-text-secondary">{fmtDate(lastActivity)}</td>
                      <td className="px-5 py-3 text-xs">
                        {lead.is_paid ? (
                          <span className="font-medium text-text-primary">
                            {mrrPerMonth(lead.collected_mrr_cents)}
                          </span>
                        ) : (
                          <span className="text-text-secondary">{mrrPerMonth(lead.pipeline_mrr_cents)}</span>
                        )}
                      </td>
                      <td className="px-5 py-3 text-right">
                        {canLaunchSms(lead.phone) ? (
                          <button
                            type="button"
                            onClick={(event) => {
                              void openLeadSms(
                                event,
                                lead,
                                (message) => {
                                  setTextError(null);
                                  setTextNotice(message);
                                  window.setTimeout(() => setTextNotice(null), 5000);
                                },
                                (message) => {
                                  setTextNotice(null);
                                  setTextError(message);
                                  window.setTimeout(() => setTextError(null), 6000);
                                },
                              );
                            }}
                            className="inline-flex rounded-md border border-border-soft px-3 py-1 text-xs font-medium text-text-secondary hover:border-border hover:text-text-primary"
                            title="Open Messages with Jacob's coaching outreach text"
                          >
                            Text
                          </button>
                        ) : (
                          <span className="text-xs text-text-muted">No phone</span>
                        )}
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
      </section>

      <CompanyCostsSection />
    </main>
  );
}

function FailedPaymentsSection({
  onNotice,
  onError,
}: {
  onNotice: (message: string) => void;
  onError: (message: string) => void;
}) {
  const [rows, setRows] = useState<FailedPayment[]>([]);
  const [source, setSource] = useState<"stripe" | "db" | null>(null);
  const [stripeError, setStripeError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [sending, setSending] = useState(false);
  const [previewing, setPreviewing] = useState(false);
  const [creatingAccounts, setCreatingAccounts] = useState(false);
  const [showLegacyActions, setShowLegacyActions] = useState(false);

  const fetchRows = useCallback(async () => {
    try {
      const res = await fetch("/api/admin/business/failed-payments", { cache: "no-store" });
      if (!res.ok) {
        throw new Error(res.status === 401 ? "Admin login required." : `Failed (${res.status})`);
      }
      const json = (await res.json()) as FailedPaymentsResponse;
      setRows(json.failed_payments ?? []);
      setSource(json.source ?? null);
      setStripeError(json.stripe_error ?? null);
      setError(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to load failed payments");
    } finally {
      setLoading(false);
    }
  }, []);

  const load = useCallback(() => {
    setLoading(true);
    setError(null);
    void fetchRows();
  }, [fetchRows]);

  useEffect(() => {
    void fetchRows();
  }, [fetchRows]);

  const sendBlast = useCallback(async () => {
    if (rows.length === 0 || sending) return;
    const confirmed = window.confirm(
      `Send the LEGACY payment-failed email to all ${rows.length} ${
        rows.length === 1 ? "person" : "people"
      }?\n\n` +
        "This is NOT the account-ready email. It does not include an access code or app setup steps — " +
        "only a Stripe pay link and a message that access is paused.\n\n" +
        "For failed-payment recovery, use Preview send / Create accounts instead.",
    );
    if (!confirmed) return;

    setSending(true);
    try {
      const res = await fetch("/api/admin/business/failed-payments/email-blast", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ dry_run: false }),
      });
      const json = (await res.json().catch(() => null)) as
        | { candidates?: number; queued?: boolean; detail?: string }
        | null;
      if (!res.ok) {
        throw new Error(json?.detail || `Failed (${res.status})`);
      }
      onNotice(
        `Legacy dunning emails queued for ${json?.candidates ?? rows.length} ${
          (json?.candidates ?? rows.length) === 1 ? "recipient" : "recipients"
        } — sending in the background.`,
      );
    } catch (err) {
      onError(err instanceof Error ? err.message : "Email blast failed");
    } finally {
      setSending(false);
    }
  }, [rows.length, sending, onNotice, onError]);

  const previewAccountBlast = useCallback(async () => {
    if (rows.length === 0 || previewing) return;
    const confirmed = window.confirm(
      `Send preview emails for all ${rows.length} ${
        rows.length === 1 ? "person" : "people"
      } to ${FAILED_PAYMENT_PREVIEW_TO}?\n\n` +
        "Each message shows the access code + pay link that person would get. No accounts are created.",
    );
    if (!confirmed) return;

    setPreviewing(true);
    try {
      const res = await fetch("/api/admin/business/failed-payments/account-blast/preview", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ to: FAILED_PAYMENT_PREVIEW_TO }),
      });
      const json = (await res.json().catch(() => null)) as
        | { candidates?: number; sent?: number; failed?: number; preview_to?: string; detail?: string }
        | null;
      if (!res.ok) {
        throw new Error(json?.detail || `Failed (${res.status})`);
      }
      onNotice(
        `Preview send: ${json?.sent ?? 0} of ${json?.candidates ?? rows.length} emails sent to ${
          json?.preview_to ?? FAILED_PAYMENT_PREVIEW_TO
        }.`,
      );
    } catch (err) {
      onError(err instanceof Error ? err.message : "Preview send failed");
    } finally {
      setPreviewing(false);
    }
  }, [rows.length, previewing, onNotice, onError]);

  const createAccounts = useCallback(async () => {
    if (rows.length === 0 || creatingAccounts) return;
    const confirmed = window.confirm(
      `Create accounts and send access codes for all ${rows.length} ${
        rows.length === 1 ? "person" : "people"
      }?\n\n` +
        "Each person gets their access code, app sign-in steps, and a Stripe link to pay their open invoice. " +
        "When they pay, they drop off this list automatically.",
    );
    if (!confirmed) return;

    setCreatingAccounts(true);
    try {
      const res = await fetch("/api/admin/business/failed-payments/account-blast", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({}),
      });
      const json = (await res.json().catch(() => null)) as
        | { candidates?: number; queued?: boolean; detail?: string }
        | null;
      if (!res.ok) {
        throw new Error(json?.detail || `Failed (${res.status})`);
      }
      onNotice(
        `Account creation queued for ${json?.candidates ?? rows.length} ${
          (json?.candidates ?? rows.length) === 1 ? "person" : "people"
        } — provisioning and emails run in the background.`,
      );
    } catch (err) {
      onError(err instanceof Error ? err.message : "Account creation failed");
    } finally {
      setCreatingAccounts(false);
    }
  }, [rows.length, creatingAccounts, onNotice, onError]);

  return (
    <section
      id="business-failed-payments"
      className="scroll-mt-24 mt-10 overflow-hidden rounded-2xl border border-border bg-surface/40"
    >
      <div className="flex flex-col gap-4 border-b border-border-soft px-5 py-4 lg:flex-row lg:items-center lg:justify-between">
        <div>
          <h2 className="text-base font-semibold text-text-primary">Failed payments</h2>
          <p className="mt-0.5 text-xs text-text-muted">
            {loading ? "Loading…" : `${rows.length} past-due ${rows.length === 1 ? "subscription" : "subscriptions"}`}
            {source === "stripe"
              ? " · live from Stripe (past-due & unpaid subs)"
              : source === "db"
                ? " · webhook mirror (Stripe unreachable)"
                : ""}
          </p>
          {stripeError ? (
            <p className="mt-0.5 text-xs text-amber-300/80">Stripe: {stripeError}</p>
          ) : null}
          <p className="mt-0.5 text-xs text-text-muted">
            Use Preview send, then Create accounts. Each person gets their access code, app steps, and pay link.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={load}
            disabled={loading}
            className="rounded-lg border border-border px-3 py-2 text-xs font-medium text-text-secondary hover:text-text-primary disabled:opacity-50"
          >
            Refresh
          </button>
          <button
            type="button"
            onClick={() => void previewAccountBlast()}
            disabled={loading || previewing || creatingAccounts || sending || rows.length === 0}
            className="rounded-lg border border-amber-500/30 bg-amber-500/10 px-3 py-2 text-xs font-semibold text-amber-200 hover:bg-amber-500/20 disabled:cursor-not-allowed disabled:opacity-50"
            title={`Sends one preview email per person to ${FAILED_PAYMENT_PREVIEW_TO}`}
          >
            {previewing ? "Sending preview…" : `Preview send (${rows.length || 0})`}
          </button>
          <button
            type="button"
            onClick={() => void createAccounts()}
            disabled={loading || creatingAccounts || previewing || sending || rows.length === 0}
            className="rounded-lg border border-emerald-500/30 bg-emerald-500/10 px-4 py-2 text-xs font-semibold text-emerald-300 hover:bg-emerald-500/20 disabled:cursor-not-allowed disabled:opacity-50"
          >
            {creatingAccounts
              ? "Queueing…"
              : `Create accounts${rows.length > 0 ? ` (${rows.length})` : ""}`}
          </button>
          <button
            type="button"
            onClick={() => setShowLegacyActions((open) => !open)}
            disabled={loading || rows.length === 0}
            className="rounded-lg border border-border px-3 py-2 text-xs font-medium text-text-muted hover:text-text-secondary disabled:cursor-not-allowed disabled:opacity-50"
            aria-expanded={showLegacyActions}
          >
            {showLegacyActions ? "Hide legacy" : "More…"}
          </button>
          {showLegacyActions ? (
            <button
              type="button"
              onClick={() => void sendBlast()}
              disabled={loading || sending || previewing || creatingAccounts || rows.length === 0}
              className="rounded-lg border border-red-500/20 bg-red-500/5 px-4 py-2 text-xs font-semibold text-red-300/90 hover:bg-red-500/10 disabled:cursor-not-allowed disabled:opacity-50"
              title="Legacy dunning only — no access code. Use Create accounts for recovery."
            >
              {sending
                ? "Queueing…"
                : `Legacy dunning only (${rows.length || 0})`}
            </button>
          ) : null}
        </div>
      </div>

      {error ? (
        <div className="px-5 py-4 text-sm text-red-300">{error}</div>
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full min-w-[820px] text-left text-sm">
            <thead>
              <tr className="border-b border-border-soft text-[11px] font-semibold uppercase tracking-wide text-text-muted">
                <th className="px-5 py-3">Email</th>
                <th className="px-5 py-3">Coach</th>
                <th className="px-5 py-3 text-right">Amount due</th>
                <th className="px-5 py-3">Failed since</th>
                <th className="px-5 py-3">Period ended</th>
                <th className="px-5 py-3">Stripe</th>
              </tr>
            </thead>
            <tbody>
              {loading ? (
                <tr>
                  <td colSpan={6} className="px-5 py-10 text-center text-text-muted">
                    Loading…
                  </td>
                </tr>
              ) : rows.length === 0 ? (
                <tr>
                  <td colSpan={6} className="px-5 py-10 text-center text-text-muted">
                    No failed payments — every subscription is current.
                  </td>
                </tr>
              ) : (
                rows.map((row) => (
                  <tr key={row.id} className="border-b border-border-soft/60 last:border-0">
                    <td className="px-5 py-3 font-medium text-text-primary">{row.email}</td>
                    <td className="px-5 py-3">
                      {row.coach_id ? (
                        <Link
                          href={`/admin/coaching/${row.coach_id}`}
                          className="text-primary hover:underline"
                        >
                          {row.coach_name || row.coach_handle || "Coach"}
                        </Link>
                      ) : (
                        <span className="text-text-secondary">
                          {row.coach_name || row.coach_handle || "-"}
                        </span>
                      )}
                    </td>
                    <td className="px-5 py-3 text-right text-text-primary">
                      {row.amount_label || <span className="text-text-muted">-</span>}
                    </td>
                    <td className="px-5 py-3 text-xs text-text-secondary">{fmtDate(row.failed_since)}</td>
                    <td className="px-5 py-3 text-xs text-text-secondary">{fmtDate(row.current_period_end)}</td>
                    <td className="px-5 py-3 text-xs">
                      {row.stripe_subscription_id ? (
                        <a
                          href={`https://dashboard.stripe.com/subscriptions/${row.stripe_subscription_id}`}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="text-text-secondary hover:text-text-primary hover:underline"
                        >
                          View subscription ↗
                        </a>
                      ) : (
                        <span className="text-text-muted">-</span>
                      )}
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}

function memberAvatarSrc(member: BusinessCreatorMember): string {
  const url = member.photo_url?.trim();
  if (url?.startsWith("http://") || url?.startsWith("https://") || url?.startsWith("/")) {
    return url;
  }
  const handle = (member.handle || "").replace(/^@/, "").toLowerCase();
  return TEAM_AVATAR_BY_HANDLE[handle] ?? CREATOR_AVATAR_FALLBACK;
}

function DuoCreatorModal({
  creator,
  onClose,
  onViewTransactions,
  onViewLeads,
}: {
  creator: BusinessCreator;
  onClose: () => void;
  onViewTransactions: () => void;
  onViewLeads: () => void;
}) {
  const members =
    creator.members && creator.members.length > 0
      ? creator.members
      : JN_FALLBACK_MEMBERS;
  const coachesMissing = !members.some((m) => m.coach_id);

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4"
      onClick={onClose}
      role="presentation"
    >
      <div
        className="max-h-[90vh] w-full max-w-md overflow-y-auto rounded-2xl border border-border bg-surface p-5 shadow-2xl"
        onClick={(e) => e.stopPropagation()}
        role="dialog"
        aria-labelledby="duo-modal-title"
      >
        <div className="mb-4 flex items-start justify-between gap-3">
          <div>
            <h3 id="duo-modal-title" className="text-lg font-bold text-text-primary">
              {creator.name}
            </h3>
            <p className="mt-0.5 text-xs text-text-muted">
              {creator.signups} signups · {creator.open} open · {money(creator.pipeline_mrr_cents)} pipeline MRR
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg border border-border-soft p-1.5 text-text-muted hover:text-text-primary"
            aria-label="Close"
          >
            <X size={16} />
          </button>
        </div>

        <div className="mb-4 grid grid-cols-3 gap-2 text-center">
          <div className="rounded-xl border border-border-soft bg-surface-muted/60 px-2 py-2">
            <p className="text-lg font-bold text-indigo-300">{creator.card_down}</p>
            <p className="text-[10px] font-semibold uppercase tracking-wide text-text-muted">Reserved</p>
          </div>
          <div className="rounded-xl border border-border-soft bg-surface-muted/60 px-2 py-2">
            <p className="text-lg font-bold text-emerald-300">{creator.paid}</p>
            <p className="text-[10px] font-semibold uppercase tracking-wide text-text-muted">Paid</p>
          </div>
          <div className="rounded-xl border border-border-soft bg-surface-muted/60 px-2 py-2">
            <p className="text-lg font-bold text-text-primary">{creator.open}</p>
            <p className="text-[10px] font-semibold uppercase tracking-wide text-text-muted">Open</p>
          </div>
        </div>

        {coachesMissing ? (
          <p className="mb-3 rounded-lg border border-amber-500/25 bg-amber-500/10 px-3 py-2 text-xs text-amber-200">
            Couldn&apos;t link one or both coach dashboard accounts. Confirm rows exist in{" "}
            <code className="text-amber-100">coaching_coaches</code> with email{" "}
            <code className="text-amber-100">jacob@fitfo.app</code> /{" "}
            <code className="text-amber-100">nuno@fitfo.app</code> (or handles{" "}
            <code className="text-amber-100">jacob</code>,{" "}
            <code className="text-amber-100">nuno</code>,{" "}
            <code className="text-amber-100">jacoboestreichercoaching</code>,{" "}
            <code className="text-amber-100">nunoliftz</code>).
          </p>
        ) : null}

        <div className="grid gap-3 sm:grid-cols-2">
          {members.map((member) => {
            const card = (
              <>
                <div className="flex items-center gap-3">
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img
                    src={memberAvatarSrc(member)}
                    alt=""
                    className="h-12 w-12 shrink-0 rounded-full bg-surface-muted object-cover ring-2 ring-border-soft group-hover:ring-primary/30"
                  />
                  <div className="min-w-0">
                    <p className="truncate font-semibold text-text-primary group-hover:text-primary">
                      {member.name || member.handle || "Coach"}
                    </p>
                    {member.handle ? (
                      <p className="truncate text-xs text-text-muted">@{member.handle.replace(/^@/, "")}</p>
                    ) : null}
                    {member.email ? (
                      <p className="truncate text-[10px] text-text-muted">{member.email}</p>
                    ) : null}
                  </div>
                </div>
                <div className="mt-3 grid grid-cols-2 gap-2 text-[10px] text-text-secondary">
                  <span>{member.active_clients} clients</span>
                  <span>{money(member.gross_cents)} GMV</span>
                </div>
                <p className="mt-2 text-[10px] font-semibold uppercase tracking-wide text-primary">
                  {member.coach_id ? "View coach →" : "Storefront only"}
                </p>
              </>
            );

            if (member.coach_id) {
              return (
                <Link
                  key={member.coach_id}
                  href={`/admin/coaching/${member.coach_id}`}
                  className="group rounded-xl border border-border-soft bg-surface-muted/60 p-3 transition hover:border-primary/40 hover:bg-surface-muted"
                >
                  {card}
                </Link>
              );
            }

            return (
              <a
                key={member.handle || member.name}
                href="https://www.fitfo.app/coaching/jacob-and-nuno"
                target="_blank"
                rel="noopener noreferrer"
                className="group rounded-xl border border-border-soft bg-surface-muted/60 p-3 transition hover:border-primary/40 hover:bg-surface-muted"
              >
                {card}
              </a>
            );
          })}
        </div>

        <div className="mt-4 grid gap-2">
          <button
            type="button"
            onClick={onViewLeads}
            className="w-full rounded-xl border border-primary/30 bg-primary/10 py-2.5 text-sm font-semibold text-primary hover:bg-primary/20"
          >
            View {creator.signups} 2:1 leads
          </button>
          <Link
            href="/admin/notifications"
            className="block w-full rounded-xl border border-border-soft bg-surface-muted py-2.5 text-center text-sm font-semibold text-text-primary hover:border-primary/30"
            onClick={onClose}
          >
            2:1 SMS blast &amp; outreach →
          </Link>
        </div>

        {creator.transaction_count > 0 ? (
          <button
            type="button"
            onClick={onViewTransactions}
            className="mt-2 w-full rounded-xl border border-border-soft py-2.5 text-sm font-semibold text-text-secondary hover:text-text-primary"
          >
            View {creator.transaction_count} transaction{creator.transaction_count === 1 ? "" : "s"}
          </button>
        ) : null}
      </div>
    </div>
  );
}

function BusinessStatCard({
  label,
  value,
  hint,
}: {
  label: string;
  value: string;
  hint?: string;
}) {
  return (
    <div className="rounded-xl border border-border bg-surface px-4 py-3 sm:col-span-2 lg:col-span-1">
      <p className="text-xs uppercase tracking-wide text-text-muted">{label}</p>
      <p className="mt-1 font-display text-3xl font-bold tabular-nums tracking-tight text-text-primary">
        {value}
      </p>
      {hint ? <p className="mt-1 text-xs leading-relaxed text-text-muted">{hint}</p> : null}
    </div>
  );
}
