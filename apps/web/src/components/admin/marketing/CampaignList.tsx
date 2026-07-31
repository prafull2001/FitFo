"use client";

/**
 * The campaign roster: pick one to work on, or spin up a new one.
 *
 * Sorting is status-first (active campaigns are the ones actually spending
 * money right now, so they belong at the top) rather than alphabetical or
 * recency — an operator scanning this list is almost always looking for
 * "what's live" before "what's new".
 */

import { useMemo, useState } from "react";

import { marketingApi } from "./api";
import type { Campaign } from "./types";
import {
  Card,
  ConfirmModal,
  EmptyState,
  Field,
  Select,
  StatChips,
  StatusPill,
  TextArea,
  TextInput,
  cardTitleClass,
  ghostButtonClass,
  inputClass,
  primaryButtonClass,
} from "./ui";
import { MoreVertical, Plus, Search } from "lucide-react";

const STATUS_ORDER: Record<Campaign["status"], number> = {
  active: 0,
  paused: 1,
  draft: 2,
  archived: 3,
};

const STATUS_FILTERS: { value: "all" | Campaign["status"]; label: string }[] = [
  { value: "all", label: "All" },
  { value: "active", label: "Active" },
  { value: "paused", label: "Paused" },
  { value: "draft", label: "Draft" },
  { value: "archived", label: "Archived" },
];

const CHANNEL_LABEL: Record<Campaign["channel"], string> = {
  email: "Email",
  sms: "SMS",
  multi: "Email + SMS",
};

function slugify(value: string): string {
  return value
    .toLowerCase()
    .trim()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 60);
}

function errorMessage(err: unknown, fallback: string): string {
  return err instanceof Error ? err.message : fallback;
}

export function CampaignList(props: {
  campaigns: Campaign[];
  selectedId: string | null;
  loading: boolean;
  onSelect: (id: string) => void;
  onRefresh: () => void;
  onError: (message: string) => void;
  onNotice: (message: string) => void;
}): React.JSX.Element {
  const { campaigns, selectedId, loading, onSelect, onRefresh, onError, onNotice } = props;

  const [statusFilter, setStatusFilter] = useState<"all" | Campaign["status"]>("all");
  const [search, setSearch] = useState("");
  const [showForm, setShowForm] = useState(false);
  const [openMenuId, setOpenMenuId] = useState<string | null>(null);
  const [archiveTarget, setArchiveTarget] = useState<Campaign | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<Campaign | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);

  const filtered = useMemo(() => {
    const term = search.trim().toLowerCase();
    return campaigns
      .filter((c) => statusFilter === "all" || c.status === statusFilter)
      .filter(
        (c) =>
          !term || c.name.toLowerCase().includes(term) || c.key.toLowerCase().includes(term),
      )
      .slice()
      .sort((a, b) => {
        const order = STATUS_ORDER[a.status] - STATUS_ORDER[b.status];
        return order !== 0 ? order : b.created_at.localeCompare(a.created_at);
      });
  }, [campaigns, statusFilter, search]);

  const duplicateFromMenu = async (campaign: Campaign) => {
    setBusyId(campaign.id);
    try {
      const { campaign: created } = await marketingApi.duplicateCampaign(campaign.id, {});
      onNotice(`Duplicated as "${created.name}".`);
      onSelect(created.id);
      onRefresh();
    } catch (err) {
      onError(errorMessage(err, "Could not duplicate campaign."));
    } finally {
      setBusyId(null);
      setOpenMenuId(null);
    }
  };

  const confirmArchive = async () => {
    if (!archiveTarget) return;
    setBusyId(archiveTarget.id);
    try {
      await marketingApi.setCampaignStatus(archiveTarget.id, "archived");
      onNotice(`${archiveTarget.name} archived.`);
      onRefresh();
      setArchiveTarget(null);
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
      onRefresh();
      setDeleteTarget(null);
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
        <button
          type="button"
          onClick={() => setShowForm((v) => !v)}
          className={primaryButtonClass}
        >
          <span className="inline-flex items-center gap-1.5">
            <Plus className="h-3.5 w-3.5" /> New campaign
          </span>
        </button>
      </div>

      {showForm ? (
        <NewCampaignForm
          campaigns={campaigns}
          onCancel={() => setShowForm(false)}
          onCreated={(created) => {
            setShowForm(false);
            onSelect(created.id);
            onRefresh();
          }}
          onError={onError}
          onNotice={onNotice}
        />
      ) : null}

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
      </div>

      {loading && campaigns.length === 0 ? (
        <p className="text-sm text-text-muted">Loading campaigns…</p>
      ) : filtered.length === 0 ? (
        <EmptyState
          title={campaigns.length ? "No campaigns match." : "No campaigns yet."}
          hint={
            campaigns.length
              ? "Try clearing the search or status filter."
              : "Create one to get started."
          }
        />
      ) : (
        <ul className="flex flex-col gap-2">
          {filtered.map((campaign) => (
            <li key={campaign.id}>
              <div
                className={`group relative rounded-2xl border px-4 py-3 transition-colors ${
                  campaign.id === selectedId
                    ? "border-primary/50 bg-primary-soft/40"
                    : "border-border bg-surface hover:border-border-soft"
                }`}
              >
                <button
                  type="button"
                  onClick={() => onSelect(campaign.id)}
                  className="flex w-full flex-col gap-2 pr-8 text-left"
                >
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <p className="truncate font-display text-sm font-bold text-text-primary">
                        {campaign.name}
                      </p>
                      <p className="truncate font-mono text-[11px] text-text-muted">
                        {campaign.key}
                      </p>
                    </div>
                    <div className="flex shrink-0 items-center gap-1.5">
                      <StatusPill status={campaign.status} />
                      <span className="rounded-full border border-border-soft px-2 py-0.5 text-[11px] text-text-secondary">
                        {CHANNEL_LABEL[campaign.channel]}
                      </span>
                    </div>
                  </div>
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="text-[11px] text-text-muted">
                      {campaign.step_count ?? 0} step{campaign.step_count === 1 ? "" : "s"}
                    </span>
                    <StatChips counts={campaign.enrollment_counts ?? {}} />
                  </div>
                </button>

                <div className="absolute right-2 top-2">
                  <button
                    type="button"
                    onClick={() =>
                      setOpenMenuId((id) => (id === campaign.id ? null : campaign.id))
                    }
                    className="rounded-lg p-1 text-text-muted hover:bg-surface-muted hover:text-text-primary"
                    aria-label="Campaign actions"
                  >
                    <MoreVertical className="h-4 w-4" />
                  </button>
                  {openMenuId === campaign.id ? (
                    <div className="absolute right-0 z-10 mt-1 w-40 rounded-xl border border-border bg-surface-raised p-1 shadow-lg">
                      <button
                        type="button"
                        disabled={busyId === campaign.id}
                        onClick={() => void duplicateFromMenu(campaign)}
                        className="block w-full rounded-lg px-2.5 py-1.5 text-left text-xs text-text-secondary hover:bg-surface-muted hover:text-text-primary disabled:opacity-40"
                      >
                        Duplicate
                      </button>
                      {campaign.status !== "archived" ? (
                        <button
                          type="button"
                          onClick={() => {
                            setArchiveTarget(campaign);
                            setOpenMenuId(null);
                          }}
                          className="block w-full rounded-lg px-2.5 py-1.5 text-left text-xs text-text-secondary hover:bg-surface-muted hover:text-text-primary"
                        >
                          Archive
                        </button>
                      ) : null}
                      <button
                        type="button"
                        onClick={() => {
                          setDeleteTarget(campaign);
                          setOpenMenuId(null);
                        }}
                        className="block w-full rounded-lg px-2.5 py-1.5 text-left text-xs text-red-300 hover:bg-red-500/10"
                      >
                        Delete
                      </button>
                    </div>
                  ) : null}
                </div>
              </div>
            </li>
          ))}
        </ul>
      )}

      <ConfirmModal
        open={archiveTarget !== null}
        title={`Archive ${archiveTarget?.name ?? ""}?`}
        confirmLabel="Archive"
        busy={busyId === archiveTarget?.id}
        onConfirm={() => void confirmArchive()}
        onCancel={() => setArchiveTarget(null)}
      >
        <p>
          Archived campaigns stop sending and enrolling new people but keep their history. You
          can reactivate later.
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
          A campaign that has already sent is archived rather than deleted, because the send log
          is the record of who we contacted.
        </p>
      </ConfirmModal>
    </div>
  );
}

function NewCampaignForm({
  campaigns,
  onCancel,
  onCreated,
  onError,
  onNotice,
}: {
  campaigns: Campaign[];
  onCancel: () => void;
  onCreated: (campaign: Campaign) => void;
  onError: (message: string) => void;
  onNotice: (message: string) => void;
}) {
  const [name, setName] = useState("");
  const [key, setKey] = useState("");
  const [keyEdited, setKeyEdited] = useState(false);
  const [channel, setChannel] = useState<Campaign["channel"]>("email");
  const [description, setDescription] = useState("");
  const [sourceId, setSourceId] = useState("");
  const [busy, setBusy] = useState(false);

  const sourceOptions = campaigns.filter((c) => c.status !== "archived");

  const submit = async () => {
    const trimmedName = name.trim();
    if (!trimmedName) {
      onError("A campaign needs a name.");
      return;
    }
    setBusy(true);
    try {
      const finalKey = key.trim() || slugify(trimmedName);
      const { campaign } = sourceId
        ? await marketingApi.duplicateCampaign(sourceId, { name: trimmedName, key: finalKey })
        : await marketingApi.createCampaign({
            name: trimmedName,
            key: finalKey,
            channel,
            description: description.trim() || undefined,
          });
      onNotice(`Created "${campaign.name}".`);
      onCreated(campaign);
    } catch (err) {
      onError(errorMessage(err, "Could not create campaign."));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Card className="border-primary/30">
      <div className="grid gap-3 sm:grid-cols-2">
        <Field label="Name">
          <TextInput
            value={name}
            onChange={(e) => {
              setName(e.target.value);
              if (!keyEdited) setKey(slugify(e.target.value));
            }}
            placeholder="August winback"
            autoFocus
          />
        </Field>
        <Field label="Key" hint="Lowercase letters, numbers, dots, dashes or underscores.">
          <TextInput
            value={key}
            onChange={(e) => {
              setKey(e.target.value);
              setKeyEdited(true);
            }}
            placeholder="august-winback"
          />
        </Field>
        <Field label="Channel">
          <Select
            value={channel}
            onChange={(e) => setChannel(e.target.value as Campaign["channel"])}
            disabled={Boolean(sourceId)}
          >
            <option value="email">Email</option>
            <option value="sms">SMS</option>
            <option value="multi">Email + SMS</option>
          </Select>
        </Field>
        <Field label="Copy steps from" hint="Optional — clones every step as a fresh draft.">
          <Select value={sourceId} onChange={(e) => setSourceId(e.target.value)}>
            <option value="">Start blank</option>
            {sourceOptions.map((c) => (
              <option key={c.id} value={c.id}>
                {c.name} ({c.step_count ?? 0} steps)
              </option>
            ))}
          </Select>
        </Field>
        <Field label="Description" className="sm:col-span-2">
          <TextArea
            value={description}
            onChange={(e) => setDescription(e.target.value)}
            rows={2}
            placeholder="What is this campaign for?"
          />
        </Field>
      </div>
      <div className="mt-4 flex justify-end gap-2">
        <button type="button" onClick={onCancel} className={ghostButtonClass} disabled={busy}>
          Cancel
        </button>
        <button
          type="button"
          onClick={() => void submit()}
          className={primaryButtonClass}
          disabled={busy || !name.trim()}
        >
          {busy ? "Creating…" : "Create campaign"}
        </button>
      </div>
    </Card>
  );
}
