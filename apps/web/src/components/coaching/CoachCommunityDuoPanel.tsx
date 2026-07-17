"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { Check, Clock, Search, UserPlus, Users, X } from "lucide-react";

import {
  acceptCommunityInvite,
  declineCommunityInvite,
  fetchMyCommunityInvites,
  fetchMyStorefrontDuo,
  fetchPartnerPickCoaches,
  fetchPublicCoaches,
  leaveCommunityMembership,
  saveMyStorefrontDuo,
  type CommunityInvite,
  type CommunityMembership,
  type DuoCoachConfig,
  type PublicCoachListItem,
  type StorefrontDuoConfig,
} from "@/lib/coachingApi";

export interface DuoPanelCoach {
  id: string;
  name?: string | null;
  brand_name?: string | null;
  handle?: string | null;
  photo_url?: string | null;
}

function snapshotFromRoster(c: PublicCoachListItem): DuoCoachConfig {
  return {
    name: c.brand_name || c.name || c.handle || "Coach",
    photoUrl: c.avatar_url || undefined,
    specialty: c.specialty || undefined,
    coachId: c.id,
  };
}

function CommunityToggle({
  pressed,
  onToggle,
  disabled = false,
  label,
}: {
  pressed: boolean;
  onToggle: () => void;
  disabled?: boolean;
  label: string;
}) {
  return (
    <button
      type="button"
      onClick={onToggle}
      disabled={disabled}
      aria-pressed={pressed}
      aria-label={label}
      title={label}
      className={`relative h-7 w-12 shrink-0 rounded-full transition disabled:opacity-50 ${
        pressed ? "bg-primary" : "border border-border-soft bg-surface-muted"
      }`}
    >
      <span
        className={`absolute top-1 h-5 w-5 rounded-full bg-white shadow transition-all ${
          pressed ? "left-6" : "left-1"
        }`}
      />
    </button>
  );
}

/**
 * Coach-facing builder for the storefront 2-on-1 / community page. The coach
 * picks one or more other coaches to run a joint community with — shown together
 * on one plan. An "equal" community also pools presale leads and (server-side)
 * spins up a single shared in-app community for everyone in it.
 */
export function CoachCommunityDuoPanel({
  coach,
  embedded = false,
}: {
  coach: DuoPanelCoach;
  embedded?: boolean;
}) {
  const [roster, setRoster] = useState<PublicCoachListItem[]>([]);
  const [enabled, setEnabled] = useState(false);
  const [layout, setLayout] = useState<"equal" | "lead">("equal");
  const [tagline, setTagline] = useState("");
  const [partners, setPartners] = useState<DuoCoachConfig[]>([]);
  const [query, setQuery] = useState("");
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);
  /** A duo config exists server-side — turning it off still needs a save. */
  const [hadSavedDuo, setHadSavedDuo] = useState(false);
  const [partnerOf, setPartnerOf] = useState<CommunityMembership | null>(null);
  const [invites, setInvites] = useState<CommunityInvite[]>([]);
  const [inviteBusy, setInviteBusy] = useState<string | null>(null);
  const [membershipBusy, setMembershipBusy] = useState(false);
  /** After leaving a partner community, open the builder for their own page. */
  const [startOwnPageAfterLeave, setStartOwnPageAfterLeave] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const [mine, myInvites, partnerPick] = await Promise.all([
        fetchMyStorefrontDuo(),
        fetchMyCommunityInvites(),
        fetchPartnerPickCoaches().catch(() => [] as PublicCoachListItem[]),
      ]);
      // Prefer /me/duo.partner_candidates (includes test + duo partners). Fall
      // back to /me/partner-coaches, then Discover public list on older APIs.
      const fromDuo = mine.partnerCandidates ?? [];
      let nextRoster =
        fromDuo.length > 0
          ? fromDuo
          : partnerPick.length > 0
            ? partnerPick
            : [];
      if (nextRoster.length === 0) {
        nextRoster = (await fetchPublicCoaches().catch(() => [])).filter(
          (c) => c.id !== coach.id,
        );
      }
      setRoster(nextRoster);
      setInvites(myInvites.filter((i) => i.owner_id !== coach.id));
      setPartnerOf(mine.partnerOf ?? null);
      const duo = mine.duo;
      setHadSavedDuo(Boolean(duo));
      if (duo) {
        setStartOwnPageAfterLeave(false);
        setEnabled(duo.enabled !== false);
        setLayout(duo.layout === "lead" ? "lead" : "equal");
        setTagline(duo.tagline ?? "");
        setPartners((duo.coaches ?? []).filter((c) => c.coachId !== coach.id));
      } else if (startOwnPageAfterLeave) {
        setEnabled(true);
        setPartners([]);
        setTagline("");
      } else {
        setEnabled(false);
        setPartners([]);
      }
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not load coaches.");
    } finally {
      setLoading(false);
    }
  }, [coach.id, startOwnPageAfterLeave]);

  const leavePartnerCommunity = useCallback(
    async (opts?: { startOwnPage?: boolean }) => {
      const ownerId = partnerOf?.owner_id;
      if (!ownerId || membershipBusy) return;
      const ownerLabel =
        partnerOf?.owner_name || partnerOf?.owner_handle || "this coach";
      const message = opts?.startOwnPage
        ? `Leave ${ownerLabel}'s community and set up your own community page?`
        : `Leave ${ownerLabel}'s community? You'll be removed from the shared page.`;
      if (!window.confirm(message)) return;

      setMembershipBusy(true);
      setError(null);
      try {
        await leaveCommunityMembership(ownerId);
        if (opts?.startOwnPage) {
          setStartOwnPageAfterLeave(true);
          setEnabled(true);
          setPartners([]);
          setTagline("");
          setLayout("equal");
        } else {
          setStartOwnPageAfterLeave(false);
        }
        await load();
      } catch (e) {
        setError(e instanceof Error ? e.message : "Could not leave community.");
      } finally {
        setMembershipBusy(false);
      }
    },
    [load, membershipBusy, partnerOf],
  );

  const respondToInvite = useCallback(
    async (ownerId: string, accept: boolean) => {
      if (inviteBusy) return;
      setInviteBusy(ownerId);
      setError(null);
      try {
        if (accept) {
          await acceptCommunityInvite(ownerId);
        } else {
          await declineCommunityInvite(ownerId);
        }
        await load();
      } catch (e) {
        setError(e instanceof Error ? e.message : "Could not update invite.");
      } finally {
        setInviteBusy(null);
      }
    },
    [inviteBusy, load],
  );

  useEffect(() => {
    void load();
  }, [load]);

  const selectedIds = useMemo(
    () => new Set(partners.map((p) => p.coachId).filter(Boolean)),
    [partners],
  );

  const rosterById = useMemo(() => {
    const map = new Map<string, PublicCoachListItem>();
    for (const c of roster) map.set(c.id, c);
    return map;
  }, [roster]);

  const togglePartner = (c: PublicCoachListItem) => {
    setSaved(false);
    setPartners((prev) =>
      selectedIds.has(c.id)
        ? prev.filter((p) => p.coachId !== c.id)
        : [...prev, snapshotFromRoster(c)],
    );
  };

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    // Coaches already in the community are pinned to the top in their own
    // section, so the picker below only lists ones you can still add.
    return roster.filter((c) => {
      if (selectedIds.has(c.id)) return false;
      if (!q) return true;
      return (
        (c.brand_name || "").toLowerCase().includes(q) ||
        (c.name || "").toLowerCase().includes(q) ||
        (c.handle || "").toLowerCase().includes(q)
      );
    });
  }, [roster, query, selectedIds]);

  const ownerSnapshot: DuoCoachConfig = {
    name: coach.brand_name || coach.name || coach.handle || "Coach",
    photoUrl: coach.photo_url || undefined,
    coachId: coach.id,
  };

  const canSave = !enabled || partners.length >= 1;

  const save = async () => {
    if (busy || !canSave) return;
    setBusy(true);
    setError(null);
    setSaved(false);
    try {
      const coaches =
        layout === "equal" ? [ownerSnapshot, ...partners] : [...partners];
      const config: StorefrontDuoConfig = {
        enabled,
        layout,
        tagline: tagline.trim() || null,
        coaches,
      };
      const savedDuo = await saveMyStorefrontDuo(config);
      setPartners(
        (savedDuo.coaches ?? []).filter((c) => c.coachId && c.coachId !== coach.id),
      );
      setHadSavedDuo(true);
      setSaved(true);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not save.");
    } finally {
      setBusy(false);
    }
  };

  const ownerFirst = (coach.brand_name || coach.name || "Coach").split(/\s+/)[0];
  const acceptedPartners = partners.filter(
    (p) => p.status === "accepted" || (!p.coachId && !p.status),
  );
  const pendingPartners = partners.filter((p) => p.status === "pending" || (!p.status && p.coachId));
  const previewNames = [
    ownerFirst,
    ...acceptedPartners.map((p) => p.name.split(/\s+/)[0]),
  ];
  const previewName =
    previewNames.length <= 2
      ? previewNames.join(" & ")
      : `${previewNames.slice(0, -1).join(", ")} & ${previewNames[previewNames.length - 1]}`;

  const sectionCls = embedded
    ? "rounded-2xl border border-border-soft bg-surface px-6 py-5"
    : "rounded-2xl border border-border-soft bg-surface p-6";

  const coachPicker = (
    <div>
      <p className="text-xs font-medium text-text-secondary">
        {partners.length ? "Add a co-coach" : "Pick a co-coach"}
      </p>
      <div className="mt-2 flex items-center gap-2 rounded-xl border border-border-soft bg-surface-muted px-3">
        <Search size={14} className="text-text-muted" />
        <input
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder="Search coaches…"
          className="w-full bg-transparent py-2.5 text-sm text-text-primary outline-none placeholder:text-text-muted"
        />
      </div>

      {loading ? (
        <p className="mt-3 text-sm text-text-muted">Loading coaches…</p>
      ) : filtered.length === 0 ? (
        <p className="mt-3 text-sm text-text-muted">
          {partners.length ? "No more coaches to add." : "No other coaches found."}
        </p>
      ) : (
        <div className="mt-2 max-h-72 space-y-1.5 overflow-y-auto pr-1">
          {filtered.map((c) => (
            <button
              key={c.id}
              type="button"
              onClick={() => togglePartner(c)}
              className="flex w-full items-center gap-3 rounded-xl border border-border-soft bg-surface-muted p-2.5 text-left transition hover:border-border"
            >
              <span className="relative h-10 w-10 shrink-0 overflow-hidden rounded-full bg-surface ring-1 ring-border-soft">
                {c.avatar_url ? (
                  // eslint-disable-next-line @next/next/no-img-element
                  <img
                    src={c.avatar_url}
                    alt={c.brand_name || c.name || ""}
                    className="h-full w-full object-cover"
                    referrerPolicy="no-referrer"
                  />
                ) : (
                  <span className="flex h-full w-full items-center justify-center text-sm font-bold text-text-muted">
                    {(c.brand_name || c.name || "?").charAt(0).toUpperCase()}
                  </span>
                )}
              </span>
              <span className="min-w-0 flex-1">
                <span className="flex items-center gap-1.5">
                  <span className="block truncate text-sm font-semibold text-text-primary">
                    {c.brand_name || c.name}
                  </span>
                  {c.listed_in_discover === false ? (
                    <span className="shrink-0 rounded border border-amber-500/30 bg-amber-500/10 px-1 py-0.5 text-[9px] font-semibold uppercase tracking-wide text-amber-300">
                      Test
                    </span>
                  ) : null}
                </span>
                <span className="block truncate text-xs text-text-muted">
                  {c.handle ? `@${c.handle}` : c.specialty || ""}
                </span>
              </span>
              <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full border border-border-soft text-text-muted">
                <UserPlus size={13} />
              </span>
            </button>
          ))}
        </div>
      )}
    </div>
  );

  const partnersList =
    partners.length > 0 ? (
      <div>
        <p className="text-xs font-medium text-text-secondary">
          In this community · {partners.length}
        </p>
        <div className="mt-2 space-y-1.5">
          {partners.map((p) => {
            const r = p.coachId ? rosterById.get(p.coachId) : undefined;
            const avatar = r?.avatar_url || p.photoUrl;
            const handle = r?.handle || p.handle;
            return (
              <div
                key={p.coachId || p.name}
                className="flex items-center gap-3 rounded-xl border border-border-soft bg-surface-muted p-2.5"
              >
                <span className="relative h-9 w-9 shrink-0 overflow-hidden rounded-full bg-surface ring-1 ring-border-soft">
                  {avatar ? (
                    // eslint-disable-next-line @next/next/no-img-element
                    <img
                      src={avatar}
                      alt={p.name}
                      className="h-full w-full object-cover"
                      referrerPolicy="no-referrer"
                    />
                  ) : (
                    <span className="flex h-full w-full items-center justify-center text-sm font-bold text-text-muted">
                      {p.name.charAt(0).toUpperCase()}
                    </span>
                  )}
                </span>
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-sm font-semibold text-text-primary">
                    {p.name}
                  </span>
                  {handle ? (
                    <span className="block truncate text-xs text-text-muted">
                      @{handle.replace(/^@/, "")}
                    </span>
                  ) : null}
                </span>
                <PartnerStatusBadge status={p.status} />
                <button
                  type="button"
                  onClick={() => {
                    setSaved(false);
                    setPartners((prev) => prev.filter((x) => x.coachId !== p.coachId));
                  }}
                  aria-label={`Remove ${p.name}`}
                  className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full text-text-muted transition hover:bg-white/5 hover:text-text-primary"
                >
                  <X size={15} />
                </button>
              </div>
            );
          })}
        </div>
      </div>
    ) : null;

  const hasPendingInvites = invites.length > 0;
  const partnerOfName =
    partnerOf?.owner_name || partnerOf?.owner_handle || null;
  const showPartnerOf = Boolean(partnerOf) && !hasPendingInvites && !startOwnPageAfterLeave;

  const invitesBlock =
    invites.length > 0 ? (
      <section className="rounded-2xl border border-primary/30 bg-primary/6 p-6">
        <h2 className="flex items-center gap-2 text-lg font-bold text-text-primary">
          <UserPlus size={17} className="text-primary" />
          Community {invites.length === 1 ? "invite" : "invites"}
        </h2>
        <p className="mt-0.5 text-sm text-text-muted">
          You&apos;ve been invited to co-coach a community. Accept to appear on
          the shared page.
        </p>
        <div className="mt-4 space-y-2.5">
          {invites.map((inv) => (
            <div
              key={inv.owner_id}
              className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-border-soft bg-surface p-3.5"
            >
              <div className="min-w-0">
                <p className="truncate text-sm font-semibold text-text-primary">
                  {inv.community_name || inv.owner_name || "Community"}
                </p>
                <p className="truncate text-xs text-text-muted">
                  Invited by {inv.owner_name || inv.owner_handle || "a coach"}
                </p>
              </div>
              <div className="flex shrink-0 items-center gap-2">
                <button
                  type="button"
                  onClick={() => void respondToInvite(inv.owner_id, false)}
                  disabled={inviteBusy === inv.owner_id}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-border-soft px-3 py-1.5 text-sm font-medium text-text-secondary transition hover:bg-white/4 disabled:opacity-50"
                >
                  <X size={14} /> Decline
                </button>
                <button
                  type="button"
                  onClick={() => void respondToInvite(inv.owner_id, true)}
                  disabled={inviteBusy === inv.owner_id}
                  className="inline-flex items-center gap-1.5 rounded-lg bg-primary px-3.5 py-1.5 text-sm font-semibold text-black transition hover:bg-primary-bright disabled:opacity-50"
                >
                  <Check size={14} />
                  {inviteBusy === inv.owner_id ? "Saving…" : "Accept"}
                </button>
              </div>
            </div>
          ))}
        </div>
      </section>
    ) : null;

  // Pending invite → Accept/Decline. Accepted co-coach → read-only card with leave/switch.
  if (showPartnerOf) {
    const ownerHandle = (partnerOf?.owner_handle || "").replace(/^@/, "");
    return (
      <div className="space-y-4">
        {invitesBlock}
        <section className="rounded-2xl border border-border-soft bg-surface p-6">
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div>
              <h2 className="flex items-center gap-2 text-lg font-bold text-text-primary">
                <Users size={17} className="text-primary" />
                Community / 2-on-1 page
              </h2>
              <p className="mt-1 text-sm text-text-muted">
                You&apos;re a co-coach in{" "}
                <strong>{partnerOfName}</strong>&apos;s community. They manage
                the shared page and you both see the same members and leads.
                Turn off to leave, or use{" "}
                <strong className="text-text-secondary">Switch to my page</strong>{" "}
                to run your own.
              </p>
            </div>
            <CommunityToggle
              pressed
              disabled={membershipBusy}
              label="Leave shared community"
              onToggle={() => void leavePartnerCommunity()}
            />
          </div>

          <div className="mt-4 flex flex-wrap items-center gap-2">
            {ownerHandle ? (
              <a
                href={`/${ownerHandle}`}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center rounded-lg border border-border-soft px-3.5 py-1.5 text-sm font-medium text-text-secondary transition hover:bg-white/4"
              >
                View shared page
              </a>
            ) : null}
            <button
              type="button"
              onClick={() => void leavePartnerCommunity({ startOwnPage: true })}
              disabled={membershipBusy}
              className="inline-flex items-center rounded-lg border border-primary/40 bg-primary/10 px-3.5 py-1.5 text-sm font-semibold text-primary transition hover:bg-primary/15 disabled:opacity-50"
            >
              {membershipBusy ? "Switching…" : "Switch to my page"}
            </button>
          </div>

          {error ? <p className="mt-3 text-sm text-red-300">{error}</p> : null}
        </section>
      </div>
    );
  }

  if (hasPendingInvites) {
    return <div className="space-y-4">{invitesBlock}</div>;
  }

  return (
    <div className={embedded ? "" : "space-y-4"}>
      {!embedded ? invitesBlock : null}
      <section className={sectionCls}>
      <div className="flex items-start justify-between gap-4">
        <div className="min-w-0">
          <h2
            className={`text-text-primary ${
              embedded
                ? "text-[11px] font-semibold uppercase tracking-[0.14em] text-text-muted"
                : "flex items-center gap-2 text-lg font-bold"
            }`}
          >
            {!embedded ? <Users size={17} className="text-primary" /> : null}
            Community / 2-on-1 page
          </h2>
          <p className={`text-text-muted ${embedded ? "mt-1.5 text-[12.5px] leading-relaxed" : "mt-0.5 text-sm"}`}>
            {enabled
              ? pendingPartners.length > 0
                ? `Community page saved. Waiting for ${pendingPartners.length} coach${pendingPartners.length === 1 ? "" : "es"} to accept before "${previewName}" goes live.`
                : acceptedPartners.length > 0
                  ? `Your page runs as a community: ${previewName}.`
                  : "Pick a coach and save — they'll get an invite to join your community page."
              : "Run a joint page with another coach — shared community, pooled leads."}
          </p>
        </div>
        <CommunityToggle
          pressed={enabled}
          disabled={loading || busy}
          label="Toggle community page"
          onToggle={() => {
            setStartOwnPageAfterLeave(false);
            setEnabled((v) => !v);
            setSaved(false);
          }}
        />
      </div>

      {enabled ? (
        <div className="mt-4 space-y-4">
          <div>
            <p className="text-xs font-medium text-text-secondary">Layout</p>
            <div className="mt-2 grid grid-cols-1 gap-2 sm:grid-cols-2">
              {(
                [
                  {
                    id: "equal",
                    title: "Equal co-hosts",
                    desc: "Both shown together, shared community + leads",
                  },
                  {
                    id: "lead",
                    title: "You're the lead",
                    desc: "Your photo + partners as accents",
                  },
                ] as const
              ).map((opt) => (
                <button
                  key={opt.id}
                  type="button"
                  onClick={() => {
                    setLayout(opt.id);
                    setSaved(false);
                  }}
                  className={`rounded-xl border p-3 text-left transition ${
                    layout === opt.id
                      ? "border-primary bg-primary/10"
                      : "border-border-soft bg-surface-muted hover:border-border"
                  }`}
                >
                  <span className="block text-sm font-semibold text-text-primary">
                    {opt.title}
                  </span>
                  <span className="mt-0.5 block text-xs text-text-muted">
                    {opt.desc}
                  </span>
                </button>
              ))}
            </div>
          </div>

          <label className="block text-xs font-medium text-text-secondary">
            Tagline (optional)
            <input
              value={tagline}
              onChange={(e) => {
                setTagline(e.target.value);
                setSaved(false);
              }}
              placeholder="One community, two coaches, all in the FitFo app."
              className="mt-1.5 w-full rounded-xl border border-border-soft bg-surface-muted px-4 py-3 text-sm text-text-primary outline-none transition focus:border-primary"
            />
          </label>

          {coachPicker}
          {partnersList}

          {!canSave ? (
            <p className="text-xs text-amber-400">Pick at least one other coach.</p>
          ) : null}
        </div>
      ) : null}

      {error ? <p className="mt-3 text-sm text-red-300">{error}</p> : null}

      {/* Nothing to save when the page is off and was never set up. */}
      {enabled || hadSavedDuo ? (
        <div className="mt-4 flex items-center gap-3">
          <button
            type="button"
            onClick={() => void save()}
            disabled={busy || loading || !canSave}
            className="rounded-lg bg-primary px-4 py-2 text-sm font-semibold text-black transition hover:bg-primary-bright disabled:opacity-50"
          >
            {busy ? "Saving…" : enabled ? "Save community page" : "Save"}
          </button>
          {saved ? (
            <span className="inline-flex items-center gap-1.5 text-sm text-primary">
              <Check size={14} /> Saved
            </span>
          ) : null}
        </div>
      ) : null}
      </section>
    </div>
  );
}

/** Small invite-status pill shown on a selected partner in the roster. */
function PartnerStatusBadge({ status }: { status?: DuoCoachConfig["status"] }) {
  if (status === "accepted") {
    return (
      <span className="inline-flex shrink-0 items-center gap-1 rounded-full bg-primary/15 px-2 py-0.5 text-[11px] font-medium text-primary">
        <Check size={11} strokeWidth={3} /> Joined
      </span>
    );
  }
  if (status === "declined") {
    return (
      <span className="inline-flex shrink-0 items-center gap-1 rounded-full bg-red-500/10 px-2 py-0.5 text-[11px] font-medium text-red-300">
        <X size={11} /> Declined
      </span>
    );
  }
  // No status yet = freshly added (not saved) or pending an accept.
  return (
    <span className="inline-flex shrink-0 items-center gap-1 rounded-full bg-amber-400/10 px-2 py-0.5 text-[11px] font-medium text-amber-300">
      <Clock size={11} /> Pending
    </span>
  );
}
