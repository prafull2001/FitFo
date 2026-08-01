"use client";

/**
 * Top-level Audience workspace — campaigns UX spec §2.6, replacing the
 * per-campaign `AudiencePanel` as the place contacts/lists/segments are
 * actually managed. `AudiencePanel` still exists for "which lists feed this
 * one campaign" (a narrower, campaign-scoped question); this is the
 * Attio-flavored, all-contacts workspace: a filter rail on the left, a
 * paged/selectable contact table in the middle, and a slide-over detail
 * drawer on the right.
 *
 * Naming collision, spelled out once per §1.4 of the spec: `/admin/audience`
 * (top nav) is product analytics — who activates, who sticks. This screen is
 * a different "audience" — contacts, lists, and segments for campaigns and
 * automations. The header below says so.
 *
 * Self-fetching, like the other panels in this directory (`CampaignTable`,
 * `HomeDashboard`) — no campaign/contacts props threaded in, since this is
 * meant to be the single top-level entry point the shell imports.
 *
 * 21,598 contacts means every contact query here is server-paged
 * (`limit`/`offset`) — this file never calls `contacts()` without a limit.
 */

import { useCallback, useEffect, useMemo, useState } from "react";
import {
  ArrowDown,
  ArrowUp,
  ArrowUpDown,
  ChevronDown,
  ChevronRight,
  Plus,
  Search,
  Upload,
} from "lucide-react";

import { marketingApi } from "./api";
import {
  buildCreatorOptions,
  findCreatorOption,
  PLATFORM_CREATOR_ID,
  type CreatorOption,
  type RawCoach,
} from "./CreatorSwitcher";
import { ContactDrawer, contactName } from "./ContactDrawer";
import { SegmentBuilder, TagChipInput } from "./SegmentBuilder";
import type { Campaign, Contact, ContactFilters, LeadList } from "./types";
import {
  Card,
  ConfirmModal,
  Field,
  Select,
  StatusPill,
  TextArea,
  TextInput,
  cardTitleClass,
  formatDate,
  ghostButtonClass,
  inputClass,
  labelClass,
  primaryButtonClass,
  useDebounced,
  useToasts,
  ToastStack,
} from "./ui";

const PAGE_SIZE = 25;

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

type SortKey = "name" | "email" | "country" | "source" | "created_at";

function sortRows(rows: Contact[], key: SortKey, dir: 1 | -1): Contact[] {
  const copy = [...rows];
  copy.sort((a, b) => {
    const va =
      key === "name" ? contactName(a) : key === "email" ? (a.email ?? "") : key === "country" ? (a.country ?? "") : key === "source" ? a.source : a.created_at;
    const vb =
      key === "name" ? contactName(b) : key === "email" ? (b.email ?? "") : key === "country" ? (b.country ?? "") : key === "source" ? b.source : b.created_at;
    return va < vb ? -1 * dir : va > vb ? 1 * dir : 0;
  });
  return copy;
}

export function AudienceWorkspace(): React.JSX.Element {
  const { toasts, pushOk, pushError } = useToasts();
  const onError = pushError;
  const onNotice = pushOk;

  // ---- reference data (small, fetched once) --------------------------------
  const [coaches, setCoaches] = useState<RawCoach[]>([]);
  const [lists, setLists] = useState<LeadList[]>([]);
  const [sourceOptions, setSourceOptions] = useState<{ key: string; label: string }[]>([]);
  const [totalContacts, setTotalContacts] = useState<number | null>(null);
  const [refDataVersion, setRefDataVersion] = useState(0);

  const loadRefData = useCallback(async () => {
    try {
      const [optionsRes, listsRes, totalRes] = await Promise.all([
        marketingApi.options(),
        marketingApi.lists(),
        marketingApi.contacts({ limit: 1, offset: 0 }),
      ]);
      setCoaches(optionsRes.coaches);
      setLists(listsRes.lists);
      setSourceOptions(listsRes.sources);
      setTotalContacts(totalRes.total);
    } catch (err) {
      onError(errorMessage(err, "Could not load the Audience workspace."));
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    void loadRefData();
  }, [loadRefData, refDataVersion]);

  const creatorOptions = useMemo(() => buildCreatorOptions(coaches), [coaches]);

  // ---- the one filter object that drives the table --------------------------
  const [filters, setFilters] = useState<ContactFilters>({});
  const [viewLabel, setViewLabel] = useState<string | null>(null);
  const [searchInput, setSearchInput] = useState("");
  const debouncedSearch = useDebounced(searchInput, 350);
  const [creatorSelection, setCreatorSelection] = useState("");
  const [creatorCaveat, setCreatorCaveat] = useState<string | null>(null);

  useEffect(() => {
    setFilters((f) => ({ ...f, search: debouncedSearch.trim() || undefined }));
  }, [debouncedSearch]);

  const applyCreatorSelection = (selection: string) => {
    setCreatorSelection(selection);
    if (!selection) {
      setCreatorCaveat(null);
      setFilters((f) => ({ ...f, coach_id: undefined }));
      return;
    }
    const option = creatorOptions.find((o) => o.id === selection);
    if (!option) return;
    if (option.id === PLATFORM_CREATOR_ID) {
      setCreatorCaveat(
        "FitFo (platform-wide) can't be isolated yet — the contacts API only supports \"belongs to " +
          "exactly this coach,\" not \"has no coach.\" Showing everyone; narrow with Source or Tags instead.",
      );
      setFilters((f) => ({ ...f, coach_id: undefined }));
      return;
    }
    if (option.coachIds.length > 1) {
      const first = option.coachIds[0];
      const firstName = coaches.find((c) => c.id === first)?.name ?? option.label;
      setCreatorCaveat(
        `"${option.label}" spans ${option.coachIds.length} coach ids — one contacts query can only filter ` +
          `by one at a time. Showing only ${firstName}'s contacts.`,
      );
      setFilters((f) => ({ ...f, coach_id: first }));
      return;
    }
    setCreatorCaveat(null);
    setFilters((f) => ({ ...f, coach_id: option.coachIds[0] }));
  };

  const applySegmentFilters = (next: ContactFilters, label: string) => {
    setFilters(next);
    setViewLabel(label);
    setSearchInput(next.search ?? "");
    const match = next.coach_id ? findCreatorOption(next.coach_id, creatorOptions) : undefined;
    setCreatorSelection(match?.id ?? "");
    setCreatorCaveat(null);
    setOffset(0);
  };

  const selectList = (listId: string | undefined) => {
    setViewLabel(null);
    setFilters((f) => ({ ...f, list_id: listId }));
  };

  // ---- the contact table ----------------------------------------------------
  const [rows, setRows] = useState<Contact[]>([]);
  const [total, setTotal] = useState(0);
  const [offset, setOffset] = useState(0);
  const [loading, setLoading] = useState(false);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [sortKey, setSortKey] = useState<SortKey>("created_at");
  const [sortDir, setSortDir] = useState<1 | -1>(-1);

  const loadContacts = useCallback(async () => {
    setLoading(true);
    try {
      const result = await marketingApi.contacts({ ...filters, limit: PAGE_SIZE, offset });
      setRows(result.rows);
      setTotal(result.total);
      setSelected(new Set());
    } catch (err) {
      onError(errorMessage(err, "Could not load contacts."));
    } finally {
      setLoading(false);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [JSON.stringify(filters), offset]);

  useEffect(() => {
    void loadContacts();
  }, [loadContacts]);

  useEffect(() => {
    setOffset(0);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [JSON.stringify(filters)]);

  const displayedRows = useMemo(() => sortRows(rows, sortKey, sortDir), [rows, sortKey, sortDir]);

  const toggleSort = (key: SortKey) => {
    if (sortKey === key) setSortDir((d) => (d === 1 ? -1 : 1));
    else {
      setSortKey(key);
      setSortDir(1);
    }
  };

  const toggleRow = (id: string) =>
    setSelected((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  const toggleAll = () =>
    setSelected((prev) => (prev.size === rows.length ? new Set() : new Set(rows.map((r) => r.id))));

  // ---- rail: lists ------------------------------------------------------------
  const [showNewList, setShowNewList] = useState(false);
  const [showRemoved, setShowRemoved] = useState(false);
  const [removed, setRemoved] = useState<
    { contact_id: string; removed_at: string; removed_reason?: string | null; contact?: Contact }[]
  >([]);
  const [removedLoading, setRemovedLoading] = useState(false);

  const activeList = lists.find((l) => l.id === filters.list_id);

  const loadRemoved = useCallback(async () => {
    if (!filters.list_id) return;
    setRemovedLoading(true);
    try {
      const result = await marketingApi.removedMembers(filters.list_id);
      setRemoved(result.rows);
    } catch (err) {
      onError(errorMessage(err, "Could not load removed members."));
    } finally {
      setRemovedLoading(false);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [filters.list_id]);

  useEffect(() => {
    if (showRemoved) void loadRemoved();
  }, [showRemoved, loadRemoved]);

  // ---- contact drawer -----------------------------------------------------
  const [openContactId, setOpenContactId] = useState<string | null>(null);

  // ---- bulk actions --------------------------------------------------------
  const [removeConfirm, setRemoveConfirm] = useState<string[] | null>(null);
  const [removeReason, setRemoveReason] = useState("");
  const [unsubConfirm, setUnsubConfirm] = useState<string[] | null>(null);
  const [addToListTarget, setAddToListTarget] = useState<string[] | null>(null);
  const [enrollTarget, setEnrollTarget] = useState<string[] | null>(null);
  const [bulkBusy, setBulkBusy] = useState(false);
  const [addContactOpen, setAddContactOpen] = useState(false);
  const [importOpen, setImportOpen] = useState(false);

  const runRemoveFromList = async () => {
    if (!removeConfirm || !filters.list_id) return;
    setBulkBusy(true);
    try {
      const result = await marketingApi.removeMembers(filters.list_id, removeConfirm, removeReason.trim() || undefined);
      onNotice(`Removed ${result.removed} contact${result.removed === 1 ? "" : "s"} from ${activeList?.name ?? "the list"}.`);
      setRemoveConfirm(null);
      setRemoveReason("");
      setRefDataVersion((v) => v + 1);
      void loadContacts();
    } catch (err) {
      onError(errorMessage(err, "Could not remove those contacts."));
    } finally {
      setBulkBusy(false);
    }
  };

  const runUnsubscribe = async () => {
    if (!unsubConfirm) return;
    setBulkBusy(true);
    try {
      const targets = rows.filter((r) => unsubConfirm.includes(r.id));
      for (const contact of targets) {
        if (contact.email) await marketingApi.unsubscribeContact(contact.id, "email", "bulk unsubscribe from Audience workspace");
        if (contact.phone) await marketingApi.unsubscribeContact(contact.id, "sms", "bulk unsubscribe from Audience workspace");
      }
      onNotice(`Unsubscribed ${targets.length} contact${targets.length === 1 ? "" : "s"} from every FitFo campaign, permanently.`);
      setUnsubConfirm(null);
      void loadContacts();
    } catch (err) {
      onError(errorMessage(err, "Could not unsubscribe those contacts."));
    } finally {
      setBulkBusy(false);
    }
  };

  return (
    <div className="flex flex-col gap-4">
      <div>
        <h1 className={`${cardTitleClass} text-2xl`}>Audience</h1>
        <p className="mt-1 max-w-2xl text-sm text-text-muted">
          Contacts, lists, and segments for campaigns and automations — not the product analytics
          audience view at <code className="text-text-secondary">/admin/audience</code>.
        </p>
      </div>

      <div className="flex flex-col gap-4 lg:flex-row lg:items-start">
        <aside className="flex w-full shrink-0 flex-col gap-4 lg:w-80">
          <Card
            title="Lists"
            actions={
              <button type="button" onClick={() => setShowNewList((v) => !v)} className={ghostButtonClass}>
                <span className="inline-flex items-center gap-1.5">
                  <Plus className="h-3.5 w-3.5" /> New list
                </span>
              </button>
            }
          >
            {showNewList ? (
              <NewListForm
                sourceOptions={sourceOptions}
                onCancel={() => setShowNewList(false)}
                onCreated={(list) => {
                  setShowNewList(false);
                  onNotice("List created.");
                  setRefDataVersion((v) => v + 1);
                  selectList(list.id);
                }}
                onError={onError}
              />
            ) : null}
            <ul className="mt-2 flex flex-col gap-1">
              <RailRow
                label="All contacts"
                count={totalContacts}
                active={!filters.list_id}
                onClick={() => selectList(undefined)}
              />
              {lists.map((list) => (
                <RailRow
                  key={list.id}
                  label={list.name}
                  count={list.member_count ?? null}
                  active={filters.list_id === list.id}
                  badge={list.segment_key ? "segment" : undefined}
                  onClick={() => selectList(list.id)}
                />
              ))}
            </ul>
          </Card>

          <Card title="Filters">
            <div className="flex flex-col gap-3">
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
                  list="audience-source-options"
                  value={filters.source ?? ""}
                  onChange={(e) => setFilters((f) => ({ ...f, source: e.target.value || undefined }))}
                  placeholder="e.g. coaching_presale_leads"
                  className={inputClass}
                />
                <datalist id="audience-source-options">
                  <option value="manual" />
                  <option value="csv_import" />
                  {sourceOptions.map((s) => (
                    <option key={s.key} value={s.key}>
                      {s.label}
                    </option>
                  ))}
                </datalist>
              </Field>
              <div>
                <span className={labelClass}>Tags (any of)</span>
                <div className="mt-1.5">
                  <TagChipInput
                    value={filters.tags ?? []}
                    onChange={(tags) => setFilters((f) => ({ ...f, tags: tags.length ? tags : undefined }))}
                  />
                </div>
              </div>
              <Field label="Creator" hint="Contacts now carry a real coach_id — see the note below for two known gaps.">
                <Select value={creatorSelection} onChange={(e) => applyCreatorSelection(e.target.value)}>
                  <option value="">All creators</option>
                  {creatorOptions.map((option: CreatorOption) => (
                    <option key={option.id} value={option.id}>
                      {option.label}
                    </option>
                  ))}
                </Select>
              </Field>
              {creatorCaveat ? <p className="text-[11px] leading-snug text-amber-300">{creatorCaveat}</p> : null}
            </div>
          </Card>

          <SegmentBuilder sourceOptions={sourceOptions} onApplyFilters={applySegmentFilters} onError={onError} onNotice={onNotice} />
        </aside>

        <main className="min-w-0 flex-1">
          <Card>
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="min-w-0">
                <p className="text-sm font-medium text-text-primary">
                  {viewLabel ? `Viewing: ${viewLabel}` : activeList ? activeList.name : "All contacts"}
                </p>
                {activeList?.segment_key ? (
                  <p className="mt-0.5 text-[11px] text-amber-300">
                    Backed by app segment &ldquo;{activeList.segment_key}&rdquo; — a snapshot, not a live
                    view. Last synced {formatDate(activeList.segment_synced_at)}
                    {typeof activeList.segment_last_count === "number" ? `, ${activeList.segment_last_count.toLocaleString()} resolved` : ""}
                    . Refreshing it isn&rsquo;t wired up in this UI yet.
                  </p>
                ) : null}
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <div className="relative">
                  <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-text-muted" />
                  <input
                    value={searchInput}
                    onChange={(e) => setSearchInput(e.target.value)}
                    placeholder="Name, email, or phone…"
                    className={`${inputClass} w-56 pl-8`}
                  />
                </div>
                <button type="button" onClick={() => setAddContactOpen(true)} className={ghostButtonClass}>
                  <span className="inline-flex items-center gap-1.5">
                    <Plus className="h-3.5 w-3.5" /> Add contact
                  </span>
                </button>
                <button type="button" onClick={() => setImportOpen(true)} className={ghostButtonClass}>
                  <span className="inline-flex items-center gap-1.5">
                    <Upload className="h-3.5 w-3.5" /> Import
                  </span>
                </button>
              </div>
            </div>

            {selected.size > 0 ? (
              <div className="mt-3 flex flex-wrap items-center gap-2 rounded-xl border border-primary/30 bg-primary-soft/40 px-3 py-2">
                <span className="text-xs font-medium text-text-primary">{selected.size} selected</span>
                {filters.list_id ? (
                  <button
                    type="button"
                    onClick={() => setRemoveConfirm(Array.from(selected))}
                    disabled={bulkBusy}
                    className={ghostButtonClass}
                  >
                    Remove from list
                  </button>
                ) : null}
                <button type="button" onClick={() => setAddToListTarget(Array.from(selected))} disabled={bulkBusy} className={ghostButtonClass}>
                  Add to list…
                </button>
                <button type="button" onClick={() => setEnrollTarget(Array.from(selected))} disabled={bulkBusy} className={ghostButtonClass}>
                  Enroll in campaign…
                </button>
                <button
                  type="button"
                  onClick={() => setUnsubConfirm(Array.from(selected))}
                  disabled={bulkBusy}
                  className="rounded-lg border border-red-500/40 px-3 py-1.5 text-xs font-medium text-red-300 disabled:opacity-40"
                >
                  Unsubscribe
                </button>
              </div>
            ) : null}

            <div className="mt-3 overflow-x-auto">
              <table className="w-full min-w-[820px] text-left text-xs">
                <thead>
                  <tr className="text-text-muted">
                    <th className="w-8 pb-2 pr-2">
                      <input type="checkbox" checked={rows.length > 0 && selected.size === rows.length} onChange={toggleAll} />
                    </th>
                    <SortableHeader label="Name" sortKey="name" active={sortKey} dir={sortDir} onClick={toggleSort} />
                    <SortableHeader label="Email" sortKey="email" active={sortKey} dir={sortDir} onClick={toggleSort} />
                    <th className="pb-2 pr-3 font-medium">Phone</th>
                    <SortableHeader label="Country" sortKey="country" active={sortKey} dir={sortDir} onClick={toggleSort} />
                    <SortableHeader label="Source" sortKey="source" active={sortKey} dir={sortDir} onClick={toggleSort} />
                    <th className="pb-2 pr-3 font-medium">Creator</th>
                    <SortableHeader label="Created" sortKey="created_at" active={sortKey} dir={sortDir} onClick={toggleSort} />
                  </tr>
                </thead>
                <tbody>
                  {displayedRows.map((contact) => {
                    const creator = findCreatorOption(contact.coach_id, creatorOptions);
                    return (
                      <tr
                        key={contact.id}
                        className="cursor-pointer border-t border-border-soft hover:bg-surface-muted/40"
                        onClick={() => setOpenContactId(contact.id)}
                      >
                        <td className="py-2 pr-2" onClick={(e) => e.stopPropagation()}>
                          <input type="checkbox" checked={selected.has(contact.id)} onChange={() => toggleRow(contact.id)} />
                        </td>
                        <td className="max-w-[160px] truncate py-2 pr-3 text-text-primary">{contactName(contact)}</td>
                        <td className="py-2 pr-3">
                          {contact.email ? (
                            <div className="flex flex-col gap-1">
                              <span className="truncate text-text-secondary">{contact.email}</span>
                              <StatusPill status={contact.email_status} />
                            </div>
                          ) : (
                            <span className="text-text-muted">—</span>
                          )}
                        </td>
                        <td className="py-2 pr-3">
                          {contact.phone ? (
                            <div className="flex flex-col gap-1">
                              <span className="truncate text-text-secondary">{contact.phone}</span>
                              <StatusPill status={contact.sms_status} />
                            </div>
                          ) : (
                            <span className="text-text-muted">—</span>
                          )}
                        </td>
                        <td className="py-2 pr-3 text-text-muted">{contact.country ?? "—"}</td>
                        <td className="py-2 pr-3 text-text-muted">{contact.source}</td>
                        <td className="py-2 pr-3 text-text-muted">{creator ? creator.label : "FitFo"}</td>
                        <td className="py-2 text-text-muted">{formatDate(contact.created_at)}</td>
                      </tr>
                    );
                  })}
                  {displayedRows.length === 0 && !loading ? (
                    <tr>
                      <td colSpan={8} className="py-6 text-center text-text-muted">
                        No contacts match.
                      </td>
                    </tr>
                  ) : null}
                </tbody>
              </table>
            </div>
            <p className="mt-1.5 text-[11px] text-text-muted">
              Sorting reorders only the {displayedRows.length} contacts loaded on this page — the API
              always pages newest-first, so it doesn&rsquo;t change what page you&rsquo;re on.
            </p>

            <div className="mt-3 flex items-center justify-between gap-3">
              <span className="text-[11px] text-text-muted">
                {total > 0 ? `${offset + 1}–${Math.min(offset + PAGE_SIZE, total)} of ${total.toLocaleString()}` : loading ? "Loading…" : "0 of 0"}
              </span>
              <div className="flex gap-2">
                <button type="button" onClick={() => setOffset((o) => Math.max(0, o - PAGE_SIZE))} disabled={offset === 0 || loading} className={ghostButtonClass}>
                  Prev
                </button>
                <button type="button" onClick={() => setOffset((o) => o + PAGE_SIZE)} disabled={offset + PAGE_SIZE >= total || loading} className={ghostButtonClass}>
                  Next
                </button>
              </div>
            </div>

            {filters.list_id ? (
              <div className="mt-4 border-t border-border-soft pt-4">
                <button
                  type="button"
                  onClick={() => setShowRemoved((v) => !v)}
                  className="inline-flex items-center gap-1.5 text-xs font-medium text-text-secondary hover:text-text-primary"
                >
                  {showRemoved ? <ChevronDown className="h-3.5 w-3.5" /> : <ChevronRight className="h-3.5 w-3.5" />}
                  Removed from this list
                </button>
                {showRemoved ? (
                  removedLoading ? (
                    <p className="mt-2 text-xs text-text-muted">Loading…</p>
                  ) : removed.length === 0 ? (
                    <p className="mt-2 text-xs text-text-muted">Nobody has been removed from this list.</p>
                  ) : (
                    <ul className="mt-2 flex flex-col gap-1 text-xs text-text-secondary">
                      {removed.map((r) => (
                        <li key={r.contact_id} className="flex items-center justify-between border-t border-border-soft py-1.5">
                          <span>{contactName(r.contact)}</span>
                          <span className="text-text-muted">
                            {formatDate(r.removed_at)} · {r.removed_reason ?? "—"}
                          </span>
                        </li>
                      ))}
                    </ul>
                  )
                ) : null}
              </div>
            ) : null}
          </Card>
        </main>
      </div>

      <ContactDrawer
        contactId={openContactId}
        coaches={coaches}
        onClose={() => setOpenContactId(null)}
        onChanged={() => void loadContacts()}
        onError={onError}
        onNotice={onNotice}
      />

      <ConfirmModal
        open={removeConfirm !== null}
        title={`Remove ${removeConfirm?.length ?? 0} contact${removeConfirm?.length === 1 ? "" : "s"} from ${activeList?.name ?? "this list"}?`}
        confirmLabel="Remove"
        busy={bulkBusy}
        onConfirm={() => void runRemoveFromList()}
        onCancel={() => {
          setRemoveConfirm(null);
          setRemoveReason("");
        }}
      >
        <p>They stay in the system and can be re-added later. This does not unsubscribe them.</p>
        <Field label="Reason">
          <TextInput value={removeReason} onChange={(e) => setRemoveReason(e.target.value)} placeholder="e.g. requested manual removal" />
        </Field>
      </ConfirmModal>

      <ConfirmModal
        open={unsubConfirm !== null}
        title={`Unsubscribe ${unsubConfirm?.length ?? 0} contact${unsubConfirm?.length === 1 ? "" : "s"}?`}
        confirmLabel="Unsubscribe"
        danger
        busy={bulkBusy}
        onConfirm={() => void runUnsubscribe()}
        onCancel={() => setUnsubConfirm(null)}
      >
        <p>
          This suppresses every selected contact across <strong>every FitFo campaign, permanently</strong> —
          on every channel they have an address for. It is not the same as removing them from a
          list, which only stops this one list&rsquo;s sends and can be undone.
        </p>
      </ConfirmModal>

      {addToListTarget ? (
        <AddToListModal
          contactIds={addToListTarget}
          lists={lists}
          onCancel={() => setAddToListTarget(null)}
          onDone={(message) => {
            onNotice(message);
            setAddToListTarget(null);
            setRefDataVersion((v) => v + 1);
          }}
          onError={onError}
        />
      ) : null}

      {enrollTarget ? (
        <EnrollModal
          contactIds={enrollTarget}
          onCancel={() => setEnrollTarget(null)}
          onDone={(message) => {
            onNotice(message);
            setEnrollTarget(null);
          }}
          onError={onError}
        />
      ) : null}

      {addContactOpen ? (
        <AddContactModal
          lists={lists}
          defaultListId={filters.list_id}
          onCancel={() => setAddContactOpen(false)}
          onDone={() => {
            onNotice("Contact added.");
            setAddContactOpen(false);
            setRefDataVersion((v) => v + 1);
            void loadContacts();
          }}
          onError={onError}
        />
      ) : null}

      {importOpen ? (
        <ImportModal
          lists={lists}
          defaultListId={filters.list_id}
          onCancel={() => setImportOpen(false)}
          onDone={(message) => {
            onNotice(message);
            setRefDataVersion((v) => v + 1);
            void loadContacts();
          }}
          onError={onError}
        />
      ) : null}

      <ToastStack toasts={toasts} />
    </div>
  );
}

function RailRow({
  label,
  count,
  active,
  badge,
  onClick,
}: {
  label: string;
  count: number | null;
  active: boolean;
  badge?: string;
  onClick: () => void;
}) {
  return (
    <li>
      <button
        type="button"
        onClick={onClick}
        className={`flex w-full items-center justify-between gap-2 rounded-lg px-2.5 py-2 text-left text-sm ${
          active ? "bg-primary-soft text-primary-soft-text" : "text-text-secondary hover:bg-surface-muted hover:text-text-primary"
        }`}
      >
        <span className="min-w-0 truncate">
          {label}
          {badge ? <span className="ml-1.5 rounded-full bg-surface-muted px-1.5 py-0.5 text-[9px] uppercase text-text-muted">{badge}</span> : null}
        </span>
        <span className="shrink-0 text-[11px] text-text-muted">{count === null ? "—" : count.toLocaleString()}</span>
      </button>
    </li>
  );
}

function SortableHeader({
  label,
  sortKey,
  active,
  dir,
  onClick,
}: {
  label: string;
  sortKey: SortKey;
  active: SortKey;
  dir: 1 | -1;
  onClick: (key: SortKey) => void;
}) {
  const isActive = active === sortKey;
  const Icon = isActive ? (dir === 1 ? ArrowUp : ArrowDown) : ArrowUpDown;
  return (
    <th className="pb-2 pr-3 font-medium">
      <button type="button" onClick={() => onClick(sortKey)} className="inline-flex items-center gap-1 hover:text-text-primary">
        {label}
        <Icon className={`h-3 w-3 ${isActive ? "text-text-primary" : "text-text-muted/60"}`} />
      </button>
    </th>
  );
}

function NewListForm({
  sourceOptions,
  onCancel,
  onCreated,
  onError,
}: {
  sourceOptions: { key: string; label: string }[];
  onCancel: () => void;
  onCreated: (list: LeadList) => void;
  onError: (message: string) => void;
}) {
  const [name, setName] = useState("");
  const [key, setKey] = useState("");
  const [keyEdited, setKeyEdited] = useState(false);
  const [autoSources, setAutoSources] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);

  const toggle = (k: string) => setAutoSources((prev) => (prev.includes(k) ? prev.filter((x) => x !== k) : [...prev, k]));

  const submit = async () => {
    const trimmedName = name.trim();
    const finalKey = key.trim() || slugify(trimmedName);
    if (!trimmedName || !finalKey) {
      onError("A list needs a name and a key.");
      return;
    }
    setBusy(true);
    try {
      const result = await marketingApi.createList({ key: finalKey, name: trimmedName, auto_sources: autoSources });
      onCreated(result.list);
    } catch (err) {
      onError(errorMessage(err, "Could not create list."));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="mb-3 flex flex-col gap-3 rounded-xl border border-primary/30 p-3">
      <Field label="Name">
        <TextInput
          value={name}
          onChange={(e) => {
            setName(e.target.value);
            if (!keyEdited) setKey(slugify(e.target.value));
          }}
          placeholder="Cold leads — August"
          autoFocus
        />
      </Field>
      <Field label="Key">
        <TextInput
          value={key}
          onChange={(e) => {
            setKey(e.target.value);
            setKeyEdited(true);
          }}
          placeholder="cold-leads-august"
        />
      </Field>
      {sourceOptions.length > 0 ? (
        <div>
          <span className={labelClass}>Auto sources</span>
          <div className="mt-1.5 flex flex-col gap-1.5">
            {sourceOptions.map((opt) => (
              <label key={opt.key} className="flex items-center gap-2 text-sm text-text-secondary">
                <input type="checkbox" checked={autoSources.includes(opt.key)} onChange={() => toggle(opt.key)} />
                {opt.label}
              </label>
            ))}
          </div>
        </div>
      ) : null}
      <div className="flex justify-end gap-2">
        <button type="button" onClick={onCancel} className={ghostButtonClass} disabled={busy}>
          Cancel
        </button>
        <button type="button" onClick={() => void submit()} className={primaryButtonClass} disabled={busy || !name.trim()}>
          {busy ? "Creating…" : "Create list"}
        </button>
      </div>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Bulk-action / creation modals — top-level (not nested closures) so their
// own state (a picked list, a typed name, a loading campaign list) survives
// re-renders of `AudienceWorkspace` itself, which happens on every filter
// keystroke and every contact-table refetch.
// ---------------------------------------------------------------------------

function AddToListModal({
  contactIds,
  lists,
  onCancel,
  onDone,
  onError,
}: {
  contactIds: string[];
  lists: LeadList[];
  onCancel: () => void;
  onDone: (message: string) => void;
  onError: (message: string) => void;
}) {
  const [target, setTarget] = useState("");
  const [creatingNew, setCreatingNew] = useState(false);
  const [newName, setNewName] = useState("");
  const [busy, setBusy] = useState(false);

  const submit = async () => {
    setBusy(true);
    try {
      let listId = target;
      if (creatingNew) {
        if (!newName.trim()) {
          onError("Name the new list first.");
          setBusy(false);
          return;
        }
        const created = await marketingApi.createList({ key: slugify(newName), name: newName.trim() });
        listId = created.list.id;
      }
      if (!listId) {
        onError("Pick a list, or create a new one.");
        setBusy(false);
        return;
      }
      const outcome = await marketingApi.addMembers(listId, contactIds);
      const count = outcome.added + outcome.reactivated;
      onDone(`Added ${count} contact${count === 1 ? "" : "s"} to the list.`);
    } catch (err) {
      onError(errorMessage(err, "Could not add those contacts to a list."));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 px-4">
      <div className="w-full max-w-md rounded-2xl border border-border bg-surface p-5">
        <h3 className={cardTitleClass}>
          Add {contactIds.length} contact{contactIds.length === 1 ? "" : "s"} to a list
        </h3>
        <div className="mt-3 flex flex-col gap-3">
          {!creatingNew ? (
            <Field label="List">
              <Select value={target} onChange={(e) => setTarget(e.target.value)}>
                <option value="">Choose a list…</option>
                {lists.map((l) => (
                  <option key={l.id} value={l.id}>
                    {l.name}
                  </option>
                ))}
              </Select>
            </Field>
          ) : (
            <Field label="New list name">
              <TextInput value={newName} onChange={(e) => setNewName(e.target.value)} autoFocus />
            </Field>
          )}
          <button type="button" onClick={() => setCreatingNew((v) => !v)} className="self-start text-xs text-primary underline">
            {creatingNew ? "Pick an existing list instead" : "Create a new list instead"}
          </button>
        </div>
        <div className="mt-5 flex justify-end gap-2">
          <button type="button" onClick={onCancel} className={ghostButtonClass} disabled={busy}>
            Cancel
          </button>
          <button type="button" onClick={() => void submit()} className={primaryButtonClass} disabled={busy}>
            {busy ? "Adding…" : "Add"}
          </button>
        </div>
      </div>
    </div>
  );
}

function EnrollModal({
  contactIds,
  onCancel,
  onDone,
  onError,
}: {
  contactIds: string[];
  onCancel: () => void;
  onDone: (message: string) => void;
  onError: (message: string) => void;
}) {
  const [campaigns, setCampaigns] = useState<Campaign[] | null>(null);
  const [campaignId, setCampaignId] = useState("");
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    marketingApi
      .campaigns()
      .then((res) => setCampaigns(res.campaigns))
      .catch((err) => onError(errorMessage(err, "Could not load campaigns.")));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const submit = async () => {
    if (!campaignId) {
      onError("Pick a campaign to enroll into.");
      return;
    }
    setBusy(true);
    try {
      const result = await marketingApi.enroll(campaignId, { contact_ids: contactIds });
      onDone(`Enrolled ${result.enrolled}, skipped ${result.skipped}.`);
    } catch (err) {
      onError(errorMessage(err, "Could not enroll those contacts."));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 px-4">
      <div className="w-full max-w-md rounded-2xl border border-border bg-surface p-5">
        <h3 className={cardTitleClass}>
          Enroll {contactIds.length} contact{contactIds.length === 1 ? "" : "s"} in a campaign
        </h3>
        <div className="mt-3">
          <Field label="Campaign">
            <Select value={campaignId} onChange={(e) => setCampaignId(e.target.value)} disabled={!campaigns}>
              <option value="">{campaigns ? "Choose a campaign…" : "Loading…"}</option>
              {(campaigns ?? []).map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name} ({c.status})
                </option>
              ))}
            </Select>
          </Field>
        </div>
        <div className="mt-5 flex justify-end gap-2">
          <button type="button" onClick={onCancel} className={ghostButtonClass} disabled={busy}>
            Cancel
          </button>
          <button type="button" onClick={() => void submit()} className={primaryButtonClass} disabled={busy || !campaignId}>
            {busy ? "Enrolling…" : "Enroll"}
          </button>
        </div>
      </div>
    </div>
  );
}

function AddContactModal({
  lists,
  defaultListId,
  onCancel,
  onDone,
  onError,
}: {
  lists: LeadList[];
  defaultListId?: string;
  onCancel: () => void;
  onDone: () => void;
  onError: (message: string) => void;
}) {
  const [email, setEmail] = useState("");
  const [phone, setPhone] = useState("");
  const [name, setName] = useState("");
  const [country, setCountry] = useState("");
  const [listId, setListId] = useState(defaultListId ?? "");
  const [busy, setBusy] = useState(false);

  const submit = async () => {
    if (!email.trim() && !phone.trim()) {
      onError("A contact needs an email address or a phone number.");
      return;
    }
    setBusy(true);
    try {
      await marketingApi.createContact({
        email: email.trim() || undefined,
        phone: phone.trim() || undefined,
        name: name.trim() || undefined,
        country: country.trim().toUpperCase() || undefined,
        list_id: listId || undefined,
      });
      onDone();
    } catch (err) {
      onError(errorMessage(err, "Could not create this contact."));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 px-4">
      <div className="w-full max-w-md rounded-2xl border border-border bg-surface p-5">
        <h3 className={cardTitleClass}>Add a contact</h3>
        <div className="mt-3 grid gap-3 sm:grid-cols-2">
          <Field label="Email">
            <TextInput value={email} onChange={(e) => setEmail(e.target.value)} placeholder="person@email.com" />
          </Field>
          <Field label="Phone">
            <TextInput value={phone} onChange={(e) => setPhone(e.target.value)} placeholder="+19175551234" />
          </Field>
          <Field label="Name">
            <TextInput value={name} onChange={(e) => setName(e.target.value)} placeholder="Jane Doe" />
          </Field>
          <Field label="Country" hint="Two-letter code">
            <TextInput value={country} onChange={(e) => setCountry(e.target.value)} maxLength={2} placeholder="US" />
          </Field>
          <div className="sm:col-span-2">
            <Field label="Add to list" hint="Optional — a contact doesn't need a list.">
              <Select value={listId} onChange={(e) => setListId(e.target.value)}>
                <option value="">No list</option>
                {lists.map((l) => (
                  <option key={l.id} value={l.id}>
                    {l.name}
                  </option>
                ))}
              </Select>
            </Field>
          </div>
        </div>
        <div className="mt-5 flex justify-end gap-2">
          <button type="button" onClick={onCancel} className={ghostButtonClass} disabled={busy}>
            Cancel
          </button>
          <button type="button" onClick={() => void submit()} className={primaryButtonClass} disabled={busy}>
            {busy ? "Adding…" : "Add contact"}
          </button>
        </div>
      </div>
    </div>
  );
}

function ImportModal({
  lists,
  defaultListId,
  onCancel,
  onDone,
  onError,
}: {
  lists: LeadList[];
  defaultListId?: string;
  onCancel: () => void;
  onDone: (message: string) => void;
  onError: (message: string) => void;
}) {
  const [listId, setListId] = useState(defaultListId ?? "");
  const [creatingNew, setCreatingNew] = useState(!defaultListId && lists.length === 0);
  const [newName, setNewName] = useState("");
  const [text, setText] = useState("");
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<{ imported: number; skipped: number } | null>(null);

  const submit = async () => {
    if (!text.trim()) {
      onError("Paste some contacts first.");
      return;
    }
    setBusy(true);
    try {
      let targetListId = listId;
      if (creatingNew) {
        if (!newName.trim()) {
          onError("Name the new list first.");
          setBusy(false);
          return;
        }
        const created = await marketingApi.createList({ key: slugify(newName), name: newName.trim() });
        targetListId = created.list.id;
      }
      if (!targetListId) {
        onError("Pick a list to import into, or create a new one.");
        setBusy(false);
        return;
      }
      const outcome = await marketingApi.importContacts(targetListId, { text });
      setResult(outcome);
    } catch (err) {
      onError(errorMessage(err, "Import failed."));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 px-4">
      <div className="w-full max-w-lg rounded-2xl border border-border bg-surface p-5">
        <h3 className={cardTitleClass}>Import contacts</h3>
        {!result ? (
          <>
            <div className="mt-3 flex flex-col gap-3">
              {!creatingNew ? (
                <Field label="Into list">
                  <Select value={listId} onChange={(e) => setListId(e.target.value)}>
                    <option value="">Choose a list…</option>
                    {lists.map((l) => (
                      <option key={l.id} value={l.id}>
                        {l.name}
                      </option>
                    ))}
                  </Select>
                </Field>
              ) : (
                <Field label="New list name">
                  <TextInput value={newName} onChange={(e) => setNewName(e.target.value)} autoFocus />
                </Field>
              )}
              {lists.length > 0 ? (
                <button type="button" onClick={() => setCreatingNew((v) => !v)} className="self-start text-xs text-primary underline">
                  {creatingNew ? "Pick an existing list instead" : "Create a new list instead"}
                </button>
              ) : null}
            </div>
            <p className="mt-3 text-xs text-text-muted">
              Paste a CSV with headers (email, phone, name, …), or one email or phone number per line.
            </p>
            <TextArea
              value={text}
              onChange={(e) => setText(e.target.value)}
              rows={8}
              placeholder={"email,name\njane@example.com,Jane Doe\n+19175551234,"}
              className="mt-2 resize-y font-mono text-xs"
            />
          </>
        ) : (
          <p className="mt-3 text-sm text-text-secondary">
            Imported <span className="font-semibold text-text-primary">{result.imported}</span>, skipped{" "}
            <span className="font-semibold text-text-primary">{result.skipped}</span>.
          </p>
        )}
        <div className="mt-4 flex justify-end gap-2">
          <button
            type="button"
            onClick={() => {
              if (result) onDone(`Imported ${result.imported}, skipped ${result.skipped}.`);
              else onCancel();
            }}
            className={ghostButtonClass}
          >
            {result ? "Done" : "Cancel"}
          </button>
          {!result ? (
            <button type="button" onClick={() => void submit()} disabled={busy || !text.trim()} className={primaryButtonClass}>
              {busy ? "Importing…" : "Import"}
            </button>
          ) : null}
        </div>
      </div>
    </div>
  );
}
