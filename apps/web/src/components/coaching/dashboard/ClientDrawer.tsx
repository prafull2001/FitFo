"use client";

import { useEffect, useMemo } from "react";

import type { CohortClient } from "@/lib/coachingApi";

import {
  AVATAR_BG,
  billingLabel,
  clientDisplayName,
  clientInitials,
  goalLabel,
  injuriesLabel,
  nextAction,
  planWeekLabel,
  relativeAgo,
} from "./clientCells";
import { DASHBOARD } from "./dashboardTheme";
import { HealthBadge } from "./HealthBadge";

interface TimelineEvent {
  text: string;
  color: string;
  at: number;
  time: string;
}

function latestCheckInIso(c: CohortClient): string | null {
  const latest = (c.weekly_check_ins ?? [])[0];
  if (!latest) return null;
  const raw =
    (typeof latest.submitted_at === "string" && latest.submitted_at) ||
    (typeof latest.week_start_date === "string" && latest.week_start_date) ||
    (typeof latest.week_start === "string" && latest.week_start) ||
    null;
  return raw || null;
}

function buildTimeline(c: CohortClient): TimelineEvent[] {
  const events: TimelineEvent[] = [];
  const push = (iso: string | null | undefined, text: string, color: string) => {
    if (!iso) return;
    const at = new Date(iso).getTime();
    if (!Number.isFinite(at)) return;
    events.push({ text, color, at, time: relativeAgo(iso) });
  };

  push(c.last_activity_at, "Last active in the app", DASHBOARD.green);
  push(latestCheckInIso(c), "Submitted a weekly check-in", DASHBOARD.green);
  push(c.pending_message_at, "Sent a message", DASHBOARD.accentSoft);
  push(c.coach_welcome_sent_at, "Welcome message sent", DASHBOARD.blue);
  push(c.created_at, "Joined coaching", DASHBOARD.gray);

  return events.sort((a, b) => b.at - a.at).slice(0, 6);
}

function InfoRow({
  label,
  value,
  color,
  last = false,
}: {
  label: string;
  value: string;
  color: string;
  last?: boolean;
}) {
  return (
    <div
      className="flex justify-between py-[11px]"
      style={last ? undefined : { borderBottom: `1px solid ${DASHBOARD.borderSubtle}` }}
    >
      <span className="text-[12.5px]" style={{ color: DASHBOARD.textMuted }}>
        {label}
      </span>
      <span className="text-[12.5px] font-semibold" style={{ color }}>
        {value}
      </span>
    </div>
  );
}

export interface ClientDrawerProps {
  open: boolean;
  client: CohortClient | null;
  onClose: () => void;
  onOpenProfile: (client: CohortClient) => void;
  onPrimaryAction: (client: CohortClient) => void;
}

export function ClientDrawer({
  open,
  client,
  onClose,
  onOpenProfile,
  onPrimaryAction,
}: ClientDrawerProps) {
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open, onClose]);

  const timeline = useMemo(() => (client ? buildTimeline(client) : []), [client]);

  if (!open || !client) return null;

  const action = nextAction(client);
  const adherencePct = client.adherence?.workout_adherence_pct ?? null;
  const weightLbs = client.weight_today?.weight_lbs ?? null;
  const rolling = client.weight_today?.rolling_7day_lbs ?? null;
  const checkInIso = latestCheckInIso(client);
  const billing = billingLabel(client);
  const injuries = injuriesLabel(client);
  const program = planWeekLabel(client);
  const goal = goalLabel(client);
  const email = client.email?.trim() || null;
  const metaParts = [goal !== "—" ? goal : null, email].filter(Boolean) as string[];

  return (
    <div className="fixed inset-0 z-[60]">
      <div
        onClick={onClose}
        className="absolute inset-0"
        style={{ background: "rgba(0,0,0,0.6)", backdropFilter: "blur(2px)" }}
      />
      <div
        className="scrollarea absolute bottom-0 right-0 top-0 overflow-y-auto"
        style={{
          width: DASHBOARD.drawerWidth,
          maxWidth: "100vw",
          background: DASHBOARD.sidebarBg,
          borderLeft: `1px solid ${DASHBOARD.borderStrong}`,
          boxShadow: "-24px 0 60px rgba(0,0,0,0.5)",
        }}
      >
        {/* Header */}
        <div
          className="sticky top-0 z-[1] px-6 pb-4 pt-5"
          style={{ background: DASHBOARD.sidebarBg, borderBottom: `1px solid ${DASHBOARD.border}` }}
        >
          <div className="mb-3.5 flex items-center justify-between">
            <button
              type="button"
              onClick={onClose}
              className="flex items-center gap-1.5 text-[13px] font-semibold"
              style={{ color: DASHBOARD.textMuted }}
            >
              ✕ Close
            </button>
            <button
              type="button"
              onClick={() => onPrimaryAction(client)}
              className="rounded-lg px-3.5 py-[7px] text-[12.5px] font-bold text-black"
              style={{ background: DASHBOARD.accent }}
            >
              {action.active ? action.label : "Message"}
            </button>
          </div>
          <div className="flex items-center gap-3.5">
            <span
              className="flex h-[52px] w-[52px] shrink-0 items-center justify-center rounded-full text-[17px] font-extrabold text-white"
              style={{ background: AVATAR_BG }}
            >
              {clientInitials(client)}
            </span>
            <div className="min-w-0 flex-1">
              <div className="flex items-center gap-2.5">
                <h2 className="truncate text-[19px] font-extrabold" style={{ color: DASHBOARD.text }}>
                  {clientDisplayName(client)}
                </h2>
                <HealthBadge client={client} />
              </div>
              {metaParts.length > 0 ? (
                <p className="mt-1 truncate text-[13px]" style={{ color: DASHBOARD.textMuted }}>
                  {metaParts.join(" · ")}
                </p>
              ) : null}
            </div>
          </div>
        </div>

        <div className="px-6 py-5">
          {/* Current program */}
          <div
            className="mb-3.5 rounded-xl border p-4"
            style={{ borderColor: DASHBOARD.border, background: DASHBOARD.card }}
          >
            <div className="mb-3 flex items-center justify-between">
              <span
                className="text-xs font-bold uppercase tracking-[0.04em]"
                style={{ color: DASHBOARD.textFaint }}
              >
                Current program
              </span>
              <button
                type="button"
                onClick={() => onOpenProfile(client)}
                className="text-xs font-semibold"
                style={{ color: DASHBOARD.accentSoft }}
              >
                Open plan
              </button>
            </div>
            <p className="text-sm font-bold" style={{ color: DASHBOARD.text }}>
              {program !== "—" ? program : "No program assigned"}
            </p>
          </div>

          {/* Adherence + weight */}
          <div className="mb-3.5 grid grid-cols-2 gap-3">
            <div
              className="rounded-xl border p-4"
              style={{ borderColor: DASHBOARD.border, background: DASHBOARD.card }}
            >
              <p
                className="mb-2.5 text-xs font-bold uppercase tracking-[0.04em]"
                style={{ color: DASHBOARD.textFaint }}
              >
                Workout adherence
              </p>
              <div
                className="h-[7px] overflow-hidden rounded"
                style={{ background: DASHBOARD.elevated }}
              >
                <div
                  className="h-full rounded"
                  style={{
                    width: adherencePct != null ? `${Math.min(100, Math.max(0, adherencePct))}%` : "0%",
                    background: DASHBOARD.accent,
                  }}
                />
              </div>
              <p
                className="mt-2.5 text-lg font-extrabold"
                style={{ color: adherencePct != null && adherencePct < 70 ? DASHBOARD.red : DASHBOARD.text }}
              >
                {adherencePct != null ? `${Math.round(adherencePct)}%` : "—"}
              </p>
            </div>
            <div
              className="rounded-xl border p-4"
              style={{ borderColor: DASHBOARD.border, background: DASHBOARD.card }}
            >
              <p
                className="mb-2.5 text-xs font-bold uppercase tracking-[0.04em]"
                style={{ color: DASHBOARD.textFaint }}
              >
                Weight
              </p>
              <p className="text-lg font-extrabold" style={{ color: DASHBOARD.text }}>
                {weightLbs != null ? `${weightLbs} lb` : "—"}
              </p>
              {rolling != null ? (
                <p className="mt-1 text-xs" style={{ color: DASHBOARD.textMuted }}>
                  7-day avg {rolling} lb
                </p>
              ) : null}
            </div>
          </div>

          {/* Rows */}
          <div
            className="mb-3.5 rounded-xl border px-4 py-1.5"
            style={{ borderColor: DASHBOARD.border, background: DASHBOARD.card }}
          >
            <InfoRow label="Workouts this week" value={String(client.workouts_this_week ?? 0)} color={DASHBOARD.text} />
            <InfoRow
              label="Last check-in"
              value={checkInIso ? relativeAgo(checkInIso) : "Not submitted"}
              color={DASHBOARD.text}
            />
            <InfoRow label="Injuries / restrictions" value={injuries.label} color={injuries.color} />
            <InfoRow label="Last active" value={relativeAgo(client.last_activity_at)} color={DASHBOARD.text} />
            <InfoRow label="Billing" value={billing.label} color={billing.color} last />
          </div>

          {/* Coach notes */}
          <div
            className="mb-3.5 rounded-xl border p-4"
            style={{ borderColor: DASHBOARD.border, background: DASHBOARD.card }}
          >
            <p
              className="mb-2.5 text-xs font-bold uppercase tracking-[0.04em]"
              style={{ color: DASHBOARD.textFaint }}
            >
              Coach notes
            </p>
            <p className="text-[13px]" style={{ color: DASHBOARD.textMuted }}>
              No notes yet.
            </p>
          </div>

          {/* Timeline */}
          <p
            className="mb-3 text-xs font-bold uppercase tracking-[0.04em]"
            style={{ color: DASHBOARD.textFaint }}
          >
            Recent activity
          </p>
          {timeline.length > 0 ? (
            <div className="flex flex-col">
              {timeline.map((ev, i) => (
                <div key={`${ev.text}-${i}`} className="flex gap-3">
                  <div className="flex shrink-0 flex-col items-center">
                    <span
                      className="mt-1 h-[9px] w-[9px] rounded-full"
                      style={{ background: ev.color }}
                    />
                    {i < timeline.length - 1 ? (
                      <span className="w-px flex-1" style={{ background: DASHBOARD.border }} />
                    ) : null}
                  </div>
                  <div className="pb-4">
                    <p className="text-[13px]" style={{ color: DASHBOARD.text }}>
                      {ev.text}
                    </p>
                    <p className="mt-0.5 text-[11.5px]" style={{ color: DASHBOARD.textFaint }}>
                      {ev.time}
                    </p>
                  </div>
                </div>
              ))}
            </div>
          ) : (
            <p className="text-[13px]" style={{ color: DASHBOARD.textMuted }}>
              No recent activity recorded yet.
            </p>
          )}
        </div>
      </div>
    </div>
  );
}
