"use client";

/**
 * Campaign list — creator-scoped table (campaigns UX spec, §2.2).
 *
 * Replaces the card-ish `CampaignList.tsx`. The real task on this screen is
 * comparison within one creator's roster ("which of Jacob's campaigns is
 * burning budget, which hasn't sent in 3 days"), which needs sortable
 * columns, not a scroll of similar-looking tiles — see §2.2 for the full
 * reasoning against Mailchimp/Constant Contact/Klaviyo's own list views.
 *
 * Self-fetching, like the other panels in this directory — no props are
 * threaded in for campaigns/coaches/lists; this component owns its own data
 * so it can be dropped into whatever route/shell eventually replaces the
 * flat-tab `page.tsx` (see the spec's §1.3 proposed IA).
 *
 * "Sent (7d)" and "Open %" need the cross-campaign reporting aggregate
 * (§6-G2) that does not exist yet — they render as a labelled placeholder,
 * never an invented or estimated number.
 */

import { useCallback, useEffect, useMemo, useState } from "react";
import { ArrowDown, ArrowUp, MoreVertical, Plus, Search } from "lucide-react";

import { marketingApi } from "./api";
import {
  buildCreatorOptions,
  CreatorSwitcher,
  findCreatorOption,
  matchesCreatorSelection,
  resolveCreateCoachHint,
  type RawCoach,
} from "./CreatorSwitcher";
import type { Campaign, CampaignChannel, CampaignStatus, LeadList, Readiness } from "./types";
import {
  Card,
  ConfirmModal,
  EmptyState,
  Select,
  StatusPill,
  cardTitleClass,
  formatDate,
  inputClass,
  primaryButtonClass,
} from "./ui";

const REPORTING_PLACEHOLDER = "Needs the reports endpoint — not shipped yet";

const STATUS_ORDER: Record<CampaignStatus, number> = { active: 0, paused: 1, draft: 2, archived: 3 };

const STATUS_FILTERS: { value: "all" | CampaignStatus; label: string }[] = [
  { value: "all", label: "All" },
  { value: "active", label: "Active" },
  { value: "paused", label: "Paused" },
  { value: "draft", label: "Draft" },
  { value: "archived", label: "Archived" },
];

const CHANNEL_FILTERS: { value: "all" | CampaignChannel; label: string }[] = [
  { value: "all", label: "All channels" },
  { value: "email", label: "Email" },
  { value: "sms", label: "SMS" },
  { value: "multi", label: "Email + SMS" },
];

const CHANNEL_LABEL: Record<CampaignChannel, string> = {
  email: "Email",
  sms: "SMS",
  multi: "Email + SMS",
};

/**
 * The Automation-vs-Campaign split, exactly as specified in §1.6 — purely
 * client-derived over fields the engine already returns, no backend change.
 */
function kindOf(campaign: Campaign): "automation" | "campaign" {
  if (campaign.schedule_mode !== "sequence") return "automation";
  return (campaign.step_count ?? 0) > 1 ? "automation" : "campaign";
}

const KIND_LABEL: Record<"automation" | "campaign", string> = {
  automation: "Automation",
  campaign: "Campaign",
};

type SortKey = "name" | "status" | "channel" | "type" | "creator" | "audience" | "updated_at";

function errorMessage(err: unknown, fallback: string): string {
  return err instanceof Error ? err.message : fallback;
}

function StatusDot({ status }: { status: CampaignStatus }) {
  const cls =
    status === "active"
      ? "bg-emerald-400"
      : status === "paused"
        ? "bg-amber-400"
        : status === "archived"
          ? "bg-text-muted/70"
          : "border border-text-muted bg-transparent";
  return <span aria-hidden className={`inline-block h-2 w-2 shrink-0 rounded-full ${cls}`} />;
}

export function CampaignTable(props: {
  onRowClick: (campaign: Campaign) => void;
  onCreate: (coachId?: string | null) => void;
  onError: (message: string) => void;
  onNotice: (message: string) => void;
}): React.JSX.Element {
  const { onRowClick, onCreate, onError, onNotice } = props;

  const [campaigns, setCampaigns] = useState<Campaign[]>([]);
  const [coaches, setCoaches] = useState<RawCoach[]>([]);
  const [lists, setLists] = useState<LeadList[]>([]);
  const [loading, setLoading] = useState(true);
  const [loaded, setLoaded] = useState(false);

  const [creator, setCreator] = useState<string | "all">("all");
  const [statusFilter, setStatusFilter] = useState<"all" | CampaignStatus>("all");
  const [channelFilter, setChannelFilter] = useState<"all" | CampaignChannel>("all");
  const [search, setSearch] = useState("");
  const [sort, setSort] = useState<{ key: SortKey; dir: 1 | -1 }>({ key: "status", dir: 1 });

  const [openMenuId, setOpenMenuId] = useState<string | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [archiveTarget, setArchiveTarget] = useState<Campaign | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<Campaign | null>(null);
  const [activateTarget, setActivateTarget] = useState<Campaign | null>(null);
  const [activateReadiness, setActivateReadiness] = useState<Readiness | null>(null);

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
      onError(errorMessage(err, "Could not load campaigns."));
    } finally {
      setLoading(false);
    }
  }, [onError]);

  useEffect(() => {
    void loadAll();
  }, [loadAll]);

  const creatorOptions = useMemo(() => buildCreatorOptions(coaches, { includeFitfo: true }), [coaches]);
  const showCreatorColumn = creator === "all";

  const audienceByCampaign = useMemo(() => {
    const map = new Map<string, number>();
    for (const list of lists) {
      if (!list.campaign_id) continue;
      map.set(list.campaign_id, (map.get(list.campaign_id) ?? 0) + (list.member_count ?? 0));
    }
    return map;
  }, [lists]);

  const forCreator = useMemo(
    () => campaigns.filter((c) => matchesCreatorSelection(c.coach_id, creator, creatorOptions)),
    [campaigns, creator, creatorOptions],
  );

  const filtered = useMemo(() => {
    const term = search.trim().toLowerCase();
    return forCreator
      .filter((c) => statusFilter === "all" || c.status === statusFilter)
      .filter((c) => channelFilter === "all" || c.channel === channelFilter)
      .filter((c) => !term || c.name.toLowerCase().includes(term) || c.key.toLowerCase().includes(term));
  }, [forCreator, statusFilter, channelFilter, search]);

  const sorted = useMemo(() => {
    const rows = filtered.slice();
    const { key, dir } = sort;
    rows.sort((a, b) => {
      let cmp = 0;
      if (key === "name") cmp = a.name.localeCompare(b.name);
      else if (key === "status") cmp = STATUS_ORDER[a.status] - STATUS_ORDER[b.status];
      else if (key === "channel") cmp = CHANNEL_LABEL[a.channel].localeCompare(CHANNEL_LABEL[b.channel]);
      else if (key === "type") cmp = KIND_LABEL[kindOf(a)].localeCompare(KIND_LABEL[kindOf(b)]);
      else if (key === "creator") {
        const aLabel = findCreatorOption(a.coach_id, creatorOptions)?.label ?? "";
        const bLabel = findCreatorOption(b.coach_id, creatorOptions)?.label ?? "";
        cmp = aLabel.localeCompare(bLabel);
      } else if (key === "audience") {
        cmp = (audienceByCampaign.get(a.id) ?? 0) - (audienceByCampaign.get(b.id) ?? 0);
      } else if (key === "updated_at") cmp = a.updated_at.localeCompare(b.updated_at);
      return cmp !== 0 ? cmp * dir : b.created_at.localeCompare(a.created_at);
    });
    return rows;
  }, [filtered, sort, creatorOptions, audienceByCampaign]);

  const toggleSort = (key: SortKey) => {
    setSort((current) =>
      current.key === key ? { key, dir: current.dir === 1 ? -1 : 1 } : { key, dir: 1 },
    );
  };

  const selectedCreatorLabel =
    creator === "all" ? "all creators" : (creatorOptions.find((o) => o.id === creator)?.label ?? "this creator");

  const duplicateFromMenu = async (campaign: Campaign) => {
    setBusyId(campaign.id);
    try {
      const { campaign: created } = await marketingApi.duplicateCampaign(campaign.id, {});
      onNotice(`Duplicated as "${created.name}".`);
      await loadAll();
      onRowClick(created);
    } catch (err) {
      onError(errorMessage(err, "Could not duplicate campaign."));
    } finally {
      setBusyId(null);
      setOpenMenuId(null);
    }
  };

  const pause = async (campaign: Campaign) => {
    setBusyId(campaign.id);
    try {
      await marketingApi.setCampaignStatus(campaign.id, "paused");
      onNotice(`${campaign.name} paused.`);
      await loadAll();
    } catch (err) {
      onError(errorMessage(err, "Could not pause campaign."));
    } finally {
      setBusyId(null);
      setOpenMenuId(null);
    }
  };

  const openActivate = async (campaign: Campaign) => {
    setOpenMenuId(null);
    setBusyId(campaign.id);
    try {
      const readiness = await marketingApi.readiness(campaign.id);
      setActivateReadiness(readiness);
      setActivateTarget(campaign);
    } catch (err) {
      onError(errorMessage(err, "Could not check readiness."));
    } finally {
      setBusyId(null);
    }
  };

  const confirmActivate = async () => {
    if (!activateTarget) return;
    setBusyId(activateTarget.id);
    try {
      await marketingApi.setCampaignStatus(activateTarget.id, "active");
      onNotice(`${activateTarget.name} is active.`);
      setActivateTarget(null);
      setActivateReadiness(null);
      await loadAll();
    } catch (err) {
      onError(errorMessage(err, "Could not activate campaign."));
    } finally {
      setBusyId(null);
    }
  };

  const confirmArchive = async () => {
    if (!archiveTarget) return;
    setBusyId(archiveTarget.id);
    try {
      await marketingApi.setCampaignStatus(archiveTarget.id, "archived");
      onNotice(`${archiveTarget.name} archived.`);
      setArchiveTarget(null);
      await loadAll();
    } catch (err) {
      onError(errorMessage(err, "Could not archive campaign."));
    } finally {
      setBusyId(null);
    }
  };

  const confirmDelete = async () => {
    if (!deleteTarget) return;
    setBusyId(deleteTarget.id);
    try {
      const result = await marketingApi.deleteCampaign(deleteTarget.id);
      onNotice(
        result.deleted
          ? `${deleteTarget.name} deleted.`
          : `${deleteTarget.name} has already sent messages, so it was archived instead of deleted.`,
      );
      setDeleteTarget(null);
      await loadAll();
    } catch (err) {
      onError(errorMessage(err, "Could not delete campaign."));
    } finally {
      setBusyId(null);
    }
  };

  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h2 className={cardTitleClass}>Campaigns</h2>
        <div className="flex flex-wrap items-center gap-2">
          <CreatorSwitcher coaches={coaches} value={creator} onChange={setCreator} />
          <button
            type="button"
            onClick={() => onCreate(resolveCreateCoachHint(creator, creatorOptions))}
            className={primaryButtonClass}
          >
            <span className="inline-flex items-center gap-1.5">
              <Plus className="h-3.5 w-3.5" /> New campaign
            </span>
          </button>
        </div>
      </div>

      <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
        <div className="flex flex-wrap gap-1.5">
          {STATUS_FILTERS.map((filter) => (
            <button
              key={filter.value}
              type="button"
              onClick={() => setStatusFilter(filter.value)}
              className={`rounded-full px-3 py-1 text-[11px] font-medium ${
                statusFilter === filter.value
                  ? "bg-primary-soft text-primary-soft-text"
                  : "border border-border-soft text-text-secondary hover:text-text-primary"
              }`}
            >
              {filter.label}
            </button>
          ))}
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <div className="relative w-full sm:w-56">
            <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-text-muted" />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search campaigns…"
              className={`${inputClass} pl-8`}
            />
          </div>
          <Select
            value={channelFilter}
            onChange={(e) => setChannelFilter(e.target.value as "all" | CampaignChannel)}
            className="w-auto"
          >
            {CHANNEL_FILTERS.map((f) => (
              <option key={f.value} value={f.value}>
                {f.label}
              </option>
            ))}
          </Select>
        </div>
      </div>

      {loading && !loaded ? (
        <p className="text-sm text-text-muted">Loading campaigns…</p>
      ) : forCreator.length === 0 ? (
        <EmptyState
          title={campaigns.length ? `No campaigns yet for ${selectedCreatorLabel}.` : "No campaigns yet."}
          hint={
            campaigns.length
              ? "Create one for this creator, or switch to All creators to see the full fleet."
              : "Create one to get started."
          }
        />
      ) : sorted.length === 0 ? (
        <EmptyState title="No campaigns match." hint="Try clearing the search, status, or channel filter." />
      ) : (
        <Card>
          {/* Bleeds the table to the card's edges — Card's own p-4/sm:p-5 would
              otherwise trap the horizontal scrollbar inside a padded box. */}
          <div className="-mx-4 -mt-4 overflow-x-auto sm:-mx-5 sm:-mt-5">
          <table className="w-full min-w-[720px] border-collapse text-sm">
            <thead>
              <tr className="border-b border-border-soft text-left text-[11px] font-semibold uppercase tracking-wide text-text-muted">
                <SortHeader label="Name" sortKey="name" sort={sort} onClick={toggleSort} />
                <SortHeader label="Status" sortKey="status" sort={sort} onClick={toggleSort} />
                <SortHeader label="Channel" sortKey="channel" sort={sort} onClick={toggleSort} />
                <SortHeader label="Type" sortKey="type" sort={sort} onClick={toggleSort} />
                {showCreatorColumn ? (
                  <SortHeader label="Creator" sortKey="creator" sort={sort} onClick={toggleSort} />
                ) : null}
                <SortHeader label="Audience" sortKey="audience" sort={sort} onClick={toggleSort} />
                <th className="cursor-default px-3 py-2 opacity-60" title={REPORTING_PLACEHOLDER}>
                  Sent (7d)
                </th>
                <th className="cursor-default px-3 py-2 opacity-60" title={REPORTING_PLACEHOLDER}>
                  Open %
                </th>
                <SortHeader label="Updated" sortKey="updated_at" sort={sort} onClick={toggleSort} />
                <th className="px-3 py-2" />
              </tr>
            </thead>
            <tbody>
              {sorted.map((campaign) => {
                const kind = kindOf(campaign);
                const audience = audienceByCampaign.get(campaign.id) ?? 0;
                const creatorLabel = findCreatorOption(campaign.coach_id, creatorOptions)?.label ?? "—";
                return (
                  <tr
                    key={campaign.id}
                    className="cursor-pointer border-b border-border-soft/60 last:border-0 hover:bg-surface-muted/40"
                    onClick={() => onRowClick(campaign)}
                  >
                    <td className="px-3 py-3">
                      <p className="truncate font-display text-sm font-bold text-text-primary">
                        {campaign.name}
                      </p>
                      <p className="truncate font-mono text-[11px] text-text-muted">{campaign.key}</p>
                    </td>
                    <td className="px-3 py-3">
                      <span className="inline-flex items-center gap-1.5">
                        <StatusDot status={campaign.status} />
                        <StatusPill status={campaign.status} />
                      </span>
                    </td>
                    <td className="px-3 py-3 text-text-secondary">{CHANNEL_LABEL[campaign.channel]}</td>
                    <td className="px-3 py-3 text-text-secondary">{KIND_LABEL[kind]}</td>
                    {showCreatorColumn ? (
                      <td className="px-3 py-3 text-text-secondary">{creatorLabel}</td>
                    ) : null}
                    <td className="px-3 py-3 text-text-secondary">{audience.toLocaleString()}</td>
                    <td className="px-3 py-3 text-text-muted" title={REPORTING_PLACEHOLDER}>
                      —
                    </td>
                    <td className="px-3 py-3 text-text-muted" title={REPORTING_PLACEHOLDER}>
                      —
                    </td>
                    <td className="px-3 py-3 text-text-muted">{formatDate(campaign.updated_at)}</td>
                    <td className="relative px-3 py-3" onClick={(e) => e.stopPropagation()}>
                      <button
                        type="button"
                        onClick={() => setOpenMenuId((id) => (id === campaign.id ? null : campaign.id))}
                        className="rounded-lg p-1 text-text-muted hover:bg-surface-muted hover:text-text-primary"
                        aria-label="Campaign actions"
                      >
                        <MoreVertical className="h-4 w-4" />
                      </button>
                      {openMenuId === campaign.id ? (
                        <div className="absolute right-2 top-9 z-10 w-44 rounded-xl border border-border bg-surface-raised p-1 text-left shadow-lg">
                          <MenuButton onClick={() => onRowClick(campaign)}>Open</MenuButton>
                          <MenuButton disabled={busyId === campaign.id} onClick={() => void duplicateFromMenu(campaign)}>
                            Duplicate
                          </MenuButton>
                          {campaign.status === "active" ? (
                            <MenuButton disabled={busyId === campaign.id} onClick={() => void pause(campaign)}>
                              Pause
                            </MenuButton>
                          ) : campaign.status !== "archived" ? (
                            <MenuButton disabled={busyId === campaign.id} onClick={() => void openActivate(campaign)}>
                              {campaign.status === "paused" ? "Resume" : "Activate"}
                            </MenuButton>
                          ) : null}
                          {campaign.status !== "archived" ? (
                            <MenuButton
                              onClick={() => {
                                setArchiveTarget(campaign);
                                setOpenMenuId(null);
                              }}
                            >
                              Archive
                            </MenuButton>
                          ) : null}
                          <MenuButton
                            danger
                            onClick={() => {
                              setDeleteTarget(campaign);
                              setOpenMenuId(null);
                            }}
                          >
                            Delete
                          </MenuButton>
                        </div>
                      ) : null}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
          </div>
          <p className="mt-3 text-[11px] text-text-muted">
            Sent (7d) and Open % {REPORTING_PLACEHOLDER.toLowerCase()}.
          </p>
        </Card>
      )}

      <ConfirmModal
        open={activateTarget !== null}
        title={`${activateTarget?.status === "paused" ? "Resume" : "Activate"} ${activateTarget?.name ?? ""}?`}
        confirmLabel={activateTarget?.status === "paused" ? "Resume" : "Activate"}
        requirePhrase={activateTarget?.name}
        busy={busyId === activateTarget?.id}
        onConfirm={() => void confirmActivate()}
        onCancel={() => {
          setActivateTarget(null);
          setActivateReadiness(null);
        }}
      >
        <p>This starts sending real messages. It is the button that starts spending money.</p>
        <p>
          Once active, FitFo checks for anyone due every 10 minutes automatically — you don&rsquo;t
          need to click Send again.
        </p>
        {activateReadiness ? (
          activateReadiness.blockers.length ? (
            <p className="text-red-300">
              Not ready: {activateReadiness.blockers.join("; ")}
            </p>
          ) : (
            <p>
              <span className="font-semibold text-text-primary">
                {activateReadiness.audience_size.toLocaleString()}
              </span>{" "}
              people reachable on{" "}
              <span className="font-semibold text-text-primary">
                {activateReadiness.channels.length ? activateReadiness.channels.join(", ") : "no channels yet"}
              </span>
              .
            </p>
          )
        ) : null}
      </ConfirmModal>

      <ConfirmModal
        open={archiveTarget !== null}
        title={`Archive ${archiveTarget?.name ?? ""}?`}
        confirmLabel="Archive"
        busy={busyId === archiveTarget?.id}
        onConfirm={() => void confirmArchive()}
        onCancel={() => setArchiveTarget(null)}
      >
        <p>
          Archived campaigns stop sending and enrolling new people but keep their history. You can
          reactivate later.
        </p>
      </ConfirmModal>

      <ConfirmModal
        open={deleteTarget !== null}
        title={`Delete ${deleteTarget?.name ?? ""}?`}
        confirmLabel="Delete"
        danger
        busy={busyId === deleteTarget?.id}
        onConfirm={() => void confirmDelete()}
        onCancel={() => setDeleteTarget(null)}
      >
        <p>This permanently removes the campaign and its steps.</p>
        <p className="text-text-muted">
          A campaign that has already sent is archived rather than deleted, because the send log is
          the record of who we contacted.
        </p>
      </ConfirmModal>
    </div>
  );
}

function SortHeader({
  label,
  sortKey,
  sort,
  onClick,
}: {
  label: string;
  sortKey: SortKey;
  sort: { key: SortKey; dir: 1 | -1 };
  onClick: (key: SortKey) => void;
}) {
  const active = sort.key === sortKey;
  return (
    <th className="px-3 py-2">
      <button
        type="button"
        onClick={() => onClick(sortKey)}
        className={`inline-flex items-center gap-1 ${active ? "text-text-primary" : "hover:text-text-primary"}`}
      >
        {label}
        {active ? (
          sort.dir === 1 ? (
            <ArrowUp className="h-3 w-3" aria-hidden />
          ) : (
            <ArrowDown className="h-3 w-3" aria-hidden />
          )
        ) : null}
      </button>
    </th>
  );
}

function MenuButton({
  children,
  onClick,
  disabled,
  danger,
}: {
  children: React.ReactNode;
  onClick: () => void;
  disabled?: boolean;
  danger?: boolean;
}) {
  return (
    <button
      type="button"
      disabled={disabled}
      onClick={onClick}
      className={`block w-full rounded-lg px-2.5 py-1.5 text-left text-xs disabled:opacity-40 ${
        danger
          ? "text-red-300 hover:bg-red-500/10"
          : "text-text-secondary hover:bg-surface-muted hover:text-text-primary"
      }`}
    >
      {children}
    </button>
  );
}
