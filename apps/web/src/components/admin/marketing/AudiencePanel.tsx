"use client";

/**
 * Lists, contacts, and enrollments for one campaign.
 *
 * Removals and unsubscribes are never destructive here — a list removal
 * keeps the row (`removedMembers`) and an unsubscribe suppresses the person
 * everywhere, not just on this list — so "why did this person stop getting
 * emails" stays answerable from this screen alone.
 */

import { useCallback, useEffect, useMemo, useState } from "react";

import { marketingApi } from "./api";
import type { Contact, Enrollment, LeadList, Campaign } from "./types";
import {
  Card,
  ConfirmModal,
  EmptyState,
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
} from "./ui";
import { ChevronDown, ChevronRight, Plus, RefreshCw, Upload } from "lucide-react";

const PAGE_SIZE = 25;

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

function contactName(contact: Contact | undefined | null): string {
  if (!contact) return "—";
  return (
    contact.full_name ||
    [contact.first_name, contact.last_name].filter(Boolean).join(" ") ||
    contact.email ||
    contact.phone ||
    "—"
  );
}

export function AudiencePanel(props: {
  campaign: Campaign;
  lists: LeadList[];
  onRefresh: () => void;
  onError: (message: string) => void;
  onNotice: (message: string) => void;
}): React.JSX.Element {
  const { campaign, lists, onRefresh, onError, onNotice } = props;

  const [sourceOptions, setSourceOptions] = useState<{ key: string; label: string }[]>([]);
  useEffect(() => {
    let cancelled = false;
    marketingApi
      .lists()
      .then((res) => {
        if (!cancelled) setSourceOptions(res.sources);
      })
      .catch((err) => {
        if (!cancelled) onError(errorMessage(err, "Could not load lead sources."));
      });
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const sourceLabel = useMemo(() => {
    const map = new Map(sourceOptions.map((s) => [s.key, s.label]));
    return (key: string) => map.get(key) ?? key;
  }, [sourceOptions]);

  const [showNewList, setShowNewList] = useState(false);
  const [editingListId, setEditingListId] = useState<string | null>(null);
  const [importListId, setImportListId] = useState<string | null>(null);
  const [listBusyId, setListBusyId] = useState<string | null>(null);

  const [selectedListId, setSelectedListId] = useState<string>(lists[0]?.id ?? "");
  useEffect(() => {
    if (!lists.some((l) => l.id === selectedListId)) {
      setSelectedListId(lists[0]?.id ?? "");
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [lists]);

  const syncList = async (listId: string) => {
    setListBusyId(listId);
    try {
      const result = await marketingApi.syncList(listId);
      if (result.error) {
        onError("Could not verify who has already bought, so no leads were added this time.");
      } else {
        onNotice(`Synced — ${Number(result.added ?? 0)} added of ${Number(result.scanned ?? 0)} scanned.`);
      }
      onRefresh();
    } catch (err) {
      onError(errorMessage(err, "Could not sync this list."));
    } finally {
      setListBusyId(null);
    }
  };

  return (
    <div className="flex flex-col gap-6">
      <Card
        title="Lists"
        actions={
          <button
            type="button"
            onClick={() => setShowNewList((v) => !v)}
            className={primaryButtonClass}
          >
            <span className="inline-flex items-center gap-1.5">
              <Plus className="h-3.5 w-3.5" /> New list
            </span>
          </button>
        }
      >
        {showNewList ? (
          <NewListForm
            campaignId={campaign.id}
            sourceOptions={sourceOptions}
            onCancel={() => setShowNewList(false)}
            onCreated={() => {
              setShowNewList(false);
              onNotice("List created.");
              onRefresh();
            }}
            onError={onError}
          />
        ) : null}

        {lists.length === 0 ? (
          <EmptyState
            title="No lists attached yet."
            hint="Create a list to give this campaign an audience."
          />
        ) : (
          <ul className="mt-3 flex flex-col gap-2">
            {lists.map((list) => (
              <li key={list.id} className="rounded-2xl border border-border px-4 py-3">
                {editingListId === list.id ? (
                  <EditListForm
                    list={list}
                    sourceOptions={sourceOptions}
                    onCancel={() => setEditingListId(null)}
                    onSaved={() => {
                      setEditingListId(null);
                      onNotice("List updated.");
                      onRefresh();
                    }}
                    onError={onError}
                  />
                ) : (
                  <>
                    <div className="flex flex-wrap items-start justify-between gap-3">
                      <div className="min-w-0">
                        <p className="font-display text-sm font-bold text-text-primary">
                          {list.name}
                        </p>
                        <p className="truncate font-mono text-[11px] text-text-muted">
                          {list.key}
                        </p>
                      </div>
                      <span className="shrink-0 rounded-full border border-border-soft px-2 py-0.5 text-[11px] text-text-secondary">
                        {(list.member_count ?? 0).toLocaleString()} members
                      </span>
                    </div>
                    {list.auto_sources.length > 0 ? (
                      <div className="mt-2 flex flex-wrap gap-1.5">
                        {list.auto_sources.map((key) => (
                          <span
                            key={key}
                            className="rounded-full bg-surface-muted px-2 py-0.5 text-[11px] text-text-secondary"
                          >
                            {sourceLabel(key)}
                          </span>
                        ))}
                      </div>
                    ) : null}
                    <div className="mt-3 flex flex-wrap gap-2">
                      <button
                        type="button"
                        onClick={() => void syncList(list.id)}
                        disabled={listBusyId === list.id}
                        className={ghostButtonClass}
                      >
                        <span className="inline-flex items-center gap-1.5">
                          <RefreshCw className="h-3.5 w-3.5" />
                          {listBusyId === list.id ? "Syncing…" : "Sync now"}
                        </span>
                      </button>
                      <button
                        type="button"
                        onClick={() => setEditingListId(list.id)}
                        className={ghostButtonClass}
                      >
                        Edit
                      </button>
                      <button
                        type="button"
                        onClick={() => setImportListId(list.id)}
                        className={ghostButtonClass}
                      >
                        <span className="inline-flex items-center gap-1.5">
                          <Upload className="h-3.5 w-3.5" /> Import
                        </span>
                      </button>
                    </div>
                  </>
                )}
              </li>
            ))}
          </ul>
        )}
      </Card>

      {importListId ? (
        <ImportContactsModal
          listId={importListId}
          listName={lists.find((l) => l.id === importListId)?.name ?? "this list"}
          onClose={() => setImportListId(null)}
          onImported={() => onRefresh()}
          onError={onError}
        />
      ) : null}

      <ContactsSection
        campaign={campaign}
        lists={lists}
        selectedListId={selectedListId}
        onSelectList={setSelectedListId}
        onRefresh={onRefresh}
        onError={onError}
        onNotice={onNotice}
      />

      <EnrollmentsSection campaign={campaign} onError={onError} />
    </div>
  );
}

// ---------------------------------------------------------------------------
// New / edit list
// ---------------------------------------------------------------------------

function SourceCheckboxes({
  sourceOptions,
  selected,
  onToggle,
}: {
  sourceOptions: { key: string; label: string }[];
  selected: string[];
  onToggle: (key: string) => void;
}) {
  if (sourceOptions.length === 0) {
    return <p className="text-xs text-text-muted">Loading lead sources…</p>;
  }
  return (
    <div className="flex flex-col gap-1.5">
      {sourceOptions.map((opt) => (
        <label key={opt.key} className="flex items-center gap-2 text-sm text-text-secondary">
          <input
            type="checkbox"
            checked={selected.includes(opt.key)}
            onChange={() => onToggle(opt.key)}
          />
          {opt.label}
        </label>
      ))}
    </div>
  );
}

function NewListForm({
  campaignId,
  sourceOptions,
  onCancel,
  onCreated,
  onError,
}: {
  campaignId: string;
  sourceOptions: { key: string; label: string }[];
  onCancel: () => void;
  onCreated: () => void;
  onError: (message: string) => void;
}) {
  const [name, setName] = useState("");
  const [key, setKey] = useState("");
  const [keyEdited, setKeyEdited] = useState(false);
  const [autoSources, setAutoSources] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);

  const toggle = (k: string) =>
    setAutoSources((prev) => (prev.includes(k) ? prev.filter((x) => x !== k) : [...prev, k]));

  const submit = async () => {
    const trimmedName = name.trim();
    const finalKey = key.trim() || slugify(trimmedName);
    if (!trimmedName || !finalKey) {
      onError("A list needs a name and a key.");
      return;
    }
    setBusy(true);
    try {
      await marketingApi.createList({
        key: finalKey,
        name: trimmedName,
        campaign_id: campaignId,
        auto_sources: autoSources,
      });
      onCreated();
    } catch (err) {
      onError(errorMessage(err, "Could not create list."));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Card className="mb-3 border-primary/30">
      <div className="grid gap-3 sm:grid-cols-2">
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
        <div className="sm:col-span-2">
          <span className={labelClass}>Auto sources</span>
          <div className="mt-1.5">
            <SourceCheckboxes sourceOptions={sourceOptions} selected={autoSources} onToggle={toggle} />
          </div>
        </div>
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
          {busy ? "Creating…" : "Create list"}
        </button>
      </div>
    </Card>
  );
}

function EditListForm({
  list,
  sourceOptions,
  onCancel,
  onSaved,
  onError,
}: {
  list: LeadList;
  sourceOptions: { key: string; label: string }[];
  onCancel: () => void;
  onSaved: () => void;
  onError: (message: string) => void;
}) {
  const [name, setName] = useState(list.name);
  const [description, setDescription] = useState(list.description ?? "");
  const [autoSources, setAutoSources] = useState<string[]>(list.auto_sources);
  const [busy, setBusy] = useState(false);

  const toggle = (k: string) =>
    setAutoSources((prev) => (prev.includes(k) ? prev.filter((x) => x !== k) : [...prev, k]));

  const submit = async () => {
    if (!name.trim()) {
      onError("A list needs a name.");
      return;
    }
    setBusy(true);
    try {
      await marketingApi.updateList(list.id, {
        name: name.trim(),
        description: description.trim() || null,
        auto_sources: autoSources,
      });
      onSaved();
    } catch (err) {
      onError(errorMessage(err, "Could not update list."));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="flex flex-col gap-3">
      <Field label="Name">
        <TextInput value={name} onChange={(e) => setName(e.target.value)} autoFocus />
      </Field>
      <Field label="Description">
        <TextArea value={description} onChange={(e) => setDescription(e.target.value)} rows={2} />
      </Field>
      <div>
        <span className={labelClass}>Auto sources</span>
        <div className="mt-1.5">
          <SourceCheckboxes sourceOptions={sourceOptions} selected={autoSources} onToggle={toggle} />
        </div>
      </div>
      <div className="flex justify-end gap-2">
        <button type="button" onClick={onCancel} className={ghostButtonClass} disabled={busy}>
          Cancel
        </button>
        <button
          type="button"
          onClick={() => void submit()}
          className={primaryButtonClass}
          disabled={busy}
        >
          {busy ? "Saving…" : "Save"}
        </button>
      </div>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Import
// ---------------------------------------------------------------------------

function ImportContactsModal({
  listId,
  listName,
  onClose,
  onImported,
  onError,
}: {
  listId: string;
  listName: string;
  onClose: () => void;
  onImported: () => void;
  onError: (message: string) => void;
}) {
  const [text, setText] = useState("");
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<{
    imported: number;
    skipped: number;
    errors: { row: string; reason: string }[];
  } | null>(null);

  const submit = async () => {
    if (!text.trim()) {
      onError("Paste some contacts first.");
      return;
    }
    setBusy(true);
    try {
      const outcome = await marketingApi.importContacts(listId, { text });
      setResult(outcome);
      onImported();
    } catch (err) {
      onError(errorMessage(err, "Import failed."));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 px-4">
      <div className="w-full max-w-lg rounded-2xl border border-border bg-surface p-5">
        <h3 className={cardTitleClass}>Import contacts to {listName}</h3>
        <p className="mt-1 text-xs text-text-muted">
          Paste a CSV with headers (email, phone, name, …), or one email or phone number per
          line.
        </p>
        <TextArea
          value={text}
          onChange={(e) => setText(e.target.value)}
          rows={8}
          placeholder={"email,name\njane@example.com,Jane Doe\n+19175551234,"}
          className="mt-3 resize-y font-mono text-xs"
        />
        {result ? (
          <div className="mt-3 flex flex-col gap-2">
            <p className="text-sm text-text-secondary">
              Imported <span className="font-semibold text-text-primary">{result.imported}</span>,
              skipped <span className="font-semibold text-text-primary">{result.skipped}</span>.
            </p>
            {result.errors.length > 0 ? (
              <div className="max-h-40 overflow-y-auto rounded-lg border border-border-soft">
                <table className="w-full text-left text-xs">
                  <thead>
                    <tr className="text-text-muted">
                      <th className="px-2 py-1 font-medium">Row</th>
                      <th className="px-2 py-1 font-medium">Reason</th>
                    </tr>
                  </thead>
                  <tbody>
                    {result.errors.map((row, i) => (
                      <tr key={i} className="border-t border-border-soft">
                        <td className="px-2 py-1 text-text-secondary">{row.row}</td>
                        <td className="px-2 py-1 text-text-muted">{row.reason}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            ) : null}
          </div>
        ) : null}
        <div className="mt-4 flex justify-end gap-2">
          <button type="button" onClick={onClose} className={ghostButtonClass}>
            {result ? "Done" : "Cancel"}
          </button>
          {!result ? (
            <button
              type="button"
              onClick={() => void submit()}
              disabled={busy || !text.trim()}
              className={primaryButtonClass}
            >
              {busy ? "Importing…" : "Import"}
            </button>
          ) : null}
        </div>
      </div>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Contacts
// ---------------------------------------------------------------------------

function ContactsSection({
  campaign,
  lists,
  selectedListId,
  onSelectList,
  onRefresh,
  onError,
  onNotice,
}: {
  campaign: Campaign;
  lists: LeadList[];
  selectedListId: string;
  onSelectList: (id: string) => void;
  onRefresh: () => void;
  onError: (message: string) => void;
  onNotice: (message: string) => void;
}) {
  const [rows, setRows] = useState<Contact[]>([]);
  const [total, setTotal] = useState(0);
  const [offset, setOffset] = useState(0);
  const [search, setSearch] = useState("");
  const [emailStatus, setEmailStatus] = useState("");
  const [smsStatus, setSmsStatus] = useState("");
  const [loading, setLoading] = useState(false);
  const [selected, setSelected] = useState<Set<string>>(new Set());

  const [showRemoved, setShowRemoved] = useState(false);
  const [removed, setRemoved] = useState<
    { contact_id: string; removed_at: string; removed_reason?: string | null; contact?: Contact }[]
  >([]);
  const [removedLoading, setRemovedLoading] = useState(false);

  const [removeTarget, setRemoveTarget] = useState<string[] | null>(null);
  const [removeReason, setRemoveReason] = useState("");
  const [unsubTarget, setUnsubTarget] = useState<string[] | null>(null);
  const [bulkBusy, setBulkBusy] = useState(false);

  const [showAddContact, setShowAddContact] = useState(false);

  const load = useCallback(async () => {
    if (!selectedListId) {
      setRows([]);
      setTotal(0);
      return;
    }
    setLoading(true);
    try {
      const result = await marketingApi.contacts({
        list_id: selectedListId,
        search: search.trim() || undefined,
        email_status: emailStatus || undefined,
        sms_status: smsStatus || undefined,
        limit: PAGE_SIZE,
        offset,
      });
      setRows(result.rows);
      setTotal(result.total);
      setSelected(new Set());
    } catch (err) {
      onError(errorMessage(err, "Could not load contacts."));
    } finally {
      setLoading(false);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selectedListId, search, emailStatus, smsStatus, offset]);

  useEffect(() => {
    void load();
  }, [load]);

  useEffect(() => {
    setOffset(0);
  }, [selectedListId, search, emailStatus, smsStatus]);

  const loadRemoved = useCallback(async () => {
    if (!selectedListId) return;
    setRemovedLoading(true);
    try {
      const result = await marketingApi.removedMembers(selectedListId);
      setRemoved(result.rows);
    } catch (err) {
      onError(errorMessage(err, "Could not load removed members."));
    } finally {
      setRemovedLoading(false);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selectedListId]);

  useEffect(() => {
    if (showRemoved) void loadRemoved();
  }, [showRemoved, loadRemoved]);

  const toggleRow = (id: string) => {
    setSelected((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const toggleAll = () => {
    setSelected((prev) => (prev.size === rows.length ? new Set() : new Set(rows.map((r) => r.id))));
  };

  const runRemove = async () => {
    if (!removeTarget || !selectedListId) return;
    setBulkBusy(true);
    try {
      const result = await marketingApi.removeMembers(selectedListId, removeTarget, removeReason.trim() || undefined);
      onNotice(`Removed ${result.removed} contact${result.removed === 1 ? "" : "s"} from the list.`);
      setRemoveTarget(null);
      setRemoveReason("");
      onRefresh();
      void load();
    } catch (err) {
      onError(errorMessage(err, "Could not remove those contacts."));
    } finally {
      setBulkBusy(false);
    }
  };

  const runUnsubscribe = async () => {
    if (!unsubTarget) return;
    setBulkBusy(true);
    try {
      const targets = rows.filter((r) => unsubTarget.includes(r.id));
      for (const contact of targets) {
        if (contact.email) {
          await marketingApi.unsubscribeContact(contact.id, "email", "bulk unsubscribe from admin dashboard");
        }
        if (contact.phone) {
          await marketingApi.unsubscribeContact(contact.id, "sms", "bulk unsubscribe from admin dashboard");
        }
      }
      onNotice(`Unsubscribed ${targets.length} contact${targets.length === 1 ? "" : "s"} from every FitFo campaign.`);
      setUnsubTarget(null);
      onRefresh();
      void load();
    } catch (err) {
      onError(errorMessage(err, "Could not unsubscribe those contacts."));
    } finally {
      setBulkBusy(false);
    }
  };

  const runEnroll = async () => {
    if (selected.size === 0) return;
    setBulkBusy(true);
    try {
      const result = await marketingApi.enroll(campaign.id, { contact_ids: Array.from(selected) });
      onNotice(`Enrolled ${result.enrolled}, skipped ${result.skipped}.`);
      setSelected(new Set());
      onRefresh();
    } catch (err) {
      onError(errorMessage(err, "Could not enroll those contacts."));
    } finally {
      setBulkBusy(false);
    }
  };

  const pageStart = total === 0 ? 0 : offset + 1;
  const pageEnd = Math.min(offset + PAGE_SIZE, total);

  return (
    <Card title="Contacts">
      {lists.length === 0 ? (
        <EmptyState title="Create a list first." hint="Contacts live inside a list." />
      ) : (
        <>
          <div className="flex flex-wrap items-center gap-2">
            <Field label="Viewing" className="min-w-[180px]">
              <Select value={selectedListId} onChange={(e) => onSelectList(e.target.value)}>
                {lists.map((l) => (
                  <option key={l.id} value={l.id}>
                    {l.name}
                  </option>
                ))}
              </Select>
            </Field>
            <Field label="Search" className="min-w-[180px] flex-1">
              <input
                type="text"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Name, email, or phone…"
                className={inputClass}
              />
            </Field>
            <Field label="Email status" className="min-w-[140px]">
              <Select value={emailStatus} onChange={(e) => setEmailStatus(e.target.value)}>
                <option value="">Any</option>
                <option value="subscribed">Subscribed</option>
                <option value="unsubscribed">Unsubscribed</option>
                <option value="bounced">Bounced</option>
                <option value="complained">Complained</option>
                <option value="invalid">Invalid</option>
              </Select>
            </Field>
            <Field label="SMS status" className="min-w-[140px]">
              <Select value={smsStatus} onChange={(e) => setSmsStatus(e.target.value)}>
                <option value="">Any</option>
                <option value="subscribed">Subscribed</option>
                <option value="unsubscribed">Unsubscribed</option>
                <option value="undeliverable">Undeliverable</option>
                <option value="unknown">Unknown</option>
                <option value="no_consent">No consent</option>
              </Select>
            </Field>
          </div>

          {selected.size > 0 ? (
            <div className="mt-3 flex flex-wrap items-center gap-2 rounded-xl border border-primary/30 bg-primary-soft/40 px-3 py-2">
              <span className="text-xs font-medium text-text-primary">
                {selected.size} selected
              </span>
              <button
                type="button"
                onClick={() => setRemoveTarget(Array.from(selected))}
                disabled={bulkBusy}
                className={ghostButtonClass}
              >
                Remove from list
              </button>
              <button
                type="button"
                onClick={() => setUnsubTarget(Array.from(selected))}
                disabled={bulkBusy}
                className="rounded-lg border border-red-500/40 px-3 py-1.5 text-xs font-medium text-red-300 disabled:opacity-40"
              >
                Unsubscribe
              </button>
              <button
                type="button"
                onClick={() => void runEnroll()}
                disabled={bulkBusy}
                className={ghostButtonClass}
              >
                Enroll in this campaign
              </button>
            </div>
          ) : null}

          <div className="mt-3 overflow-x-auto">
            <table className="w-full min-w-[720px] text-left text-xs">
              <thead>
                <tr className="text-text-muted">
                  <th className="w-8 pb-2 pr-2">
                    <input
                      type="checkbox"
                      checked={rows.length > 0 && selected.size === rows.length}
                      onChange={toggleAll}
                    />
                  </th>
                  <th className="pb-2 pr-3 font-medium">Name</th>
                  <th className="pb-2 pr-3 font-medium">Email</th>
                  <th className="pb-2 pr-3 font-medium">Phone</th>
                  <th className="pb-2 pr-3 font-medium">Country</th>
                  <th className="pb-2 pr-3 font-medium">Source</th>
                  <th className="pb-2 font-medium">Created</th>
                </tr>
              </thead>
              <tbody>
                {rows.map((contact) => (
                  <tr key={contact.id} className="border-t border-border-soft">
                    <td className="py-2 pr-2">
                      <input
                        type="checkbox"
                        checked={selected.has(contact.id)}
                        onChange={() => toggleRow(contact.id)}
                      />
                    </td>
                    <td className="max-w-[160px] truncate py-2 pr-3 text-text-primary">
                      {contactName(contact)}
                    </td>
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
                    <td className="py-2 text-text-muted">{formatDate(contact.created_at)}</td>
                  </tr>
                ))}
                {rows.length === 0 && !loading ? (
                  <tr>
                    <td colSpan={7} className="py-6 text-center text-text-muted">
                      No contacts match.
                    </td>
                  </tr>
                ) : null}
              </tbody>
            </table>
          </div>

          <div className="mt-3 flex items-center justify-between gap-3">
            <span className="text-[11px] text-text-muted">
              {total > 0 ? `${pageStart}–${pageEnd} of ${total}` : loading ? "Loading…" : "0 of 0"}
            </span>
            <div className="flex gap-2">
              <button
                type="button"
                onClick={() => setOffset((o) => Math.max(0, o - PAGE_SIZE))}
                disabled={offset === 0 || loading}
                className={ghostButtonClass}
              >
                Prev
              </button>
              <button
                type="button"
                onClick={() => setOffset((o) => o + PAGE_SIZE)}
                disabled={offset + PAGE_SIZE >= total || loading}
                className={ghostButtonClass}
              >
                Next
              </button>
            </div>
          </div>

          <div className="mt-4 border-t border-border-soft pt-4">
            {showAddContact ? (
              <AddContactForm
                listId={selectedListId}
                onCancel={() => setShowAddContact(false)}
                onCreated={() => {
                  setShowAddContact(false);
                  onRefresh();
                  void load();
                }}
                onError={onError}
              />
            ) : (
              <button
                type="button"
                onClick={() => setShowAddContact(true)}
                disabled={!selectedListId}
                className={ghostButtonClass}
              >
                <span className="inline-flex items-center gap-1.5">
                  <Plus className="h-3.5 w-3.5" /> Add contact
                </span>
              </button>
            )}
          </div>

          <div className="mt-4 border-t border-border-soft pt-4">
            <button
              type="button"
              onClick={() => setShowRemoved((v) => !v)}
              className="inline-flex items-center gap-1.5 text-xs font-medium text-text-secondary hover:text-text-primary"
            >
              {showRemoved ? (
                <ChevronDown className="h-3.5 w-3.5" />
              ) : (
                <ChevronRight className="h-3.5 w-3.5" />
              )}
              Removed from this list
            </button>
            {showRemoved ? (
              removedLoading ? (
                <p className="mt-2 text-xs text-text-muted">Loading…</p>
              ) : removed.length === 0 ? (
                <p className="mt-2 text-xs text-text-muted">Nobody has been removed from this list.</p>
              ) : (
                <div className="mt-2 overflow-x-auto">
                  <table className="w-full min-w-[480px] text-left text-xs">
                    <thead>
                      <tr className="text-text-muted">
                        <th className="pb-1.5 pr-3 font-medium">Contact</th>
                        <th className="pb-1.5 pr-3 font-medium">Removed</th>
                        <th className="pb-1.5 font-medium">Reason</th>
                      </tr>
                    </thead>
                    <tbody>
                      {removed.map((row) => (
                        <tr key={row.contact_id} className="border-t border-border-soft">
                          <td className="py-1.5 pr-3 text-text-primary">
                            {contactName(row.contact)}
                          </td>
                          <td className="py-1.5 pr-3 text-text-muted">
                            {formatDate(row.removed_at)}
                          </td>
                          <td className="py-1.5 text-text-muted">{row.removed_reason ?? "—"}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )
            ) : null}
          </div>
        </>
      )}

      <ConfirmModal
        open={removeTarget !== null}
        title={`Remove ${removeTarget?.length ?? 0} contact${removeTarget?.length === 1 ? "" : "s"} from this list?`}
        confirmLabel="Remove"
        busy={bulkBusy}
        onConfirm={() => void runRemove()}
        onCancel={() => {
          setRemoveTarget(null);
          setRemoveReason("");
        }}
      >
        <p>They stay in the system and can be re-added later. This does not unsubscribe them.</p>
        <Field label="Reason">
          <TextInput
            value={removeReason}
            onChange={(e) => setRemoveReason(e.target.value)}
            placeholder="e.g. requested manual removal"
          />
        </Field>
      </ConfirmModal>

      <ConfirmModal
        open={unsubTarget !== null}
        title={`Unsubscribe ${unsubTarget?.length ?? 0} contact${unsubTarget?.length === 1 ? "" : "s"}?`}
        confirmLabel="Unsubscribe"
        danger
        busy={bulkBusy}
        onConfirm={() => void runUnsubscribe()}
        onCancel={() => setUnsubTarget(null)}
      >
        <p>
          This suppresses them across every FitFo campaign, not just this one — on every channel
          they have an address for.
        </p>
      </ConfirmModal>
    </Card>
  );
}

function AddContactForm({
  listId,
  onCancel,
  onCreated,
  onError,
}: {
  listId: string;
  onCancel: () => void;
  onCreated: () => void;
  onError: (message: string) => void;
}) {
  const [email, setEmail] = useState("");
  const [phone, setPhone] = useState("");
  const [name, setName] = useState("");
  const [country, setCountry] = useState("");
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
        country: country.trim() || undefined,
        list_id: listId || undefined,
      });
      onCreated();
    } catch (err) {
      onError(errorMessage(err, "Could not create contact."));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="grid gap-3 sm:grid-cols-2">
      <Field label="Email">
        <TextInput value={email} onChange={(e) => setEmail(e.target.value)} placeholder="person@email.com" />
      </Field>
      <Field label="Phone">
        <TextInput value={phone} onChange={(e) => setPhone(e.target.value)} placeholder="+19175551234" />
      </Field>
      <Field label="Name">
        <TextInput value={name} onChange={(e) => setName(e.target.value)} placeholder="Jane Doe" />
      </Field>
      <Field label="Country">
        <TextInput value={country} onChange={(e) => setCountry(e.target.value)} placeholder="US" maxLength={2} />
      </Field>
      <div className="flex items-end gap-2 sm:col-span-2">
        <button type="button" onClick={onCancel} className={ghostButtonClass} disabled={busy}>
          Cancel
        </button>
        <button type="button" onClick={() => void submit()} className={primaryButtonClass} disabled={busy}>
          {busy ? "Adding…" : "Add contact"}
        </button>
      </div>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Enrollments
// ---------------------------------------------------------------------------

function EnrollmentsSection({
  campaign,
  onError,
}: {
  campaign: Campaign;
  onError: (message: string) => void;
}) {
  const [status, setStatus] = useState("");
  const [rows, setRows] = useState<Enrollment[]>([]);
  const [total, setTotal] = useState(0);
  const [offset, setOffset] = useState(0);
  const [loading, setLoading] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const result = await marketingApi.enrollments(campaign.id, {
        status: status || undefined,
        limit: PAGE_SIZE,
        offset,
      });
      setRows(result.rows);
      setTotal(result.total);
    } catch (err) {
      onError(errorMessage(err, "Could not load enrollments."));
    } finally {
      setLoading(false);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [campaign.id, status, offset]);

  useEffect(() => {
    void load();
  }, [load]);

  useEffect(() => {
    setOffset(0);
  }, [status]);

  const pageStart = total === 0 ? 0 : offset + 1;
  const pageEnd = Math.min(offset + PAGE_SIZE, total);

  return (
    <Card title="Enrollments">
      <Field label="Status" className="max-w-xs">
        <Select value={status} onChange={(e) => setStatus(e.target.value)}>
          <option value="">Any</option>
          <option value="active">Active</option>
          <option value="completed">Completed</option>
          <option value="unsubscribed">Unsubscribed</option>
          <option value="suppressed">Suppressed</option>
          <option value="converted">Converted</option>
          <option value="removed">Removed</option>
        </Select>
      </Field>

      <div className="mt-3 overflow-x-auto">
        <table className="w-full min-w-[600px] text-left text-xs">
          <thead>
            <tr className="text-text-muted">
              <th className="pb-2 pr-3 font-medium">Contact</th>
              <th className="pb-2 pr-3 font-medium">Status</th>
              <th className="pb-2 pr-3 font-medium">Step</th>
              <th className="pb-2 pr-3 font-medium">Next due</th>
              <th className="pb-2 font-medium">Stop reason</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((enrollment) => (
              <tr key={enrollment.id} className="border-t border-border-soft">
                <td className="max-w-[180px] truncate py-2 pr-3 text-text-primary">
                  {contactName(enrollment.contact)}
                </td>
                <td className="py-2 pr-3">
                  <StatusPill status={enrollment.status} />
                </td>
                <td className="py-2 pr-3 text-text-muted">{enrollment.step_cursor}</td>
                <td className="py-2 pr-3 text-text-muted">{formatDate(enrollment.next_due_at)}</td>
                <td className="py-2 text-text-muted">{enrollment.stop_reason ?? "—"}</td>
              </tr>
            ))}
            {rows.length === 0 && !loading ? (
              <tr>
                <td colSpan={5} className="py-6 text-center text-text-muted">
                  No enrollments match.
                </td>
              </tr>
            ) : null}
          </tbody>
        </table>
      </div>

      <div className="mt-3 flex items-center justify-between gap-3">
        <span className="text-[11px] text-text-muted">
          {total > 0 ? `${pageStart}–${pageEnd} of ${total}` : loading ? "Loading…" : "0 of 0"}
        </span>
        <div className="flex gap-2">
          <button
            type="button"
            onClick={() => setOffset((o) => Math.max(0, o - PAGE_SIZE))}
            disabled={offset === 0 || loading}
            className={ghostButtonClass}
          >
            Prev
          </button>
          <button
            type="button"
            onClick={() => setOffset((o) => o + PAGE_SIZE)}
            disabled={offset + PAGE_SIZE >= total || loading}
            className={ghostButtonClass}
          >
            Next
          </button>
        </div>
      </div>
    </Card>
  );
}
