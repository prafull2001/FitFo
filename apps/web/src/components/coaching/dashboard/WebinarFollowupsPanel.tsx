"use client";

import { useCallback, useEffect, useMemo, useState, type FormEvent } from "react";
import { Plus, Send, UserPlus } from "lucide-react";

import {
  addWebinarCampaignRecipient,
  fetchWebinarCampaigns,
  fetchWebinarCampaignRecipients,
  retryWebinarCampaignFailed,
  type WebinarCampaignSummary,
  type WebinarRecipient,
  type WebinarRecipientFilter,
} from "@/lib/coachingApi";
import { DASHBOARD } from "./dashboardTheme";
import { OutreachDmModal, type OutreachDmTarget } from "./OutreachDmModal";

function addRecipientErrorMessage(raw: string): string {
  const code = raw.trim().toLowerCase();
  if (code === "user_not_found") return "No FitFo account with that username.";
  if (code === "invalid_username") return "Enter a valid FitFo username.";
  if (code === "send_failed") return "Couldn't send the DM. Try again.";
  if (code === "forbidden") return "You don't have access to this campaign.";
  return raw || "Couldn't add that person.";
}

/**
 * Outreach — where coaches review structured campaign responses
 * (who's interested, awaiting, declined, clicked, converted, or failed) without
 * reading every DM thread. Separate from normal DM conversations.
 */
export function WebinarFollowupsPanel() {
  const [campaigns, setCampaigns] = useState<WebinarCampaignSummary[]>([]);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [recipients, setRecipients] = useState<WebinarRecipient[]>([]);
  const [filter, setFilter] = useState<WebinarRecipientFilter>("all");
  const [loading, setLoading] = useState(true);
  const [recipientsLoading, setRecipientsLoading] = useState(false);
  const [retrying, setRetrying] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [dmTarget, setDmTarget] = useState<OutreachDmTarget | null>(null);
  const [addUsername, setAddUsername] = useState("");
  const [addAudience, setAddAudience] = useState<"attended" | "no_show">("attended");
  const [adding, setAdding] = useState(false);
  const [addNotice, setAddNotice] = useState<string | null>(null);

  const loadCampaigns = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const rows = await fetchWebinarCampaigns();
      setCampaigns(rows);
      setSelectedId((prev) => prev ?? rows[0]?.id ?? null);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Failed to load campaigns");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadCampaigns();
  }, [loadCampaigns]);

  const loadRecipients = useCallback(
    async (campaignId: string, nextFilter: WebinarRecipientFilter) => {
      setRecipientsLoading(true);
      try {
        const data = await fetchWebinarCampaignRecipients(campaignId, {
          filter: nextFilter,
        });
        setRecipients(data.recipients);
      } catch (e) {
        setError(e instanceof Error ? e.message : "Failed to load recipients");
      } finally {
        setRecipientsLoading(false);
      }
    },
    [],
  );

  useEffect(() => {
    if (selectedId) void loadRecipients(selectedId, filter);
  }, [selectedId, filter, loadRecipients]);

  const selected = useMemo(
    () => campaigns.find((c) => c.id === selectedId) ?? null,
    [campaigns, selectedId],
  );

  const handleRetry = useCallback(async () => {
    if (!selectedId) return;
    setRetrying(true);
    try {
      await retryWebinarCampaignFailed(selectedId);
      await loadCampaigns();
      await loadRecipients(selectedId, filter);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Retry failed");
    } finally {
      setRetrying(false);
    }
  }, [selectedId, filter, loadCampaigns, loadRecipients]);

  const handleAddByUsername = useCallback(
    async (e: FormEvent) => {
      e.preventDefault();
      if (!selectedId || adding) return;
      const username = addUsername.trim().replace(/^@+/, "");
      if (!username) {
        setAddNotice("Enter a FitFo username.");
        return;
      }
      setAdding(true);
      setAddNotice(null);
      setError(null);
      try {
        const result = await addWebinarCampaignRecipient(selectedId, {
          username,
          audience: addAudience,
        });
        setAddUsername("");
        setAddNotice(
          result.already_sent
            ? `@${username} is already on this campaign.`
            : `DM sent to @${username}.`,
        );
        setCampaigns((prev) =>
          prev.map((c) => (c.id === result.campaign.id ? result.campaign : c)),
        );
        await loadRecipients(selectedId, filter);
      } catch (err) {
        setAddNotice(
          addRecipientErrorMessage(err instanceof Error ? err.message : "Couldn't add."),
        );
      } finally {
        setAdding(false);
      }
    },
    [addAudience, addUsername, adding, filter, loadRecipients, selectedId],
  );

  if (loading) {
    return <div className="p-6 text-sm text-[#a1a1aa]">Loading outreach…</div>;
  }

  if (campaigns.length === 0) {
    return (
      <div className="p-6">
        <h2 className="text-lg font-bold text-[#f5f5f4]">Outreach</h2>
        <p className="mt-2 text-sm text-[#a1a1aa]">
          After you end a live, attendees get a thank-you DM asking for feedback.
          Campaigns show up here so you can see who replied and follow up.
        </p>
      </div>
    );
  }

  return (
    <div className="flex flex-col gap-4 p-6">
      <div>
        <h2 className="text-lg font-bold text-[#f5f5f4]">Outreach</h2>
        <p className="text-[13px] text-[#71717a]">
          Post-call DMs to people who joined — and who signed up but didn’t show.
        </p>
      </div>

      {error ? (
        <div
          className="rounded-lg px-3 py-2 text-[13px]"
          style={{ background: DASHBOARD.redBg, color: DASHBOARD.red }}
        >
          {error}
        </div>
      ) : null}

      {/* Campaign summary cards */}
      <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
        {campaigns.map((c) => (
          <button
            key={c.id}
            onClick={() => setSelectedId(c.id)}
            className="rounded-xl border p-4 text-left transition"
            style={{
              background: c.id === selectedId ? DASHBOARD.elevated : DASHBOARD.card,
              borderColor: c.id === selectedId ? DASHBOARD.accent : DASHBOARD.border,
            }}
          >
            <div className="flex items-center justify-between gap-2">
              <span className="truncate text-[14px] font-bold text-[#f5f5f4]">
                {c.webinar_title || "Webinar"}
              </span>
              <StatusPill status={c.status} />
            </div>
            <div className="mt-1 text-[11px] text-[#71717a]">
              {c.webinar_date ? new Date(c.webinar_date).toLocaleDateString() : "—"}
            </div>
            <div className="mt-3 grid grid-cols-3 gap-2 text-center">
              <Stat label="Sent" value={c.sent_count} />
              <Stat label="Joined" value={c.attended_count ?? 0} />
              <Stat label="No-show" value={c.no_show_count ?? 0} tone="blue" />
            </div>
            <div className="mt-2 grid grid-cols-3 gap-2 text-center">
              <Stat label="Interested" value={c.interested_count} tone="green" />
              <Stat label="Awaiting" value={c.awaiting_response_count} />
              <Stat label="Failed" value={c.failed_count} tone={c.failed_count ? "red" : undefined} />
            </div>
            <div className="mt-2 text-[11px] text-[#71717a]">
              Interest {pct(c.interest_rate)} · CTR {pct(c.click_through_rate)} · Conv{" "}
              {pct(c.conversion_rate)}
            </div>
          </button>
        ))}
      </div>

      {/* Recipient table */}
      {selected ? (
        <div className="rounded-xl border" style={{ borderColor: DASHBOARD.border, background: DASHBOARD.card }}>
          {selected.message_copy || selected.no_show_message_copy ? (
            <div
              className="space-y-3 border-b px-4 py-3"
              style={{ borderColor: DASHBOARD.border, background: DASHBOARD.elevated }}
            >
              {selected.message_copy ? (
                <div>
                  <div className="text-[11px] font-semibold uppercase tracking-wide text-[#71717a]">
                    Joined the call
                  </div>
                  <p className="mt-1 whitespace-pre-wrap text-[13px] leading-relaxed text-[#e4e4e7]">
                    {selected.message_copy}
                  </p>
                </div>
              ) : null}
              {selected.no_show_message_copy ? (
                <div>
                  <div className="text-[11px] font-semibold uppercase tracking-wide text-[#71717a]">
                    Signed up · didn’t join
                  </div>
                  <p className="mt-1 whitespace-pre-wrap text-[13px] leading-relaxed text-[#e4e4e7]">
                    {selected.no_show_message_copy}
                  </p>
                </div>
              ) : null}
            </div>
          ) : null}
          <div className="flex flex-wrap items-center justify-between gap-3 border-b p-3" style={{ borderColor: DASHBOARD.border }}>
            <div className="flex flex-wrap gap-1.5">
              {FILTERS.map((f) => (
                <button
                  key={f.key}
                  onClick={() => setFilter(f.key)}
                  className="rounded-full px-3 py-1 text-[12px] font-semibold"
                  style={{
                    background: filter === f.key ? DASHBOARD.accentMutedBg : DASHBOARD.grayBg,
                    color: filter === f.key ? DASHBOARD.accent : DASHBOARD.textSecondary,
                  }}
                >
                  {f.label}
                </button>
              ))}
            </div>
            {selected.failed_count > 0 ? (
              <button
                onClick={handleRetry}
                disabled={retrying}
                className="inline-flex items-center gap-1.5 rounded-[9px] px-3 py-1.5 text-[12px] font-bold disabled:opacity-60"
                style={{ background: DASHBOARD.accent, color: "#000" }}
              >
                <Send size={13} /> {retrying ? "Retrying…" : `Retry ${selected.failed_count} failed`}
              </button>
            ) : null}
          </div>

          <form
            onSubmit={(e) => void handleAddByUsername(e)}
            className="flex flex-wrap items-end gap-2 border-b px-3 py-3"
            style={{ borderColor: DASHBOARD.border, background: DASHBOARD.elevated }}
          >
            <div className="min-w-[180px] flex-1">
              <label className="mb-1 flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wide text-[#71717a]">
                <UserPlus size={12} /> Add by username
              </label>
              <div className="flex items-center gap-1.5 rounded-[9px] border px-2.5 py-1.5" style={{ borderColor: DASHBOARD.border, background: DASHBOARD.card }}>
                <span className="text-[13px] text-[#71717a]">@</span>
                <input
                  value={addUsername}
                  onChange={(e) => {
                    setAddUsername(e.target.value.replace(/^@+/, ""));
                    setAddNotice(null);
                  }}
                  placeholder="username"
                  autoCapitalize="none"
                  autoCorrect="off"
                  spellCheck={false}
                  className="w-full bg-transparent text-[13px] text-[#f5f5f4] outline-none placeholder:text-[#52525b]"
                />
              </div>
            </div>
            <div>
              <label className="mb-1 block text-[11px] font-semibold uppercase tracking-wide text-[#71717a]">
                Segment
              </label>
              <select
                value={addAudience}
                onChange={(e) =>
                  setAddAudience(e.target.value === "no_show" ? "no_show" : "attended")
                }
                className="rounded-[9px] border px-2.5 py-1.5 text-[13px] outline-none"
                style={{
                  borderColor: DASHBOARD.border,
                  background: DASHBOARD.card,
                  color: DASHBOARD.text,
                }}
              >
                <option value="attended">Joined</option>
                <option value="no_show">No-show</option>
              </select>
            </div>
            <button
              type="submit"
              disabled={adding || !addUsername.trim()}
              className="inline-flex h-[34px] items-center gap-1.5 rounded-[9px] px-3 text-[12px] font-bold disabled:opacity-50"
              style={{ background: DASHBOARD.accent, color: "#000" }}
            >
              <Plus size={14} />
              {adding ? "Sending…" : "Add & DM"}
            </button>
            {addNotice ? (
              <p className="w-full text-[12px]" style={{ color: DASHBOARD.textSecondary }}>
                {addNotice}
              </p>
            ) : null}
          </form>

          {recipientsLoading ? (
            <div className="p-6 text-sm text-[#a1a1aa]">Loading…</div>
          ) : recipients.length === 0 ? (
            <div className="p-6 text-sm text-[#71717a]">No attendees match this filter.</div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full min-w-[720px] text-left text-[13px]">
                <thead>
                  <tr className="text-[11px] uppercase tracking-wide text-[#71717a]">
                    <th className="px-3 py-2 font-semibold">Client</th>
                    <th className="px-3 py-2 font-semibold">Segment</th>
                    <th className="px-3 py-2 font-semibold">Delivery</th>
                    <th className="px-3 py-2 font-semibold">Response</th>
                    <th className="px-3 py-2 font-semibold">Clicked</th>
                    <th className="px-3 py-2 font-semibold">Converted</th>
                    <th className="px-3 py-2 font-semibold">Actions</th>
                  </tr>
                </thead>
                <tbody>
                  {recipients.map((r) => (
                    <tr key={r.id} className="border-t" style={{ borderColor: DASHBOARD.borderSubtle }}>
                      <td className="px-3 py-2">
                        <div className="flex items-center gap-2">
                          {/* eslint-disable-next-line @next/next/no-img-element */}
                          {r.client_avatar_url ? (
                            <img src={r.client_avatar_url} alt="" className="h-6 w-6 rounded-full object-cover" />
                          ) : (
                            <div className="h-6 w-6 rounded-full" style={{ background: DASHBOARD.grayBg }} />
                          )}
                          <span className="text-[#f5f5f4]">{r.client_name}</span>
                        </div>
                      </td>
                      <td className="px-3 py-2"><AudiencePill audience={r.audience} /></td>
                      <td className="px-3 py-2"><DeliveryPill status={r.delivery_status} error={r.error_details} /></td>
                      <td className="px-3 py-2"><ResponsePill status={r.response_status} at={r.responded_at} /></td>
                      <td className="px-3 py-2 text-[#a1a1aa]">{r.offer_clicked ? "✓" : "—"}</td>
                      <td className="px-3 py-2 text-[#a1a1aa]">{r.converted ? "✓" : "—"}</td>
                      <td className="px-3 py-2">
                        {r.dm_thread_id || r.coaching_client_id ? (
                          <button
                            type="button"
                            onClick={() =>
                              setDmTarget({
                                clientName: r.client_name,
                                clientAvatarUrl: r.client_avatar_url,
                                coachingClientId: r.coaching_client_id ?? null,
                                dmThreadId: r.dm_thread_id,
                                audience: r.audience,
                              })
                            }
                            className="rounded-[7px] px-2 py-1 text-[12px] font-semibold"
                            style={{ background: DASHBOARD.grayBg, color: DASHBOARD.textSecondary }}
                          >
                            Open DM
                          </button>
                        ) : (
                          <span className="text-[#52525b]">—</span>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      ) : null}

      {dmTarget ? (
        <OutreachDmModal target={dmTarget} onClose={() => setDmTarget(null)} />
      ) : null}
    </div>
  );
}

const FILTERS: { key: WebinarRecipientFilter; label: string }[] = [
  { key: "all", label: "All" },
  { key: "attended", label: "Joined" },
  { key: "no_show", label: "No-show" },
  { key: "awaiting_response", label: "Awaiting" },
  { key: "replied", label: "Replied" },
  { key: "interested", label: "Interested" },
  { key: "not_interested", label: "Not interested" },
  { key: "clicked_offer", label: "Clicked offer" },
  { key: "converted", label: "Converted" },
  { key: "failed_delivery", label: "Failed" },
];

function pct(v: number): string {
  return `${Math.round((v || 0) * 100)}%`;
}

function Stat({ label, value, tone }: { label: string; value: number; tone?: "green" | "blue" | "red" }) {
  const color =
    tone === "green" ? DASHBOARD.green : tone === "blue" ? DASHBOARD.blue : tone === "red" ? DASHBOARD.red : DASHBOARD.text;
  return (
    <div>
      <div className="text-[15px] font-bold" style={{ color }}>{value}</div>
      <div className="text-[10px] uppercase tracking-wide text-[#71717a]">{label}</div>
    </div>
  );
}

function StatusPill({ status }: { status: string }) {
  const map: Record<string, [string, string]> = {
    completed: [DASHBOARD.greenBg, DASHBOARD.green],
    sending: [DASHBOARD.blueBg, DASHBOARD.blue],
    preparing: [DASHBOARD.blueBg, DASHBOARD.blue],
    scheduled: [DASHBOARD.grayBg, DASHBOARD.textSecondary],
    partially_failed: [DASHBOARD.yellowBg, DASHBOARD.yellow],
    failed: [DASHBOARD.redBg, DASHBOARD.red],
    disabled: [DASHBOARD.grayBg, DASHBOARD.textMuted],
  };
  const [bg, color] = map[status] ?? [DASHBOARD.grayBg, DASHBOARD.textSecondary];
  return (
    <span className="rounded-full px-2 py-0.5 text-[10px] font-bold uppercase" style={{ background: bg, color }}>
      {status.replace(/_/g, " ")}
    </span>
  );
}

function AudiencePill({ audience }: { audience?: "attended" | "no_show" | string | null }) {
  const isNoShow = audience === "no_show";
  return (
    <span
      className="rounded-full px-2 py-0.5 text-[11px] font-semibold"
      style={{
        background: isNoShow ? DASHBOARD.blueBg : DASHBOARD.greenBg,
        color: isNoShow ? DASHBOARD.blue : DASHBOARD.green,
      }}
    >
      {isNoShow ? "No-show" : "Joined"}
    </span>
  );
}

function DeliveryPill({ status, error }: { status: string; error: string | null }) {
  const map: Record<string, [string, string]> = {
    sent: [DASHBOARD.greenBg, DASHBOARD.green],
    pending: [DASHBOARD.grayBg, DASHBOARD.textSecondary],
    failed: [DASHBOARD.redBg, DASHBOARD.red],
  };
  const [bg, color] = map[status] ?? [DASHBOARD.grayBg, DASHBOARD.textSecondary];
  return (
    <span title={error ?? undefined} className="rounded-full px-2 py-0.5 text-[11px] font-semibold" style={{ background: bg, color }}>
      {status}
    </span>
  );
}

function ResponsePill({ status, at }: { status: string; at: string | null }) {
  const map: Record<string, [string, string]> = {
    interested: [DASHBOARD.greenBg, DASHBOARD.green],
    not_interested: [DASHBOARD.grayBg, DASHBOARD.textSecondary],
    replied: [DASHBOARD.blueBg, DASHBOARD.blue],
    awaiting_response: [DASHBOARD.yellowBg, DASHBOARD.yellow],
  };
  const [bg, color] = map[status] ?? [DASHBOARD.grayBg, DASHBOARD.textSecondary];
  return (
    <span title={at ?? undefined} className="rounded-full px-2 py-0.5 text-[11px] font-semibold" style={{ background: bg, color }}>
      {status.replace(/_/g, " ")}
    </span>
  );
}
