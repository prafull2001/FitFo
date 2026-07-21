"use client";

import { useCallback, useEffect, useMemo, useState, type FormEvent } from "react";
import { Check, Copy, Link2, Plus, Send, UserPlus } from "lucide-react";

import {
  addWebinarCampaignRecipient,
  blastWebinarCampaignMessage,
  fetchWebinarCampaigns,
  fetchWebinarCampaignRecipients,
  listDiscountLinks,
  retryWebinarCampaignFailed,
  updateWebinarCampaignMessages,
  type CoachDiscountLink,
  type WebinarCampaignSummary,
  type WebinarRecipient,
  type WebinarRecipientFilter,
} from "@/lib/coachingApi";
import { canLaunchSms, launchSmsHref } from "@/lib/coaching2on1Launch";
import { SITE_URL } from "@/lib/siteUrls";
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

function coachFirstName(name: string | null | undefined): string {
  return (name || "").trim().split(/\s+/)[0] || "your coach";
}

/** Swap hard-coded storefront / Jesse links for this coach's offer URL. */
function applyOfferToTemplate(
  text: string,
  opts: { url: string; coachName: string },
): string {
  const url = opts.url.trim();
  const label = coachFirstName(opts.coachName);
  let out = (text || "").trim();
  if (!out) {
    return (
      `hey {name},\n\n` +
      `join ${label}'s community on FitFo:\n\n` +
      `${url}\n\n` +
      `only 1 dollar`
    );
  }
  out = out.replace(
    /https?:\/\/(?:www\.)?fitfo\.app\/[^\s]+/gi,
    url,
  );
  out = out.replace(/\{discount_url\}|\{link\}/gi, url);
  out = out.replace(/join\s+[^'\n]+'s community/gi, `join ${label}'s community`);
  if (!out.includes(url) && !/fitfo\.app\//i.test(out)) {
    out = `${out.replace(/\s+$/, "")}\n\n${url}`;
  }
  return out;
}

function defaultJoinTemplate(coachName: string, url: string): string {
  const label = coachFirstName(coachName);
  const link = url.trim() || "{discount_url}";
  return (
    `hey {name},\n\n` +
    `join ${label}'s community on FitFo:\n\n` +
    `${link}\n\n` +
    `only 1 dollar`
  );
}

/**
 * Outreach — where coaches review structured campaign responses
 * (who's interested, awaiting, declined, clicked, converted, or failed) without
 * reading every DM thread. Separate from normal DM conversations.
 */
export function WebinarFollowupsPanel({
  coachName = "",
  coachHandle = "",
}: {
  coachName?: string;
  coachHandle?: string;
} = {}) {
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
  const [discountLinks, setDiscountLinks] = useState<CoachDiscountLink[]>([]);
  const [copiedLinkId, setCopiedLinkId] = useState<string | null>(null);
  const [massOpen, setMassOpen] = useState(false);
  const [massDraft, setMassDraft] = useState("");
  const [massSending, setMassSending] = useState(false);
  const [massNotice, setMassNotice] = useState<string | null>(null);
  const [draftJoined, setDraftJoined] = useState("");
  const [draftNoShow, setDraftNoShow] = useState("");
  const [savingCopy, setSavingCopy] = useState(false);
  const [copyNotice, setCopyNotice] = useState<string | null>(null);
  const [selectedLinkId, setSelectedLinkId] = useState<string | null>(null);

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

  useEffect(() => {
    void listDiscountLinks()
      .then((res) => setDiscountLinks((res.items ?? []).filter((l) => l.active && l.url)))
      .catch(() => setDiscountLinks([]));
  }, []);

  const loadRecipients = useCallback(
    async (campaignId: string, nextFilter: WebinarRecipientFilter) => {
      setRecipientsLoading(true);
      try {
        const data = await fetchWebinarCampaignRecipients(campaignId, {
          filter: nextFilter,
          limit: 200,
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

  /** Interested / replied / declined first, then awaiting — newest response on top. */
  const sortedRecipients = useMemo(() => {
    const rank = (status: WebinarRecipient["response_status"]): number => {
      switch (status) {
        case "interested":
          return 0;
        case "replied":
          return 1;
        case "not_interested":
          return 2;
        case "awaiting_response":
        default:
          return 3;
      }
    };
    return [...recipients].sort((a, b) => {
      const byStatus = rank(a.response_status) - rank(b.response_status);
      if (byStatus !== 0) return byStatus;
      const aAt = a.responded_at || a.offer_clicked_at || "";
      const bAt = b.responded_at || b.offer_clicked_at || "";
      if (aAt || bAt) return bAt.localeCompare(aAt);
      return a.client_name.localeCompare(b.client_name);
    });
  }, [recipients]);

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

  const preferredDiscount = useMemo(() => {
    if (selectedLinkId) {
      const picked = discountLinks.find((l) => l.id === selectedLinkId);
      if (picked?.url?.trim()) return picked;
    }
    const active = discountLinks.filter((l) => l.active && (l.url || "").trim());
    if (active.length === 0) return null;
    const intro = active.find((l) => (l.intro_price_cents ?? 0) >= 100);
    if (intro) return intro;
    const week1 = active.find((l) => l.code.toUpperCase() === "WEEK1");
    if (week1) return week1;
    return active[0] ?? null;
  }, [discountLinks, selectedLinkId]);

  const storefrontUrl = useMemo(() => {
    const handle = coachHandle.trim().replace(/^@/, "").toLowerCase();
    const origin = SITE_URL.replace(/\/$/, "");
    return handle ? `${origin}/${handle}` : origin;
  }, [coachHandle]);

  const fallbackOfferUrl = preferredDiscount?.url?.trim() || storefrontUrl;

  useEffect(() => {
    if (!selected) {
      setDraftJoined("");
      setDraftNoShow("");
      return;
    }
    setDraftJoined(selected.message_copy?.trim() || "");
    setDraftNoShow(selected.no_show_message_copy?.trim() || "");
    setCopyNotice(null);
  }, [selected?.id, selected?.message_copy, selected?.no_show_message_copy]);

  const copyDirty = useMemo(() => {
    if (!selected) return false;
    return (
      draftJoined.trim() !== (selected.message_copy || "").trim() ||
      draftNoShow.trim() !== (selected.no_show_message_copy || "").trim()
    );
  }, [draftJoined, draftNoShow, selected]);

  const applyOfferLink = useCallback(
    (link: CoachDiscountLink) => {
      const url = link.url?.trim();
      if (!url) return;
      setSelectedLinkId(link.id);
      setDraftJoined((prev) =>
        applyOfferToTemplate(prev || defaultJoinTemplate(coachName, url), {
          url,
          coachName,
        }),
      );
      setDraftNoShow((prev) =>
        applyOfferToTemplate(prev || defaultJoinTemplate(coachName, url), {
          url,
          coachName,
        }),
      );
      setCopyNotice(`Using ${link.code} · save to keep`);
      setMassDraft((prev) => {
        if (!massOpen) return prev;
        return applyOfferToTemplate(prev, { url, coachName });
      });
    },
    [coachName, massOpen],
  );

  const saveCopy = useCallback(async () => {
    if (!selectedId || savingCopy) return;
    setSavingCopy(true);
    setError(null);
    try {
      const updated = await updateWebinarCampaignMessages(selectedId, {
        message_copy: draftJoined.trim() || null,
        no_show_message_copy: draftNoShow.trim() || null,
      });
      setCampaigns((prev) =>
        prev.map((c) => (c.id === updated.id ? { ...c, ...updated } : c)),
      );
      setCopyNotice("Saved");
      window.setTimeout(() => setCopyNotice(null), 2000);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not save templates");
    } finally {
      setSavingCopy(false);
    }
  }, [draftJoined, draftNoShow, savingCopy, selectedId]);

  const openMassDm = useCallback(() => {
    if (!selected) return;
    const defaultLink = preferredDiscount?.url?.trim() || fallbackOfferUrl;
    const base =
      (filter === "no_show" ? draftNoShow : draftJoined)?.trim() ||
      defaultJoinTemplate(coachName, defaultLink);
    const withLink =
      defaultLink && !base.includes(defaultLink) && !base.includes("?discount=")
        ? applyOfferToTemplate(base, { url: defaultLink, coachName })
        : base;
    setMassDraft(withLink);
    setMassNotice(null);
    setMassOpen(true);
  }, [
    coachName,
    draftJoined,
    draftNoShow,
    fallbackOfferUrl,
    filter,
    preferredDiscount,
    selected,
  ]);

  const insertDiscountUrl = useCallback(
    (link: CoachDiscountLink) => {
      applyOfferLink(link);
      if (!massOpen) setMassOpen(true);
    },
    [applyOfferLink, massOpen],
  );

  const copyDiscountUrl = useCallback(async (link: CoachDiscountLink) => {
    const url = link.url?.trim();
    if (!url || !navigator.clipboard) return;
    try {
      await navigator.clipboard.writeText(url);
      setCopiedLinkId(link.id);
      window.setTimeout(() => setCopiedLinkId(null), 1500);
    } catch {
      /* ignore */
    }
  }, []);

  const handleMassSend = useCallback(async () => {
    if (!selectedId || massSending) return;
    const message = massDraft.trim();
    if (!message) {
      setMassNotice("Write a message first.");
      return;
    }
    const count = recipients.length;
    if (count === 0) {
      setMassNotice("No one matches this filter.");
      return;
    }
    const filterLabel =
      FILTERS.find((f) => f.key === filter)?.label ?? filter;
    if (
      !window.confirm(
        `Send this DM to ${count} people in “${filterLabel}”?`,
      )
    ) {
      return;
    }
    setMassSending(true);
    setMassNotice(null);
    setError(null);
    try {
      const result = await blastWebinarCampaignMessage(selectedId, {
        message,
        filter,
      });
      setMassNotice(
        `Sent ${result.sent}${result.failed ? ` · ${result.failed} failed` : ""}${
          result.skipped ? ` · ${result.skipped} skipped` : ""
        }.`,
      );
      setMassOpen(false);
    } catch (e) {
      setMassNotice(
        e instanceof Error ? e.message : "Couldn't send mass DM.",
      );
    } finally {
      setMassSending(false);
    }
  }, [filter, massDraft, massSending, recipients.length, selectedId]);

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
          <div
            className="space-y-3 border-b px-4 py-3"
            style={{ borderColor: DASHBOARD.border, background: DASHBOARD.elevated }}
          >
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <div className="text-[12px] font-semibold text-[#f5f5f4]">
                  DM templates
                </div>
                <p className="text-[11px] text-[#71717a]">
                  Tap a discount below to switch the offer link to your page
                  {coachHandle ? ` (fitfo.app/${coachHandle.replace(/^@/, "")})` : ""}.
                  {" "}Token: {"{name}"}
                </p>
              </div>
              <div className="flex items-center gap-2">
                {copyNotice ? (
                  <span className="text-[12px]" style={{ color: DASHBOARD.green }}>
                    {copyNotice}
                  </span>
                ) : null}
                <button
                  type="button"
                  onClick={() => void saveCopy()}
                  disabled={savingCopy || !copyDirty}
                  className="rounded-[9px] px-3 py-1.5 text-[12px] font-bold disabled:opacity-50"
                  style={{ background: DASHBOARD.accent, color: "#000" }}
                >
                  {savingCopy ? "Saving…" : "Save templates"}
                </button>
              </div>
            </div>
            <div>
              <div className="text-[11px] font-semibold uppercase tracking-wide text-[#71717a]">
                Joined the call
              </div>
              <textarea
                value={draftJoined}
                onChange={(e) => setDraftJoined(e.target.value)}
                rows={5}
                placeholder={defaultJoinTemplate(coachName, fallbackOfferUrl)}
                className="mt-1 w-full resize-y rounded-lg border bg-transparent px-3 py-2 text-[13px] leading-relaxed text-[#e4e4e7] outline-none"
                style={{ borderColor: DASHBOARD.border }}
              />
            </div>
            <div>
              <div className="text-[11px] font-semibold uppercase tracking-wide text-[#71717a]">
                Signed up · didn’t join
              </div>
              <textarea
                value={draftNoShow}
                onChange={(e) => setDraftNoShow(e.target.value)}
                rows={5}
                placeholder={defaultJoinTemplate(coachName, fallbackOfferUrl)}
                className="mt-1 w-full resize-y rounded-lg border bg-transparent px-3 py-2 text-[13px] leading-relaxed text-[#e4e4e7] outline-none"
                style={{ borderColor: DASHBOARD.border }}
              />
            </div>
          </div>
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
            <div className="flex flex-wrap items-center gap-2">
              {selected.failed_count > 0 ? (
                <button
                  onClick={handleRetry}
                  disabled={retrying}
                  className="inline-flex items-center gap-1.5 rounded-[9px] px-3 py-1.5 text-[12px] font-bold disabled:opacity-60"
                  style={{ background: DASHBOARD.grayBg, color: DASHBOARD.textSecondary }}
                >
                  <Send size={13} /> {retrying ? "Retrying…" : `Retry ${selected.failed_count} failed`}
                </button>
              ) : null}
              <button
                type="button"
                onClick={openMassDm}
                disabled={recipientsLoading || recipients.length === 0}
                className="inline-flex items-center gap-1.5 rounded-[9px] px-3 py-1.5 text-[12px] font-bold disabled:opacity-50"
                style={{ background: DASHBOARD.accent, color: "#000" }}
              >
                <Send size={13} />
                Mass DM{recipients.length > 0 ? ` (${recipients.length})` : ""}
              </button>
            </div>
          </div>

          <div
            className="flex flex-wrap items-center gap-2 border-b px-3 py-3"
            style={{ borderColor: DASHBOARD.border, background: DASHBOARD.elevated }}
          >
            <span className="inline-flex items-center gap-1 text-[11px] font-semibold uppercase tracking-wide text-[#71717a]">
              <Link2 size={12} /> Offer link
            </span>
            {coachHandle.trim() ? (
              <button
                type="button"
                onClick={() => {
                  const url = storefrontUrl;
                  setSelectedLinkId("__storefront__");
                  setDraftJoined((prev) =>
                    applyOfferToTemplate(prev || defaultJoinTemplate(coachName, url), {
                      url,
                      coachName,
                    }),
                  );
                  setDraftNoShow((prev) =>
                    applyOfferToTemplate(prev || defaultJoinTemplate(coachName, url), {
                      url,
                      coachName,
                    }),
                  );
                  setCopyNotice("Using your page · save to keep");
                }}
                className="rounded-full border px-2.5 py-1 text-[12px] font-semibold"
                style={{
                  borderColor:
                    selectedLinkId === "__storefront__" ? DASHBOARD.accent : DASHBOARD.border,
                  background:
                    selectedLinkId === "__storefront__" ? DASHBOARD.accent : DASHBOARD.card,
                  color: selectedLinkId === "__storefront__" ? "#000" : DASHBOARD.accent,
                }}
                title={storefrontUrl}
              >
                My page
              </button>
            ) : null}
            {[...discountLinks]
              .sort((a, b) => {
                const score = (l: CoachDiscountLink) =>
                  (l.intro_price_cents ?? 0) >= 100 || l.code.toUpperCase() === "WEEK1"
                    ? 0
                    : 1;
                return score(a) - score(b);
              })
              .map((link) => {
                const isPreferred = preferredDiscount?.id === link.id;
                return (
                  <div
                    key={link.id}
                    className="inline-flex items-center gap-1 rounded-full border px-2 py-1"
                    style={{
                      borderColor: isPreferred ? DASHBOARD.accent : DASHBOARD.border,
                      background: isPreferred ? DASHBOARD.accent : DASHBOARD.card,
                    }}
                  >
                    <button
                      type="button"
                      onClick={() => insertDiscountUrl(link)}
                      className="text-[12px] font-semibold"
                      style={{ color: isPreferred ? "#000" : DASHBOARD.accent }}
                      title={`Use ${link.url ?? link.code} in templates`}
                    >
                      {link.code}
                    </button>
                    <button
                      type="button"
                      onClick={() => void copyDiscountUrl(link)}
                      className="rounded p-0.5"
                      style={{ color: isPreferred ? "rgba(0,0,0,0.65)" : "#71717a" }}
                      title="Copy link"
                    >
                      {copiedLinkId === link.id ? (
                        <Check size={12} style={{ color: isPreferred ? "#000" : DASHBOARD.green }} />
                      ) : (
                        <Copy size={12} />
                      )}
                    </button>
                  </div>
                );
              })}
            <span className="text-[11px] text-[#52525b]">
              Tap My page or a discount to switch the offer URL · then Save templates
            </span>
          </div>

          {massOpen ? (
            <div
              className="space-y-2 border-b px-3 py-3"
              style={{ borderColor: DASHBOARD.border, background: DASHBOARD.elevated }}
            >
              <div className="flex items-center justify-between gap-2">
                <div className="text-[12px] font-semibold text-[#f5f5f4]">
                  Mass DM · {FILTERS.find((f) => f.key === filter)?.label ?? "All"} (
                  {recipients.length})
                </div>
                <button
                  type="button"
                  onClick={() => setMassOpen(false)}
                  className="text-[12px] text-[#71717a]"
                >
                  Cancel
                </button>
              </div>
              <textarea
                value={massDraft}
                onChange={(e) => setMassDraft(e.target.value)}
                rows={5}
                placeholder="hey {name}, …"
                className="w-full resize-y rounded-[9px] border px-3 py-2 text-[13px] leading-relaxed outline-none"
                style={{
                  borderColor: DASHBOARD.border,
                  background: DASHBOARD.card,
                  color: DASHBOARD.text,
                }}
              />
              <div className="flex flex-wrap items-center gap-2">
                {discountLinks.map((link) => (
                  <button
                    key={`mass-${link.id}`}
                    type="button"
                    onClick={() => insertDiscountUrl(link.url || "")}
                    className="rounded-full px-2.5 py-1 text-[11px] font-semibold"
                    style={{ background: DASHBOARD.accentMutedBg, color: DASHBOARD.accent }}
                  >
                    + {link.code}
                  </button>
                ))}
                <button
                  type="button"
                  onClick={() => void handleMassSend()}
                  disabled={massSending || !massDraft.trim() || recipients.length === 0}
                  className="ml-auto inline-flex items-center gap-1.5 rounded-[9px] px-3 py-1.5 text-[12px] font-bold disabled:opacity-50"
                  style={{ background: DASHBOARD.accent, color: "#000" }}
                >
                  <Send size={13} />
                  {massSending
                    ? "Sending…"
                    : `Send to ${recipients.length}`}
                </button>
              </div>
              <p className="text-[11px] text-[#71717a]">
                Use {"{name}"} for first name. Confirm once — sends to everyone in this filter.
              </p>
            </div>
          ) : null}

          {massNotice ? (
            <div
              className="border-b px-3 py-2 text-[12px]"
              style={{ borderColor: DASHBOARD.border, color: DASHBOARD.textSecondary }}
            >
              {massNotice}
            </div>
          ) : null}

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
                  {sortedRecipients.map((r) => (
                    <tr key={r.id} className="border-t" style={{ borderColor: DASHBOARD.borderSubtle }}>
                      <td className="px-3 py-2">
                        <div className="flex items-center gap-2">
                          {/* eslint-disable-next-line @next/next/no-img-element */}
                          {r.client_avatar_url ? (
                            <img src={r.client_avatar_url} alt="" className="h-6 w-6 rounded-full object-cover" />
                          ) : (
                            <div className="h-6 w-6 rounded-full" style={{ background: DASHBOARD.grayBg }} />
                          )}
                          <div className="min-w-0">
                            <span className="block truncate text-[#f5f5f4]">{r.client_name}</span>
                            {r.client_phone ? (
                              <span className="block truncate text-[11px] text-[#71717a]">
                                {r.client_phone}
                              </span>
                            ) : null}
                          </div>
                        </div>
                      </td>
                      <td className="px-3 py-2"><AudiencePill audience={r.audience} /></td>
                      <td className="px-3 py-2"><DeliveryPill status={r.delivery_status} error={r.error_details} /></td>
                      <td className="px-3 py-2"><ResponsePill status={r.response_status} at={r.responded_at} /></td>
                      <td className="px-3 py-2 text-[#a1a1aa]">{r.offer_clicked ? "✓" : "—"}</td>
                      <td className="px-3 py-2 text-[#a1a1aa]">{r.converted ? "✓" : "—"}</td>
                      <td className="px-3 py-2">
                        <RecipientActions
                          recipient={r}
                          discountUrl={preferredDiscount?.url ?? null}
                          onOpenDm={() =>
                            setDmTarget({
                              clientName: r.client_name,
                              clientAvatarUrl: r.client_avatar_url,
                              coachingClientId: r.coaching_client_id ?? null,
                              dmThreadId: r.dm_thread_id,
                              audience: r.audience,
                            })
                          }
                        />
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

function outreachSmsBody(
  recipient: WebinarRecipient,
  discountUrl?: string | null,
): string {
  const first =
    (recipient.client_name || "").trim().split(/\s+/)[0]?.toLowerCase() || "there";
  const link = (discountUrl || "").trim();
  if (link) {
    if (recipient.audience === "no_show") {
      return (
        `hey ${first},\n\n` +
        `saw you signed up but didn't join — you can still watch the replay. ` +
        `join here:\n\n${link}\n\nonly 1 dollar`
      );
    }
    return (
      `hey ${first},\n\n` +
      `thanks for hopping on the live. join the community here:\n\n${link}\n\nonly 1 dollar`
    );
  }
  if (recipient.audience === "no_show") {
    return `Hey ${first}, missed you on the live — want me to send the replay / next steps?`;
  }
  return `Hey ${first}, thanks for hopping on the live — any questions I can help with?`;
}

function RecipientActions({
  recipient,
  discountUrl,
  onOpenDm,
}: {
  recipient: WebinarRecipient;
  discountUrl?: string | null;
  onOpenDm: () => void;
}) {
  const canDm = Boolean(recipient.dm_thread_id || recipient.coaching_client_id);
  const smsBody = outreachSmsBody(recipient, discountUrl);
  const smsHref = canLaunchSms(recipient.client_phone)
    ? launchSmsHref(recipient.client_phone, recipient.client_name, smsBody)
    : null;

  if (!canDm && !smsHref) {
    return <span className="text-[#52525b]">—</span>;
  }

  return (
    <div className="flex flex-wrap items-center gap-1.5">
      {canDm ? (
        <button
          type="button"
          onClick={onOpenDm}
          className="rounded-[7px] px-2 py-1 text-[12px] font-semibold"
          style={{ background: DASHBOARD.grayBg, color: DASHBOARD.textSecondary }}
        >
          Open DM
        </button>
      ) : null}
      {smsHref ? (
        <a
          href={smsHref}
          onClick={() => {
            void navigator.clipboard.writeText(smsBody).catch(() => undefined);
          }}
          className="rounded-[7px] px-2 py-1 text-[12px] font-semibold transition hover:opacity-90"
          style={{ background: "rgba(255,90,20,0.14)", color: DASHBOARD.accentSoft }}
        >
          Text
        </a>
      ) : null}
    </div>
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
