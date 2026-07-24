"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { CreditCard, MessageSquare } from "lucide-react";

import type {
  CohortLead,
  CohortOverview,
  CoachDiscountLink,
  PresaleCardRepairLink,
} from "@/lib/coachingApi";
import {
  trackCoachPresaleChargeCompleted,
  trackCoachPresaleChargeFailed,
  trackCoachPresaleChargeStarted,
} from "@/lib/analytics";
import {
  chargePresaleLaunch,
  CoachingApiError,
  listDiscountLinks,
  updateGrowthLeadTexted,
} from "@/lib/coachingApi";
import {
  canLaunchSms,
  launchSmsHref,
  leadContact,
  leadDisplayName,
  leadHasCardOnFile,
  leadPaymentOnHold,
} from "@/lib/coaching2on1Launch";
import {
  buildLeadIcpProfile,
  formatPresaleAudienceQuizSummary,
} from "@/lib/presaleAudienceQuiz";
import { SITE_URL } from "@/lib/siteUrls";

import { DiscountLinksPanel } from "./DiscountLinksPanel";
import { WebinarFollowupsPanel } from "./WebinarFollowupsPanel";
import { DASHBOARD } from "./dashboardTheme";

export type GrowthTab = "leads" | "outreach";

const GROWTH_TABS: { key: GrowthTab; label: string }[] = [
  { key: "leads", label: "Leads" },
  { key: "outreach", label: "Outreach" },
];

function firstName(name: string | null | undefined): string {
  return (name || "").trim().split(/\s+/)[0] || "";
}

function storefrontBuyUrl(handle: string | null | undefined): string {
  const clean = (handle || "").trim().replace(/^@/, "").toLowerCase();
  const origin = SITE_URL.replace(/\/$/, "");
  return clean ? `${origin}/${clean}` : origin;
}

function isJesseHandle(handle: string | null | undefined): boolean {
  const clean = (handle || "").trim().replace(/^@/, "").toLowerCase();
  return clean === "jesse" || clean === "jesse_wilson7";
}

/** Rohan's personal $1 trial outreach for Jesse's Growth list. */
function jesseGrowthSmsBody(name: string | null | undefined): string {
  const first = firstName(name).toLowerCase() || "there";
  return (
    `hey ${first}, this is rohan from fitfo, the platform jesse uses for his coaching. ` +
    `you signed up for jesse’s coaching presale or webinar, so i wanted to personally reach out.\n\n` +
    `for the next 48 hours, you can try jesse’s coaching for $1 for 7 days. ` +
    `you can cancel anytime, and after the trial it renews at $100/month unless canceled.\n\n` +
    `want me to send you the invite link? happy to answer any questions too.`
  );
}

/**
 * Which discount link the Text button attaches. Prefer the WEEK1 first-week
 * dollar link (the conventional "$1 first week" offer), then any $ first-week
 * intro link, then a WEEK1 code of any kind, then any active discount URL.
 */
function preferredDiscountUrl(links: readonly CoachDiscountLink[]): string | null {
  const active = links.filter((l) => l.active && (l.url || "").trim());
  if (active.length === 0) return null;
  const isIntro = (l: CoachDiscountLink) => (l.intro_price_cents ?? 0) >= 100;
  const isWeek1 = (l: CoachDiscountLink) => l.code.toUpperCase() === "WEEK1";
  const week1Intro = active.find((l) => isWeek1(l) && isIntro(l));
  if (week1Intro?.url?.trim()) return week1Intro.url.trim();
  const intro = active.find(isIntro);
  if (intro?.url?.trim()) return intro.url.trim();
  const week1 = active.find(isWeek1);
  if (week1?.url?.trim()) return week1.url.trim();
  return active[0]?.url?.trim() || null;
}

/**
 * Prefill SMS for Growth Text.
 * - Webinar signup → join CTA with week-1 / discount URL (never "card didn't go down")
 * - Card repair link → "card didn't go down" + repair URL
 * - Else active week-1 / discount link → convert copy + discount URL
 * - Else bare storefront
 */
function buyNowSmsBody(
  name: string | null | undefined,
  coachName: string,
  handle: string | null | undefined,
  opts?: {
    repairUrl?: string | null;
    discountUrl?: string | null;
    webinarSignup?: boolean;
  },
): string {
  const first = firstName(name).toLowerCase() || "there";
  const label = coachName.trim() || "my";
  const discount = (opts?.discountUrl || "").trim();
  const storefront = storefrontBuyUrl(handle);
  const joinUrl = discount || storefront;

  if (opts?.webinarSignup) {
    return (
      `hey ${first},\n\n` +
      `join ${label}'s community on FitFo:\n\n` +
      `${joinUrl}\n\n` +
      (discount ? "only 1 dollar" : "tap here to lock your spot")
    );
  }

  const repair = (opts?.repairUrl || "").trim();
  if (repair) {
    return (
      `hey ${first}, your card didn't go down for ${label}'s coaching. tap here to lock your spot now:\n\n${repair}`
    );
  }
  if (discount) {
    return (
      `hey ${first}, lock your spot in ${label}'s coaching — first week special. tap here:\n\n${joinUrl}`
    );
  }
  return (
    `hey ${first}, your card didn't go down for ${label}'s coaching. tap here to lock your spot now:\n\n${storefront}`
  );
}

function leadInitials(l: CohortLead): string {
  const name = leadDisplayName(l);
  const parts = name.split(/\s+/).filter(Boolean);
  if (parts.length >= 2) return `${parts[0]![0]}${parts[1]![0]}`.toUpperCase();
  return (name.slice(0, 2) || "?").toUpperCase();
}

/** Solo On hold requires both a hold sub and card-down (payment_method stamp). */
function soloPaymentOnHold(l: CohortLead): boolean {
  return (
    l.kind === "presale" &&
    Boolean(l.launch_subscription_id) &&
    Boolean(l.card_saved_at) &&
    !l.launch_paid_at &&
    !l.code_redeemed_at
  );
}

function billingMeta(l: CohortLead): { label: string; bg: string; color: string } {
  if (l.launch_paid_at) {
    return { label: "Charged", bg: DASHBOARD.greenBg, color: DASHBOARD.green };
  }
  // Solo: On hold only when hold subscription AND card_saved_at are both present.
  if (l.kind === "presale") {
    if (soloPaymentOnHold(l)) {
      return { label: "On hold", bg: DASHBOARD.blueBg, color: DASHBOARD.blue };
    }
    if (leadHasCardOnFile(l)) {
      return { label: "Card down", bg: "rgba(167,139,250,0.12)", color: "#c4b5fd" };
    }
    return { label: "No card", bg: DASHBOARD.grayBg, color: DASHBOARD.textSecondary };
  }
  if (leadPaymentOnHold(l)) {
    return { label: "On hold", bg: DASHBOARD.blueBg, color: DASHBOARD.blue };
  }
  // Card on file but not in the hold/paid buckets. Customer id alone is not a card —
  // deposit checkout can create a Stripe customer without a reusable payment_method.
  if (leadHasCardOnFile(l)) {
    return { label: "Card down", bg: "rgba(167,139,250,0.12)", color: "#c4b5fd" };
  }
  return { label: "No card", bg: DASHBOARD.grayBg, color: DASHBOARD.textSecondary };
}

function leadActionTs(iso: string | null | undefined): number {
  if (!iso?.trim()) return Number.NEGATIVE_INFINITY;
  const t = Date.parse(iso);
  return Number.isFinite(t) ? t : Number.NEGATIVE_INFINITY;
}

/**
 * Status tag = most recent meaningful action (by timestamp), not a fixed
 * hierarchy. So a webinar RSVP that you texted shows "Texted", not stuck on
 * "Webinar signup".
 */
function leadStatus(l: CohortLead): { label: string; bg: string; color: string } {
  if (l.pipeline_status === "needs_help") {
    return { label: "Needs help", bg: DASHBOARD.yellowBg, color: DASHBOARD.yellow };
  }

  const isWebinar = l.kind === "live_rsvp";
  type Candidate = { at: number; label: string; bg: string; color: string; rank: number };
  const candidates: Candidate[] = [];

  const joinedAt = Math.max(
    leadActionTs(l.code_redeemed_at),
    leadActionTs(l.launch_paid_at),
  );
  if (joinedAt > Number.NEGATIVE_INFINITY) {
    candidates.push({
      at: joinedAt,
      label: "Joined",
      bg: DASHBOARD.greenBg,
      color: DASHBOARD.green,
      rank: 40,
    });
  }

  const repliedAt = Math.max(
    leadActionTs(l.texted_in_at),
    leadActionTs(l.last_inbound_at),
  );
  if (repliedAt > Number.NEGATIVE_INFINITY) {
    candidates.push({
      at: repliedAt,
      label: "In conversation",
      bg: DASHBOARD.blueBg,
      color: DASHBOARD.blue,
      rank: 30,
    });
  }

  const textedAt = Math.max(
    leadActionTs(l.notified_at),
    leadActionTs(l.email_notified_at),
  );
  if (textedAt > Number.NEGATIVE_INFINITY) {
    candidates.push({
      at: textedAt,
      label: "Texted",
      bg: "rgba(96,165,250,0.14)",
      color: "#93c5fd",
      rank: 20,
    });
  }

  const createdAt = leadActionTs(l.created_at);
  candidates.push({
    at: createdAt > Number.NEGATIVE_INFINITY ? createdAt : 0,
    label: isWebinar ? "Webinar signup" : "New",
    bg: isWebinar ? "rgba(255,90,20,0.14)" : DASHBOARD.grayBg,
    color: isWebinar ? DASHBOARD.accentSoft : DASHBOARD.gray,
    rank: 10,
  });

  candidates.sort((a, b) => b.at - a.at || b.rank - a.rank);
  const top = candidates[0]!;
  return { label: top.label, bg: top.bg, color: top.color };
}

function formatMoney(cents: number): string {
  return `$${Math.round(cents / 100).toLocaleString()}`;
}

function formatChargeDate(iso: string | null | undefined): string | null {
  if (!iso) return null;
  const trimmed = iso.trim();
  // Date-only values are calendar days — avoid UTC midnight shifting the label.
  const dateOnly = /^(\d{4})-(\d{2})-(\d{2})$/.exec(trimmed);
  if (dateOnly) {
    const local = new Date(
      Number(dateOnly[1]),
      Number(dateOnly[2]) - 1,
      Number(dateOnly[3]),
    );
    return local.toLocaleDateString(undefined, { month: "short", day: "numeric" });
  }
  const d = new Date(trimmed);
  if (Number.isNaN(d.getTime())) return null;
  return d.toLocaleDateString(undefined, { month: "short", day: "numeric" });
}

/** Always surface charged vs not + the relevant date for Growth billing. */
function billingDateLine(
  lead: CohortLead,
  launchAt: string | null | undefined,
): string {
  if (lead.launch_paid_at) {
    const paid = formatChargeDate(lead.launch_paid_at);
    return paid ? `Charged ${paid}` : "Charged · date unknown";
  }
  const hasCard =
    lead.kind === "presale"
      ? soloPaymentOnHold(lead) || leadHasCardOnFile(lead)
      : leadPaymentOnHold(lead) || leadHasCardOnFile(lead);
  if (hasCard) {
    const when = formatChargeDate(launchAt);
    return when ? `Not charged · due ${when}` : "Not charged · no charge date";
  }
  return "Not charged";
}

function joinedDateLine(lead: CohortLead): string | null {
  const when = formatChargeDate(lead.created_at);
  return when ? `Joined ${when}` : null;
}

function leadUnpaidWithCard(l: CohortLead): boolean {
  if (l.launch_paid_at) return false;
  if (l.kind === "presale") return soloPaymentOnHold(l);
  return leadPaymentOnHold(l) || leadHasCardOnFile(l);
}

interface StatCard {
  label: string;
  value: string;
  sub: string;
}

function buildStatCards(overview: CohortOverview): StatCard[] {
  const stats = overview.stats;
  const launch = stats?.launch;

  if (launch) {
    return [
      {
        label: "Projected MRR",
        value: formatMoney(launch.projected_mrr_cents),
        sub:
          stats?.coaching_price_cents != null
            ? `${formatMoney(stats.coaching_price_cents)} / mo · ${launch.total} signups`
            : `${launch.total} signups`,
      },
      {
        label: "Paid",
        value: String(launch.paid),
        sub: `${formatMoney(launch.collected_mrr_cents)} collected`,
      },
      { label: "Joined", value: String(launch.joined), sub: "Redeemed code" },
      {
        label: "Never reached",
        value: String(launch.never_reached ?? 0),
        sub: "No outreach yet",
      },
    ];
  }

  return [
    {
      label: "Total leads",
      value: String(stats?.leads?.total ?? overview.leads.length),
      sub: "Everyone who signed up",
    },
    {
      label: "Active clients",
      value: String(stats?.active_clients ?? 0),
      sub: "Currently coaching",
    },
    {
      label: "Coaching price",
      value:
        stats?.coaching_price_cents != null && stats.coaching_price_cents > 0
          ? `${formatMoney(stats.coaching_price_cents)}/mo`
          : "Not set",
      sub: "Your monthly rate",
    },
    {
      label: "Unread messages",
      value: String(stats?.unread_messages ?? 0),
      sub: "Needs a reply",
    },
  ];
}

const GRID = "2fr 1fr 1.4fr 0.9fr 2.3fr";

/** Newest signup first — latest joined at the top. */
function compareLeadsForGrowth(a: CohortLead, b: CohortLead): number {
  const at = a.created_at || "";
  const bt = b.created_at || "";
  if (at && bt) return bt.localeCompare(at);
  if (at) return -1;
  if (bt) return 1;
  return 0;
}

function HeaderCell({ label, alignRight = false }: { label: string; alignRight?: boolean }) {
  return (
    <span
      className={`text-[11px] font-bold uppercase tracking-[0.08em] ${alignRight ? "text-right" : ""}`}
      style={{ color: DASHBOARD.textFaint }}
    >
      {label}
    </span>
  );
}

export interface GrowthPanelProps {
  overview: CohortOverview;
  onOpenLead: (lead: CohortLead) => void;
  onRefresh?: () => void | Promise<void>;
  initialTab?: GrowthTab;
}

/** Growth: launch metrics + leads table, with an Outreach tab for campaigns. */
export function GrowthPanel({ overview, onOpenLead, onRefresh, initialTab = "leads" }: GrowthPanelProps) {
  const [activeTab, setActiveTab] = useState<GrowthTab>(initialTab);
  const cards = buildStatCards(overview);
  const leads = useMemo(
    () => [...(overview.leads ?? [])].sort(compareLeadsForGrowth),
    [overview.leads],
  );
  const icp = useMemo(
    () => buildLeadIcpProfile(leads.map((l) => l.audience_quiz)),
    [leads],
  );
  const coach = overview.coach;
  const coachName = (coach.brand_name as string) || (coach.name as string) || "your page";
  const coachHandle =
    typeof coach.handle === "string" ? coach.handle : null;
  const isJesseGrowth = isJesseHandle(coachHandle);
  const launchAt =
    typeof coach.launch_at === "string" ? coach.launch_at : null;
  const unpaidCount = leads.filter(leadUnpaidWithCard).length;
  const priceCents = overview.stats?.coaching_price_cents ?? 0;
  const priceLabel = priceCents > 0 ? formatMoney(priceCents) : "your rate";
  const chargeDateLabel = formatChargeDate(launchAt);

  const [chargeBusy, setChargeBusy] = useState(false);
  const [chargingLeadId, setChargingLeadId] = useState<string | null>(null);
  const [chargeError, setChargeError] = useState<string | null>(null);
  const [chargeNote, setChargeNote] = useState<string | null>(null);
  const [cardLinks, setCardLinks] = useState<PresaleCardRepairLink[]>([]);
  const [discountLinks, setDiscountLinks] = useState<CoachDiscountLink[]>([]);
  const [textedOverrides, setTextedOverrides] = useState<Record<string, boolean>>({});
  const [savingTextedIds, setSavingTextedIds] = useState<Set<string>>(
    () => new Set(),
  );
  const [textedError, setTextedError] = useState<string | null>(null);
  const textedCount = useMemo(
    () =>
      leads.filter(
        (lead) => textedOverrides[lead.id] ?? Boolean(lead.notified_at),
      ).length,
    [leads, textedOverrides],
  );

  const coachId = typeof coach.id === "string" ? coach.id : null;
  const anyChargeBusy = chargeBusy || chargingLeadId != null;
  const discountUrl = useMemo(
    () => preferredDiscountUrl(discountLinks),
    [discountLinks],
  );

  useEffect(() => {
    let cancelled = false;
    void listDiscountLinks()
      .then((res) => {
        if (!cancelled) setDiscountLinks(res.items ?? []);
      })
      .catch(() => {
        if (!cancelled) setDiscountLinks([]);
      });
    return () => {
      cancelled = true;
    };
  }, [coachId]);

  const handleTextedChange = useCallback(
    async (lead: CohortLead, texted: boolean, previous: boolean) => {
      setTextedError(null);
      setTextedOverrides((current) => ({ ...current, [lead.id]: texted }));
      setSavingTextedIds((current) => {
        const next = new Set(current);
        next.add(lead.id);
        return next;
      });
      try {
        const saved = await updateGrowthLeadTexted(
          lead.id,
          lead.kind || "presale",
          texted,
        );
        setTextedOverrides((current) => ({
          ...current,
          [lead.id]: Boolean(saved.notified_at),
        }));
        void Promise.resolve(onRefresh?.()).catch(() => undefined);
      } catch (err) {
        setTextedOverrides((current) => ({ ...current, [lead.id]: previous }));
        setTextedError(
          err instanceof Error
            ? `Couldn’t save Texted: ${err.message}`
            : "Couldn’t save Texted. Try again.",
        );
      } finally {
        setSavingTextedIds((current) => {
          const next = new Set(current);
          next.delete(lead.id);
          return next;
        });
      }
    },
    [onRefresh],
  );

  const handleChargeOne = useCallback(
    async (lead: CohortLead) => {
      if (anyChargeBusy || !leadUnpaidWithCard(lead)) return;
      const label = leadDisplayName(lead);
      if (
        !window.confirm(
          `Charge ${label} at ${priceLabel}/mo now? This cannot be undone.`,
        )
      ) {
        return;
      }
      setChargeError(null);
      setChargeNote(null);
      setChargingLeadId(lead.id);
      const analyticsBase = {
        coach_id: coachId,
        handle: coachHandle,
        unpaid_count: 1,
        price_cents: priceCents,
        lead_id: lead.id,
      };
      try {
        trackCoachPresaleChargeStarted({
          ...analyticsBase,
          expected_charged: 1,
        });
        const result = await chargePresaleLaunch({
          dryRun: false,
          limit: 1,
          leadId: lead.id,
        });
        const charged = result.charged ?? result.expected_charged ?? 0;
        const declined = result.card_declined ?? 0;
        const failed = result.failed ?? 0;
        const noPm = result.no_payment_method ?? 0;
        const links = (result.card_links ?? []).filter((l) => Boolean(l.url));
        trackCoachPresaleChargeCompleted({
          ...analyticsBase,
          charged,
          card_declined: declined,
          failed,
          no_payment_method: noPm,
          already_paid: result.already_paid ?? 0,
          emails_sent: result.emails_sent ?? 0,
          card_links: links.length,
        });
        if (links.length) setCardLinks(links);
        const parts = [
          charged > 0 ? `Charged ${label}` : null,
          declined > 0 ? "Card declined" : null,
          failed > 0 ? "Charge failed" : null,
          noPm > 0 ? "Needs card link" : null,
        ].filter(Boolean);
        setChargeNote(
          parts.length
            ? `${parts.join(" · ")}.${links.length ? " Copy the card link below." : " Refresh to see Paid."}`
            : result.note || "Done.",
        );
        if (result.errors?.length && charged <= 0 && links.length === 0) {
          setChargeError(result.errors.slice(0, 2).join(" · "));
        }
        await onRefresh?.();
      } catch (err) {
        const message = err instanceof Error ? err.message : "Charge failed.";
        trackCoachPresaleChargeFailed({
          ...analyticsBase,
          error: message,
          error_code: err instanceof CoachingApiError ? err.code : undefined,
        });
        setChargeError(message);
      } finally {
        setChargingLeadId(null);
      }
    },
    [anyChargeBusy, priceLabel, onRefresh, coachId, coachHandle, priceCents],
  );

  const handleChargeAll = useCallback(async () => {
    if (anyChargeBusy || unpaidCount === 0) return;
    setChargeError(null);
    setChargeNote(null);
    setCardLinks([]);
    setChargeBusy(true);
    const analyticsBase = {
      coach_id: coachId,
      handle: coachHandle,
      unpaid_count: unpaidCount,
      price_cents: priceCents,
    };
    try {
      const preview = await chargePresaleLaunch({ dryRun: true, limit: 500 });
      const toCharge = preview.charged ?? preview.expected_charged ?? 0;
      const alreadyPaid = preview.already_paid ?? 0;
      const missingCards = preview.no_payment_method ?? 0;
      if (toCharge <= 0 && alreadyPaid <= 0 && missingCards <= 0) {
        setChargeNote("No unpaid card-on-file leads ready to charge.");
        return;
      }
      const when = chargeDateLabel ? ` (scheduled ${chargeDateLabel})` : "";
      let body: string;
      if (toCharge > 0) {
        body =
          alreadyPaid > 0
            ? `Charge ${toCharge} unpaid lead${toCharge === 1 ? "" : "s"} at ${priceLabel}/mo now${when}. ${alreadyPaid} already paid in Stripe will be synced.`
            : `Charge ${toCharge} unpaid lead${toCharge === 1 ? "" : "s"} at ${priceLabel}/mo now${when}.`;
        if (missingCards > 0) {
          body += ` ${missingCards} need a new card link (deposit didn’t save their card).`;
        }
        body += " This cannot be undone.";
      } else {
        body = `${missingCards} buyer${missingCards === 1 ? "" : "s"} paid the deposit but Stripe never saved their card. Generate re-save links for you to text them? They save a card ($0) and get charged immediately.`;
      }
      if (!window.confirm(body)) return;

      trackCoachPresaleChargeStarted({
        ...analyticsBase,
        expected_charged: toCharge,
        already_paid: alreadyPaid,
        no_payment_method: missingCards,
      });

      const result = await chargePresaleLaunch({ dryRun: false, limit: 500 });
      const charged = result.charged ?? result.expected_charged ?? toCharge;
      const declined = result.card_declined ?? 0;
      const failed = result.failed ?? 0;
      const noPm = result.no_payment_method ?? 0;
      const emailed = result.emails_sent ?? 0;
      const links = (result.card_links ?? []).filter((l) => Boolean(l.url));
      trackCoachPresaleChargeCompleted({
        ...analyticsBase,
        charged,
        card_declined: declined,
        failed,
        no_payment_method: noPm,
        already_paid: result.already_paid ?? alreadyPaid,
        emails_sent: emailed,
        card_links: links.length,
      });
      setCardLinks(links);
      const parts = [
        charged > 0 ? `Charged ${charged}` : null,
        declined > 0 ? `${declined} declined` : null,
        failed > 0 ? `${failed} failed` : null,
        noPm > 0 ? `${noPm} need card link` : null,
        emailed > 0 ? `emailed ${emailed}` : null,
      ].filter(Boolean);
      setChargeNote(
        parts.length
          ? `${parts.join(" · ")}.${links.length ? " Copy links below and text anyone who didn't get email." : " Refresh to see Paid."}`
          : result.note || "Done.",
      );
      if (result.errors?.length && links.length === 0) {
        setChargeError(result.errors.slice(0, 3).join(" · "));
      }
      await onRefresh?.();
    } catch (err) {
      const message = err instanceof Error ? err.message : "Charge failed.";
      trackCoachPresaleChargeFailed({
        ...analyticsBase,
        error: message,
        error_code: err instanceof CoachingApiError ? err.code : undefined,
      });
      setChargeError(message);
    } finally {
      setChargeBusy(false);
    }
  }, [
    anyChargeBusy,
    unpaidCount,
    chargeDateLabel,
    priceLabel,
    onRefresh,
    coachId,
    coachHandle,
    priceCents,
  ]);

  return (
    <div className="mx-auto w-full max-w-[1180px] pb-16">
      <div className="mb-4.5 flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <div className="mb-1 flex flex-wrap items-center gap-2">
            <h2 className="text-[20px] font-extrabold tracking-[-0.01em]" style={{ color: DASHBOARD.text }}>
              Growth
            </h2>
            {isJesseGrowth ? (
              <span
                className="inline-flex h-6 items-center rounded-full px-2.5 text-[11.5px] font-bold"
                style={{
                  background: DASHBOARD.greenBg,
                  color: DASHBOARD.green,
                }}
              >
                Texted {textedCount} of {leads.length}
              </span>
            ) : null}
          </div>
          <p className="text-[13.5px]" style={{ color: DASHBOARD.textMuted }}>
            Leads and referrals for {coachName}
            {chargeDateLabel ? (
              <span style={{ color: DASHBOARD.textFaint }}>
                {" "}
                · Charge date {chargeDateLabel}
              </span>
            ) : null}
          </p>
        </div>
        {activeTab === "leads" ? (
          <button
            type="button"
            disabled={anyChargeBusy || unpaidCount === 0}
            onClick={() => void handleChargeAll()}
            className="inline-flex h-9 shrink-0 items-center gap-1.5 rounded-[9px] px-3.5 text-[13px] font-bold disabled:opacity-40"
            style={{
              background: unpaidCount > 0 ? DASHBOARD.accent : DASHBOARD.elevated,
              color: unpaidCount > 0 ? "#000" : DASHBOARD.textMuted,
            }}
          >
            <CreditCard size={14} />
            {chargeBusy ? "Charging…" : `Charge unpaid${unpaidCount > 0 ? ` (${unpaidCount})` : ""}`}
          </button>
        ) : null}
      </div>

      <div
        className="mb-5 flex items-center gap-1 border-b"
        style={{ borderColor: DASHBOARD.border }}
      >
        {GROWTH_TABS.map((tab) => {
          const active = activeTab === tab.key;
          return (
            <button
              key={tab.key}
              type="button"
              onClick={() => setActiveTab(tab.key)}
              className="relative px-3 pb-2.5 pt-1 text-[13.5px] font-semibold transition"
              style={{ color: active ? DASHBOARD.text : DASHBOARD.textMuted }}
            >
              {tab.label}
              {active ? (
                <span
                  className="absolute inset-x-0 -bottom-px h-0.5 rounded-full"
                  style={{ background: DASHBOARD.accent }}
                />
              ) : null}
            </button>
          );
        })}
      </div>

      {activeTab === "outreach" ? (
        <WebinarFollowupsPanel coachName={coachName} coachHandle={coachHandle ?? ""} />
      ) : (
        <>
      {chargeError ? (
        <p className="mb-3 text-[13px]" style={{ color: DASHBOARD.red }}>
          {chargeError}
        </p>
      ) : null}
      {textedError ? (
        <p className="mb-3 text-[13px]" style={{ color: DASHBOARD.red }}>
          {textedError}
        </p>
      ) : null}
      {chargeNote ? (
        <p className="mb-3 text-[13px]" style={{ color: DASHBOARD.textMuted }}>
          {chargeNote}
        </p>
      ) : null}

      {cardLinks.length > 0 ? (
        <div
          className="mb-3.5 rounded-xl border px-4 py-3"
          style={{ borderColor: DASHBOARD.border, background: DASHBOARD.card }}
        >
          <p className="mb-2 text-[13px] font-bold" style={{ color: DASHBOARD.text }}>
            Re-save card links ({cardLinks.length})
          </p>
          <p className="mb-3 text-[12px]" style={{ color: DASHBOARD.textMuted }}>
            Text each person this link. They enter a card ($0) and get charged your monthly rate right away.
          </p>
          <ul className="flex flex-col gap-2">
            {cardLinks.map((link) => {
              const label =
                link.phone?.trim() || link.email?.trim() || link.entitlement_id || "Buyer";
              const repairBody = buyNowSmsBody(null, coachName, coachHandle, {
                repairUrl: link.url,
              });
              const sms = canLaunchSms(link.phone)
                ? launchSmsHref(link.phone, null, repairBody)
                : null;
              return (
                <li
                  key={`${link.entitlement_id}-${link.url}`}
                  className="flex flex-wrap items-center justify-between gap-2 rounded-lg px-3 py-2"
                  style={{ background: DASHBOARD.cardAlt }}
                >
                  <span className="min-w-0 truncate text-[13px]" style={{ color: DASHBOARD.text }}>
                    {label}
                  </span>
                  <div className="flex shrink-0 items-center gap-1.5">
                    {sms ? (
                      <a
                        href={sms}
                        className="rounded-md px-2.5 py-1 text-[12px] font-bold no-underline"
                        style={{ background: DASHBOARD.accent, color: "#000" }}
                      >
                        Text
                      </a>
                    ) : null}
                    <button
                      type="button"
                      className="rounded-md px-2.5 py-1 text-[12px] font-bold"
                      style={{ background: DASHBOARD.elevated, color: DASHBOARD.text }}
                      onClick={() => {
                        if (link.url) void navigator.clipboard.writeText(link.url);
                      }}
                    >
                      Copy link
                    </button>
                  </div>
                </li>
              );
            })}
          </ul>
        </div>
      ) : null}

      <div
        className="mb-3.5 grid grid-cols-2 items-stretch gap-px overflow-hidden rounded-xl border sm:grid-cols-4"
        style={{ borderColor: DASHBOARD.border, background: DASHBOARD.border }}
      >
        {cards.map((card, i) => (
          <div
            key={card.label}
            className="flex h-full flex-col p-[18px]"
            style={{ background: i === 0 ? DASHBOARD.card : DASHBOARD.cardAlt }}
          >
            <p className="mb-1.5 text-xs" style={{ color: DASHBOARD.textMuted }}>
              {card.label}
            </p>
            <p className="text-[26px] font-black tracking-[-0.02em]" style={{ color: DASHBOARD.text }}>
              {card.value}
            </p>
            <p className="mt-auto pt-1 text-[11.5px]" style={{ color: DASHBOARD.textFaint }}>
              {card.sub}
            </p>
          </div>
        ))}
      </div>

      <div
        className="mb-3.5 rounded-xl border px-4 py-3.5 sm:px-5"
        style={{ borderColor: DASHBOARD.border, background: DASHBOARD.card }}
      >
        <div className="mb-2.5 flex flex-wrap items-baseline justify-between gap-2">
          <div>
            <p
              className="text-[11px] font-bold uppercase tracking-[0.08em]"
              style={{ color: DASHBOARD.textFaint }}
            >
              Your ICP
            </p>
            <p className="mt-1 text-[15px] font-bold tracking-[-0.01em]" style={{ color: DASHBOARD.text }}>
              {icp.summary || "Not enough quiz answers yet"}
            </p>
          </div>
          <p className="text-[12px]" style={{ color: DASHBOARD.textMuted }}>
            {icp.sampleSize > 0
              ? `From ${icp.sampleSize} coachee${icp.sampleSize === 1 ? "" : "s"} who took the quiz`
              : "Quiz answers show up as people join your waitlist"}
          </p>
        </div>
        {icp.sampleSize > 0 ? (
          <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
            {icp.breakdown.map((row) => (
              <div
                key={row.id}
                className="rounded-lg px-3 py-2.5"
                style={{ background: DASHBOARD.cardAlt }}
              >
                <p className="mb-1.5 text-[11px]" style={{ color: DASHBOARD.textFaint }}>
                  {row.label}
                </p>
                <ul className="flex flex-col gap-1">
                  {row.options.map((opt) => (
                    <li
                      key={opt.value}
                      className="flex items-baseline justify-between gap-2 text-[11.5px]"
                    >
                      <span
                        className="min-w-0 truncate"
                        style={{
                          color: opt.count > 0 ? DASHBOARD.text : DASHBOARD.textFaint,
                          fontWeight: opt.value === row.top?.value ? 600 : 400,
                        }}
                      >
                        {opt.label}
                      </span>
                      <span
                        className="shrink-0 tabular-nums"
                        style={{ color: DASHBOARD.textMuted }}
                      >
                        {opt.pct}% ({opt.count})
                      </span>
                    </li>
                  ))}
                </ul>
              </div>
            ))}
          </div>
        ) : null}
      </div>

      <DiscountLinksPanel onLinksChange={setDiscountLinks} />

      <div className="overflow-hidden rounded-xl border" style={{ borderColor: DASHBOARD.border, background: DASHBOARD.cardAlt }}>
        <div className="min-w-[720px] overflow-x-auto">
          <div
            className="grid gap-3 px-5 py-[11px]"
            style={{ gridTemplateColumns: GRID, borderBottom: `1px solid ${DASHBOARD.border}`, background: DASHBOARD.cardDeep }}
          >
            <HeaderCell label="Coachee" />
            <HeaderCell label="Billing" />
            <HeaderCell label="ICP" />
            <HeaderCell label="Status" />
            <HeaderCell label="Action" alignRight />
          </div>

          {leads.map((lead, index) => {
            const textedOverride = textedOverrides[lead.id];
            const manuallyTexted =
              textedOverride ?? Boolean(lead.notified_at);
            const status = leadStatus(
              textedOverride === undefined
                ? lead
                : {
                    ...lead,
                    notified_at: manuallyTexted
                      ? lead.notified_at || new Date().toISOString()
                      : null,
                  },
            );
            const billing = billingMeta(lead);
            const dateLine = billingDateLine(lead, launchAt);
            const joinedLine = joinedDateLine(lead);
            const phone = lead.phone?.trim();
            const title = leadDisplayName(lead);
            // Don't repeat the contact in the subtitle when it's already the title
            // (nameless leads fall back to their contact for the title).
            const contact = leadContact(lead);
            const subtitle =
              [contact && contact !== title ? contact : null, joinedLine]
                .filter(Boolean)
                .join(" · ") || "-";
            const canCharge = leadUnpaidWithCard(lead);
            const rowCharging = chargingLeadId === lead.id;
            const repairUrl =
              cardLinks.find(
                (l) =>
                  l.url &&
                  phone &&
                  l.phone &&
                  l.phone.replace(/\D/g, "").endsWith(phone.replace(/\D/g, "").slice(-10)),
              )?.url ?? null;
            const smsBody = isJesseGrowth
              ? jesseGrowthSmsBody(lead.name)
              : buyNowSmsBody(lead.name, coachName, coachHandle, {
                  repairUrl: lead.kind === "live_rsvp" ? null : repairUrl,
                  discountUrl,
                  webinarSignup: lead.kind === "live_rsvp",
                });
            const sms = canLaunchSms(phone) ? launchSmsHref(phone, lead.name, smsBody) : null;
            const canSaveTexted =
              isJesseGrowth &&
              (!lead.kind ||
                lead.kind === "presale" ||
                lead.kind === "live_rsvp" ||
                lead.kind === "pipeline");
            const savingTexted = savingTextedIds.has(lead.id);
            const quizSummary = formatPresaleAudienceQuizSummary(lead.audience_quiz);
            const quizGoal = lead.audience_quiz?.goal
              ? formatPresaleAudienceQuizSummary({ goal: lead.audience_quiz.goal })
              : null;
            return (
              <div
                key={lead.id}
                role="button"
                tabIndex={0}
                onClick={() => onOpenLead(lead)}
                onKeyDown={(e) => {
                  if (e.key === "Enter") onOpenLead(lead);
                }}
                className="grid cursor-pointer items-center gap-3 px-5 py-3.5 transition hover:bg-white/[0.03]"
                style={{ gridTemplateColumns: GRID, borderBottom: `1px solid ${DASHBOARD.borderSubtle}` }}
              >
                <div className="flex min-w-0 items-center gap-[11px]">
                  <span
                    className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full text-[11px] font-bold text-white"
                    style={{ background: "#2a2a30" }}
                  >
                    {leadInitials(lead)}
                  </span>
                  <div className="min-w-0">
                    <p
                      className="flex min-w-0 items-baseline gap-1.5 text-[13px] font-semibold"
                      style={{ color: DASHBOARD.text }}
                    >
                      {isJesseGrowth ? (
                        <span
                          className="shrink-0 tabular-nums"
                          style={{ color: DASHBOARD.accentSoft }}
                        >
                          {index + 1}.
                        </span>
                      ) : null}
                      <span className="truncate">{title}</span>
                    </p>
                    <p className="truncate text-[11.5px]" style={{ color: DASHBOARD.textFaint }}>
                      {subtitle}
                    </p>
                    {quizSummary ? (
                      <p className="mt-0.5 truncate text-[11px]" style={{ color: DASHBOARD.textMuted }}>
                        {quizSummary}
                      </p>
                    ) : null}
                  </div>
                </div>
                <div className="min-w-0 justify-self-start">
                  <span
                    className="inline-flex h-[22px] items-center rounded-[6px] px-2.5 text-[11px] font-semibold"
                    style={{ background: billing.bg, color: billing.color }}
                  >
                    {billing.label}
                  </span>
                  <p
                    className="mt-1 truncate text-[11px]"
                    style={{
                      color: lead.launch_paid_at ? DASHBOARD.green : DASHBOARD.textFaint,
                    }}
                  >
                    {dateLine}
                  </p>
                </div>
                <div className="min-w-0">
                  {quizGoal ? (
                    <span
                      className="inline-flex h-[22px] max-w-full items-center truncate rounded-[6px] px-2.5 text-[11px] font-semibold"
                      style={{ background: "rgba(255,90,20,0.12)", color: DASHBOARD.accentSoft }}
                    >
                      {quizGoal}
                    </span>
                  ) : (
                    <span className="text-[12px]" style={{ color: DASHBOARD.textFaint }}>
                      -
                    </span>
                  )}
                  {lead.last_inbound_text?.trim() ? (
                    <p className="mt-1 truncate text-[11px]" style={{ color: DASHBOARD.textFaint }}>
                      {lead.last_inbound_text.trim()}
                    </p>
                  ) : null}
                </div>
                <span
                  className="inline-flex h-[22px] items-center justify-self-start rounded-[6px] px-2.5 text-[11px] font-bold"
                  style={{ background: status.bg, color: status.color }}
                >
                  {status.label}
                </span>
                <div
                  className="flex items-center justify-self-end gap-1.5"
                  onClick={(e) => e.stopPropagation()}
                  onKeyDown={(e) => e.stopPropagation()}
                >
                  {canSaveTexted ? (
                    <label
                      className="inline-flex h-7 cursor-pointer items-center gap-1.5 rounded-lg px-2 text-[11.5px] font-semibold"
                      style={{
                        background: manuallyTexted
                          ? "rgba(34,197,94,0.12)"
                          : DASHBOARD.elevated,
                        color: manuallyTexted
                          ? DASHBOARD.green
                          : DASHBOARD.textMuted,
                        opacity: savingTexted ? 0.55 : 1,
                      }}
                      title="Save whether you have personally texted this lead"
                    >
                      <input
                        type="checkbox"
                        checked={manuallyTexted}
                        disabled={savingTexted}
                        aria-label={`Mark ${title} as texted`}
                        onChange={(event) => {
                          void handleTextedChange(
                            lead,
                            event.currentTarget.checked,
                            manuallyTexted,
                          );
                        }}
                        className="h-3.5 w-3.5"
                        style={{ accentColor: DASHBOARD.accent }}
                      />
                      Texted
                    </label>
                  ) : null}
                  {canCharge ? (
                    <button
                      type="button"
                      disabled={anyChargeBusy}
                      onClick={() => void handleChargeOne(lead)}
                      className="inline-flex h-7 items-center gap-1 rounded-lg px-2.5 text-[12px] font-bold disabled:opacity-40"
                      style={{ background: DASHBOARD.accent, color: "#000" }}
                    >
                      <CreditCard size={12} />
                      {rowCharging ? "…" : "Charge"}
                    </button>
                  ) : null}
                  {sms ? (
                    <a
                      href={sms}
                      onClick={() => {
                        if (canSaveTexted && !manuallyTexted && !savingTexted) {
                          void handleTextedChange(lead, true, manuallyTexted);
                        }
                      }}
                      className="inline-flex h-7 items-center gap-1.5 rounded-lg px-3 text-[12px] font-bold"
                      style={{ background: DASHBOARD.accentMutedBg, color: DASHBOARD.accentSoft }}
                    >
                      <MessageSquare size={12} />
                      Text
                    </a>
                  ) : !canCharge ? (
                    <span className="text-[12px]" style={{ color: DASHBOARD.textFaint }}>
                      -
                    </span>
                  ) : null}
                </div>
              </div>
            );
          })}

          {leads.length === 0 ? (
            <div className="px-5 py-12 text-center text-sm" style={{ color: DASHBOARD.textMuted }}>
              No leads yet. New waitlist and referral signups will show up here.
            </div>
          ) : null}
        </div>
      </div>
        </>
      )}
    </div>
  );
}
