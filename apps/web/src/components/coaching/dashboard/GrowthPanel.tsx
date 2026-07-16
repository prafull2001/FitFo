"use client";

import { useState } from "react";
import { ChevronDown, ChevronUp, Link2, MessageSquare } from "lucide-react";

import type { CohortLead, CohortOverview } from "@/lib/coachingApi";
import { leadHasCardOnFile, leadPaymentOnHold } from "@/lib/coaching2on1Launch";

import { ReferralDashboard } from "../ReferralDashboard";
import { DASHBOARD } from "./dashboardTheme";

function leadLabel(l: CohortLead): string {
  return l.name?.trim() || l.phone?.trim() || "Unknown";
}

function leadInitials(l: CohortLead): string {
  const name = leadLabel(l);
  const parts = name.split(/\s+/).filter(Boolean);
  if (parts.length >= 2) return `${parts[0]![0]}${parts[1]![0]}`.toUpperCase();
  return (name.slice(0, 2) || "?").toUpperCase();
}

function billingMeta(l: CohortLead): { label: string; bg: string; color: string } {
  if (l.launch_paid_at) {
    return { label: "Paid", bg: DASHBOARD.greenBg, color: DASHBOARD.green };
  }
  if (leadPaymentOnHold(l)) {
    return { label: "On hold", bg: DASHBOARD.blueBg, color: DASHBOARD.blue };
  }
  // Card on file (incl. stripe customer) but not in the hold/paid buckets.
  if (leadHasCardOnFile(l) || Boolean(l.stripe_customer_id)) {
    return { label: "Card down", bg: "rgba(167,139,250,0.12)", color: "#c4b5fd" };
  }
  return { label: "No card", bg: DASHBOARD.grayBg, color: DASHBOARD.textSecondary };
}

function leadStatus(l: CohortLead): { label: string; bg: string; color: string } {
  if (l.pipeline_status === "needs_help") {
    return { label: "Needs help", bg: DASHBOARD.yellowBg, color: DASHBOARD.yellow };
  }
  if (l.code_redeemed_at || l.launch_paid_at) {
    return { label: "Joined", bg: DASHBOARD.greenBg, color: DASHBOARD.green };
  }
  if (l.texted_in_at || l.last_inbound_at) {
    return { label: "In conversation", bg: DASHBOARD.blueBg, color: DASHBOARD.blue };
  }
  return { label: "New", bg: DASHBOARD.grayBg, color: DASHBOARD.gray };
}

function formatMoney(cents: number): string {
  return `$${Math.round(cents / 100).toLocaleString()}`;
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
      sub: "Waitlist + pipeline",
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

const GRID = "2.2fr 1fr 1.6fr 1fr 0.8fr";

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
}

/** Growth: launch/referral metrics plus a leads table (folded in from the old presale/referral pages). */
export function GrowthPanel({ overview, onOpenLead }: GrowthPanelProps) {
  const [referralsOpen, setReferralsOpen] = useState(false);
  const cards = buildStatCards(overview);
  const leads = overview.leads ?? [];
  const coach = overview.coach;
  const coachName = (coach.brand_name as string) || (coach.name as string) || "your page";
  const coachHandle = ((coach.handle as string) || "").replace(/^@/, "");
  const coachEmail = (coach.email as string) || "";

  return (
    <div className="mx-auto w-full max-w-[1180px] pb-16">
      <div className="mb-[22px]">
        <h2 className="mb-1 text-[20px] font-extrabold tracking-[-0.01em]" style={{ color: DASHBOARD.text }}>
          Growth
        </h2>
        <p className="text-[13.5px]" style={{ color: DASHBOARD.textMuted }}>
          Leads and referrals for {coachName}
        </p>
      </div>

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

      <div className="overflow-hidden rounded-xl border" style={{ borderColor: DASHBOARD.border, background: DASHBOARD.cardAlt }}>
        <div className="min-w-[720px] overflow-x-auto">
          <div
            className="grid gap-3 px-5 py-[11px]"
            style={{ gridTemplateColumns: GRID, borderBottom: `1px solid ${DASHBOARD.border}`, background: DASHBOARD.cardDeep }}
          >
            <HeaderCell label="Lead" />
            <HeaderCell label="Billing" />
            <HeaderCell label="Last message" />
            <HeaderCell label="Status" />
            <HeaderCell label="Action" alignRight />
          </div>

          {leads.map((lead) => {
            const status = leadStatus(lead);
            const billing = billingMeta(lead);
            const phone = lead.phone?.trim();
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
                    <p className="truncate text-[13px] font-semibold" style={{ color: DASHBOARD.text }}>
                      {leadLabel(lead)}
                    </p>
                    <p className="truncate text-[11.5px]" style={{ color: DASHBOARD.textFaint }}>
                      {phone || "—"}
                    </p>
                  </div>
                </div>
                <span
                  className="inline-flex h-[22px] items-center justify-self-start rounded-[6px] px-2.5 text-[11px] font-semibold"
                  style={{ background: billing.bg, color: billing.color }}
                >
                  {billing.label}
                </span>
                <span className="truncate text-[12.5px]" style={{ color: DASHBOARD.textMuted }}>
                  {lead.last_inbound_text?.trim() || "—"}
                </span>
                <span
                  className="inline-flex h-[22px] items-center justify-self-start rounded-[6px] px-2.5 text-[11px] font-bold"
                  style={{ background: status.bg, color: status.color }}
                >
                  {status.label}
                </span>
                {phone ? (
                  <a
                    href={`sms:${phone}`}
                    onClick={(e) => e.stopPropagation()}
                    className="inline-flex h-7 items-center justify-self-end gap-1.5 rounded-lg px-3 text-[12px] font-bold"
                    style={{ background: DASHBOARD.accentMutedBg, color: DASHBOARD.accentSoft }}
                  >
                    <MessageSquare size={12} />
                    Text
                  </a>
                ) : (
                  <span className="justify-self-end text-[12px]" style={{ color: DASHBOARD.textFaint }}>
                    —
                  </span>
                )}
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

      <div className="mt-5 rounded-xl border" style={{ borderColor: DASHBOARD.border, background: DASHBOARD.card }}>
        <button
          type="button"
          onClick={() => setReferralsOpen((v) => !v)}
          className="flex w-full items-center justify-between gap-3 px-5 py-4"
        >
          <span className="flex items-center gap-2.5 text-[13.5px] font-bold" style={{ color: DASHBOARD.text }}>
            <Link2 size={15} style={{ color: DASHBOARD.accentSoft }} />
            Referral links &amp; affiliate earnings
          </span>
          {referralsOpen ? (
            <ChevronUp size={16} style={{ color: DASHBOARD.textMuted }} />
          ) : (
            <ChevronDown size={16} style={{ color: DASHBOARD.textMuted }} />
          )}
        </button>
        {referralsOpen ? (
          <div className="border-t px-5 py-5" style={{ borderColor: DASHBOARD.border }}>
            <ReferralDashboard
              embedded
              defaultCoachHandle={coachHandle}
              defaultCreatorName={coachName}
              defaultCreatorEmail={coachEmail}
            />
          </div>
        ) : null}
      </div>
    </div>
  );
}
