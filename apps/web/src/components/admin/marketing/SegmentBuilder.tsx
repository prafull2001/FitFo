"use client";

/**
 * Attio-style filter builder for the Audience workspace (campaigns UX spec,
 * §2.6): stack a few conditions, watch the count update, save it with a
 * name, come back and re-run it later.
 *
 * Backed by two real, separate things — don't conflate them:
 *  - `marketing_saved_segments` (this file's main subject): an arbitrary,
 *    named `ContactFilters` blob, applied fresh against `list_contacts` on
 *    every "Re-run". Nothing here is a live subscription — `last_count` /
 *    `last_run_at` are exactly the same "cheap, stale-but-labelled" trade
 *    `LeadList.segment_synced_at` makes, for the same reason (a 21,598-row
 *    scan on every Audience page load is not free).
 *  - "Use as list" materializes a segment's *current* matches into a real
 *    `LeadList` by paging `contacts()` and calling `addMembers` in chunks —
 *    there is no backend endpoint that does this in one call, so it is
 *    built here from the primitives that do exist, capped at
 *    `MATERIALIZE_CAP` contacts so a huge, unfiltered segment doesn't turn
 *    "use as list" into dozens of silent background requests.
 */

import { useCallback, useEffect, useState } from "react";
import { Plus, RefreshCw, Save, Trash2, Users, X } from "lucide-react";

import { marketingApi } from "./api";
import type { ContactFilters, SavedSegment } from "./types";
import {
  Card,
  ConfirmModal,
  EmptyState,
  Field,
  Select,
  TextInput,
  cardTitleClass,
  formatDate,
  ghostButtonClass,
  inputClass,
  labelClass,
  primaryButtonClass,
} from "./ui";

/** Segments larger than this can't be turned into a list from this screen —
 * see the module comment above for why. */
const MATERIALIZE_CAP = 3000;
const MATERIALIZE_PAGE = 200;

function errorMessage(err: unknown, fallback: string): string {
  return err instanceof Error ? err.message : fallback;
}

function slugify(value: string): string {
  return value
    .toLowerCase()
    .trim()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 60);
}

function filtersEqual(a: ContactFilters, b: ContactFilters): boolean {
  return JSON.stringify(a) === JSON.stringify(b);
}

const EMPTY_FILTERS: ContactFilters = {};

/** A small "type + Enter to add" chip input for `tags` (match-any on the backend). */
export function TagChipInput({
  value,
  onChange,
  placeholder = "Add a tag…",
}: {
  value: string[];
  onChange: (next: string[]) => void;
  placeholder?: string;
}): React.JSX.Element {
  const [draft, setDraft] = useState("");
  const commit = () => {
    const tag = draft.trim();
    if (tag && !value.includes(tag)) onChange([...value, tag]);
    setDraft("");
  };
  return (
    <div className="flex flex-wrap items-center gap-1.5 rounded-xl border border-border bg-surface px-2 py-1.5 focus-within:border-primary/50">
      {value.map((tag) => (
        <span
          key={tag}
          className="inline-flex items-center gap-1 rounded-full bg-surface-muted px-2 py-0.5 text-[11px] text-text-secondary"
        >
          {tag}
          <button type="button" onClick={() => onChange(value.filter((t) => t !== tag))} aria-label={`Remove ${tag}`}>
            <X className="h-3 w-3" />
          </button>
        </span>
      ))}
      <input
        value={draft}
        onChange={(e) => setDraft(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === "Enter" || e.key === ",") {
            e.preventDefault();
            commit();
          } else if (e.key === "Backspace" && !draft && value.length > 0) {
            onChange(value.slice(0, -1));
          }
        }}
        onBlur={commit}
        placeholder={value.length === 0 ? placeholder : undefined}
        className="min-w-[100px] flex-1 bg-transparent py-0.5 text-sm text-text-primary outline-none"
      />
    </div>
  );
}

export function SegmentBuilder(props: {
  sourceOptions: { key: string; label: string }[];
  onApplyFilters: (filters: ContactFilters, label: string) => void;
  onError: (message: string) => void;
  onNotice: (message: string) => void;
}): React.JSX.Element {
  const { sourceOptions, onApplyFilters, onError, onNotice } = props;

  const [segments, setSegments] = useState<SavedSegment[]>([]);
  const [loadingSegments, setLoadingSegments] = useState(true);

  const [expanded, setExpanded] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [filters, setFilters] = useState<ContactFilters>(EMPTY_FILTERS);
  const [name, setName] = useState("");
  const [count, setCount] = useState<number | null>(null);
  const [countLoading, setCountLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [deleteTarget, setDeleteTarget] = useState<SavedSegment | null>(null);
  const [materializing, setMaterializing] = useState<string | null>(null);
  const [materializeTarget, setMaterializeTarget] = useState<SavedSegment | null>(null);

  const loadSegments = useCallback(async () => {
    setLoadingSegments(true);
    try {
      const result = await marketingApi.segments();
      setSegments(result.segments);
    } catch (err) {
      onError(errorMessage(err, "Could not load saved segments."));
    } finally {
      setLoadingSegments(false);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    void loadSegments();
  }, [loadSegments]);

  // Live count — cheap, since limit=1 means the server still returns an
  // exact `total` (a Postgres `count="exact"` on the filtered query) without
  // shipping any rows.
  useEffect(() => {
    if (!expanded) return;
    let cancelled = false;
    setCountLoading(true);
    const timer = window.setTimeout(() => {
      marketingApi
        .contacts({ ...filters, limit: 1, offset: 0 })
        .then((result) => {
          if (!cancelled) setCount(result.total);
        })
        .catch(() => {
          if (!cancelled) setCount(null);
        })
        .finally(() => {
          if (!cancelled) setCountLoading(false);
        });
    }, 350);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [filters, expanded]);

  const resetForm = () => {
    setEditingId(null);
    setFilters(EMPTY_FILTERS);
    setName("");
    setCount(null);
  };

  const startNew = () => {
    resetForm();
    setExpanded(true);
  };

  const startEdit = (segment: SavedSegment) => {
    setEditingId(segment.id);
    setFilters(segment.filters ?? {});
    setName(segment.name);
    setCount(segment.last_count ?? null);
    setExpanded(true);
  };

  const save = async () => {
    const trimmed = name.trim();
    if (!trimmed) {
      onError("A segment needs a name.");
      return;
    }
    if (filtersEqual(filters, EMPTY_FILTERS)) {
      onError("Add at least one condition — an empty filter is just “All contacts”, already a rail entry.");
      return;
    }
    setSaving(true);
    try {
      if (editingId) {
        await marketingApi.updateSegment(editingId, { name: trimmed, filters });
        onNotice("Segment updated.");
      } else {
        await marketingApi.createSegment({ name: trimmed, key: slugify(trimmed), filters });
        onNotice("Segment saved.");
      }
      resetForm();
      setExpanded(false);
      void loadSegments();
    } catch (err) {
      onError(errorMessage(err, "Could not save this segment."));
    } finally {
      setSaving(false);
    }
  };

  const rerun = async (segment: SavedSegment) => {
    try {
      const result = await marketingApi.runSegment(segment.id);
      onNotice(`${segment.name}: ${result.contacts.total.toLocaleString()} contacts match right now.`);
      void loadSegments();
    } catch (err) {
      onError(errorMessage(err, "Could not re-run this segment."));
    }
  };

  const runDelete = async () => {
    if (!deleteTarget) return;
    try {
      await marketingApi.deleteSegment(deleteTarget.id);
      onNotice(`Deleted "${deleteTarget.name}".`);
      setDeleteTarget(null);
      if (editingId === deleteTarget.id) resetForm();
      void loadSegments();
    } catch (err) {
      onError(errorMessage(err, "Could not delete this segment."));
    }
  };

  const materialize = async (segment: SavedSegment, listName: string) => {
    setMaterializing(segment.id);
    try {
      const preview = await marketingApi.contacts({ ...segment.filters, limit: 1, offset: 0 });
      if (preview.total === 0) {
        onError("This segment currently matches nobody — nothing to save as a list.");
        return;
      }
      if (preview.total > MATERIALIZE_CAP) {
        onError(
          `This segment matches ${preview.total.toLocaleString()} contacts — narrow the filter below ` +
            `${MATERIALIZE_CAP.toLocaleString()} to save it as a list from here (no bulk-materialize endpoint exists yet).`,
        );
        return;
      }
      const list = await marketingApi.createList({
        key: slugify(listName) || `segment-${segment.key}`,
        name: listName,
        description: `Snapshot of the "${segment.name}" segment, saved ${new Date().toLocaleDateString()}. New matches after this point won't auto-join — re-save to refresh.`,
      });
      let added = 0;
      let offset = 0;
      // Chunked, not a single fetch-everything call — see MATERIALIZE_PAGE.
      for (;;) {
        const page = await marketingApi.contacts({ ...segment.filters, limit: MATERIALIZE_PAGE, offset });
        if (page.rows.length === 0) break;
        const outcome = await marketingApi.addMembers(
          list.list.id,
          page.rows.map((r) => r.id),
        );
        added += outcome.added + outcome.reactivated;
        offset += MATERIALIZE_PAGE;
        if (offset >= preview.total) break;
      }
      onNotice(`Saved "${listName}" as a list — ${added.toLocaleString()} contacts added (snapshot, not live).`);
      setMaterializeTarget(null);
    } catch (err) {
      onError(errorMessage(err, "Could not save this segment as a list."));
    } finally {
      setMaterializing(null);
    }
  };

  return (
    <Card
      title="Segments"
      actions={
        <button type="button" onClick={startNew} className={ghostButtonClass}>
          <span className="inline-flex items-center gap-1.5">
            <Plus className="h-3.5 w-3.5" /> New segment
          </span>
        </button>
      }
    >
      {expanded ? (
        <div className="mb-4 flex flex-col gap-3 rounded-xl border border-primary/30 p-3">
          <Field label="Name">
            <TextInput value={name} onChange={(e) => setName(e.target.value)} placeholder="e.g. Cold UK leads" autoFocus />
          </Field>
          <div className="grid gap-3 sm:grid-cols-2">
            <Field label="Email status">
              <Select
                value={filters.email_status ?? ""}
                onChange={(e) => setFilters((f) => ({ ...f, email_status: e.target.value || undefined }))}
              >
                <option value="">Any</option>
                <option value="subscribed">Subscribed</option>
                <option value="unsubscribed">Unsubscribed</option>
                <option value="bounced">Bounced</option>
                <option value="complained">Complained</option>
                <option value="invalid">Invalid</option>
              </Select>
            </Field>
            <Field label="SMS status">
              <Select
                value={filters.sms_status ?? ""}
                onChange={(e) => setFilters((f) => ({ ...f, sms_status: e.target.value || undefined }))}
              >
                <option value="">Any</option>
                <option value="subscribed">Subscribed</option>
                <option value="unsubscribed">Unsubscribed</option>
                <option value="undeliverable">Undeliverable</option>
                <option value="unknown">Unknown</option>
                <option value="no_consent">No consent</option>
              </Select>
            </Field>
            <Field label="Country" hint="Two-letter code">
              <TextInput
                value={filters.country ?? ""}
                onChange={(e) => setFilters((f) => ({ ...f, country: e.target.value.toUpperCase() || undefined }))}
                maxLength={2}
                placeholder="US"
              />
            </Field>
            <Field label="Source">
              <input
                list="segment-source-options"
                value={filters.source ?? ""}
                onChange={(e) => setFilters((f) => ({ ...f, source: e.target.value || undefined }))}
                placeholder="e.g. coaching_presale_leads"
                className={inputClass}
              />
              <datalist id="segment-source-options">
                <option value="manual" />
                <option value="csv_import" />
                {sourceOptions.map((s) => (
                  <option key={s.key} value={s.key}>
                    {s.label}
                  </option>
                ))}
              </datalist>
            </Field>
          </div>
          <div>
            <span className={labelClass}>Tags (any of)</span>
            <div className="mt-1.5">
              <TagChipInput value={filters.tags ?? []} onChange={(tags) => setFilters((f) => ({ ...f, tags }))} />
            </div>
          </div>
          <div className="flex flex-wrap items-center justify-between gap-3 border-t border-border-soft pt-3">
            <span className="text-sm text-text-secondary">
              <Users className="mr-1.5 inline h-3.5 w-3.5 text-text-muted" aria-hidden />
              {countLoading ? "Counting…" : count === null ? "—" : `${count.toLocaleString()} contacts match now`}
            </span>
            <div className="flex gap-2">
              <button
                type="button"
                onClick={() => {
                  resetForm();
                  setExpanded(false);
                }}
                className={ghostButtonClass}
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={() => onApplyFilters(filters, name.trim() || "Unsaved filter")}
                className={ghostButtonClass}
              >
                View in table
              </button>
              <button type="button" onClick={() => void save()} disabled={saving} className={primaryButtonClass}>
                <span className="inline-flex items-center gap-1.5">
                  <Save className="h-3.5 w-3.5" />
                  {saving ? "Saving…" : editingId ? "Save changes" : "Save segment"}
                </span>
              </button>
            </div>
          </div>
        </div>
      ) : null}

      {loadingSegments ? (
        <p className="text-xs text-text-muted">Loading segments…</p>
      ) : segments.length === 0 ? (
        <EmptyState
          title="No saved segments yet."
          hint="Build a filter above and save it to come back to it later."
        />
      ) : (
        <ul className="flex flex-col gap-2">
          {segments.map((segment) => (
            <li key={segment.id} className="rounded-xl border border-border-soft px-3 py-2.5">
              <div className="flex flex-wrap items-start justify-between gap-2">
                <div className="min-w-0">
                  <p className="truncate text-sm font-medium text-text-primary">{segment.name}</p>
                  <p className="text-[11px] text-text-muted">
                    {segment.last_count === null || segment.last_count === undefined
                      ? "Never run"
                      : `${segment.last_count.toLocaleString()} contacts as of ${formatDate(segment.last_run_at)}`}
                  </p>
                </div>
                <div className="flex shrink-0 flex-wrap gap-1.5">
                  <button
                    type="button"
                    onClick={() => onApplyFilters(segment.filters, segment.name)}
                    className={ghostButtonClass}
                  >
                    View
                  </button>
                  <button type="button" onClick={() => void rerun(segment)} className={ghostButtonClass}>
                    <span className="inline-flex items-center gap-1">
                      <RefreshCw className="h-3 w-3" /> Re-run
                    </span>
                  </button>
                  <button type="button" onClick={() => startEdit(segment)} className={ghostButtonClass}>
                    Edit
                  </button>
                  <button type="button" onClick={() => setMaterializeTarget(segment)} className={ghostButtonClass}>
                    Use as list…
                  </button>
                  <button
                    type="button"
                    onClick={() => setDeleteTarget(segment)}
                    className="rounded-lg border border-red-500/30 px-2 py-1 text-[11px] text-red-300"
                  >
                    <Trash2 className="h-3 w-3" />
                  </button>
                </div>
              </div>
            </li>
          ))}
        </ul>
      )}

      <ConfirmModal
        open={deleteTarget !== null}
        title={`Delete "${deleteTarget?.name ?? ""}"?`}
        confirmLabel="Delete"
        danger
        onConfirm={() => void runDelete()}
        onCancel={() => setDeleteTarget(null)}
      >
        <p>This only deletes the saved filter — nobody it currently matches is affected.</p>
      </ConfirmModal>

      {materializeTarget ? (
        <MaterializeModal
          segment={materializeTarget}
          busy={materializing === materializeTarget.id}
          onCancel={() => setMaterializeTarget(null)}
          onConfirm={(listName) => void materialize(materializeTarget, listName)}
        />
      ) : null}
    </Card>
  );
}

function MaterializeModal({
  segment,
  busy,
  onCancel,
  onConfirm,
}: {
  segment: SavedSegment;
  busy: boolean;
  onCancel: () => void;
  onConfirm: (listName: string) => void;
}) {
  const [listName, setListName] = useState(segment.name);
  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 px-4">
      <div className="w-full max-w-md rounded-2xl border border-border bg-surface p-5">
        <h3 className={cardTitleClass}>Save &ldquo;{segment.name}&rdquo; as a list</h3>
        <p className="mt-2 text-sm text-text-secondary">
          Copies everyone who matches this filter <strong>right now</strong> into a new list. This is
          a snapshot, not a live link — people who match the filter later won&rsquo;t automatically
          join; re-run this action to refresh it. Capped at {MATERIALIZE_CAP.toLocaleString()}{" "}
          contacts (no bulk endpoint exists to do this in one call for larger segments).
        </p>
        <div className="mt-3">
          <Field label="List name">
            <TextInput value={listName} onChange={(e) => setListName(e.target.value)} autoFocus />
          </Field>
        </div>
        <div className="mt-5 flex justify-end gap-2">
          <button type="button" onClick={onCancel} className={ghostButtonClass} disabled={busy}>
            Cancel
          </button>
          <button
            type="button"
            onClick={() => onConfirm(listName.trim() || segment.name)}
            disabled={busy || !listName.trim()}
            className={primaryButtonClass}
          >
            {busy ? "Saving…" : "Save as list"}
          </button>
        </div>
      </div>
    </div>
  );
}
