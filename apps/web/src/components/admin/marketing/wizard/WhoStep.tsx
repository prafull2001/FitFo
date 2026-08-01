"use client";

import { useEffect, useMemo, useState } from "react";
import { ArrowRight, Search } from "lucide-react";

import { marketingApi } from "../api";
import type { Campaign, LeadList } from "../types";
import { Field, TextArea, TextInput, WarnNote, labelClass } from "../ui";
import type { CreatorOption } from "./creatorOptions";
import type { WhoState } from "./types";
import { errorMessage, slugify } from "./validators";

type LeadSourceOption = { key: string; label: string; coach_scoped: boolean };

/** A list is in-scope for this creator if it has no campaign yet, or its
 * owning campaign's coach_id matches this creator (or, for a combined group
 * like Jacob & Nuno, matches either member). */
function isEligibleList(list: LeadList, creator: CreatorOption, campaignsById: Map<string, Campaign>): boolean {
  if (!list.campaign_id) return true;
  const owner = campaignsById.get(list.campaign_id);
  const ownerCoachId = owner?.coach_id ?? null;
  if (creator.id === null) return ownerCoachId === null;
  return creator.memberIds.includes(ownerCoachId ?? "");
}

const NON_COACH_SCOPED_NOTE: Record<string, string> = {
  coaching_2on1_presale_leads: "not coach-scoped — pulls the shared 2:1 funnel, not just this duo",
  profiles: "not coach-scoped — every FitFo signup, regardless of creator",
};

export function WhoStep(props: {
  creator: CreatorOption;
  lists: LeadList[];
  campaignsById: Map<string, Campaign>;
  leadSources: LeadSourceOption[];
  loadingLists: boolean;
  who: WhoState;
  onChange: (next: WhoState) => void;
  onOpenLegacyEscape: () => void;
  onError: (message: string) => void;
}): React.JSX.Element {
  const { creator, lists, campaignsById, leadSources, loadingLists, who, onChange, onOpenLegacyEscape, onError } = props;

  const [search, setSearch] = useState("");
  const [platformTotals, setPlatformTotals] = useState<{ emailable: number; smsConsented: number } | null>(null);
  const [listReach, setListReach] = useState<{ listId: string; emailable: number; noConsent: number } | null>(null);
  const [reachLoading, setReachLoading] = useState(false);

  // The reach-reality-check numbers (spec §1.2): always visible, computed
  // live rather than hardcoded, so nobody discovers the SMS-consent gap only
  // after building a whole text sequence.
  useEffect(() => {
    let cancelled = false;
    Promise.all([
      marketingApi.contacts({ email_status: "subscribed", limit: 1 }),
      marketingApi.contacts({ sms_status: "subscribed", limit: 1 }),
    ])
      .then(([email, sms]) => {
        if (!cancelled) setPlatformTotals({ emailable: email.total, smsConsented: sms.total });
      })
      .catch((err) => {
        if (!cancelled) onError(errorMessage(err, "Could not load platform reach totals."));
      });
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const eligibleLists = useMemo(
    () => lists.filter((l) => isEligibleList(l, creator, campaignsById)),
    [lists, creator, campaignsById],
  );

  const filteredLists = useMemo(() => {
    const term = search.trim().toLowerCase();
    if (!term) return eligibleLists;
    return eligibleLists.filter((l) => l.name.toLowerCase().includes(term));
  }, [eligibleLists, search]);

  // Empty-state default (spec §4): no lists yet for this creator, so open
  // straight on "Create a new list" instead of a picker with nothing in it.
  // Deliberately not keyed on `who.mode` — this only nudges the default once
  // per (loading, count) change, so a deliberate manual switch back to
  // "existing_list" is never fought.
  useEffect(() => {
    if (!loadingLists && eligibleLists.length === 0 && who.mode === "existing_list") {
      onChange({ ...who, mode: "new_list" });
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [loadingLists, eligibleLists.length]);

  const selectedList = who.existingListId ? lists.find((l) => l.id === who.existingListId) ?? null : null;
  const selectedListPriorOwner =
    selectedList?.campaign_id && campaignsById.has(selectedList.campaign_id)
      ? campaignsById.get(selectedList.campaign_id) ?? null
      : null;

  useEffect(() => {
    if (!selectedList) {
      setListReach(null);
      return;
    }
    let cancelled = false;
    setReachLoading(true);
    Promise.all([
      marketingApi.contacts({ list_id: selectedList.id, email_status: "subscribed", limit: 1 }),
      marketingApi.contacts({ list_id: selectedList.id, sms_status: "no_consent", limit: 1 }),
    ])
      .then(([email, noConsent]) => {
        if (!cancelled) setListReach({ listId: selectedList.id, emailable: email.total, noConsent: noConsent.total });
      })
      .catch((err) => {
        if (!cancelled) onError(errorMessage(err, "Could not estimate reach for this list."));
      })
      .finally(() => {
        if (!cancelled) setReachLoading(false);
      });
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selectedList?.id]);

  const setNewList = (patch: Partial<WhoState["newList"]>) =>
    onChange({ ...who, newList: { ...who.newList, ...patch } });

  const pastedCount = useMemo(() => {
    const lines = who.newList.pasteText
      .split(/[\n,;]+/)
      .map((l) => l.trim())
      .filter(Boolean);
    return lines.length;
  }, [who.newList.pasteText]);

  return (
    <div className="flex flex-col gap-5">
      <div>
        <h3 className="font-display text-lg font-bold text-text-primary">
          Who gets this? <span className="font-normal text-text-muted">(scoped to {creator.label})</span>
        </h3>
      </div>

      <div className="flex gap-4">
        <label className="flex items-center gap-2 text-sm text-text-primary">
          <input
            type="radio"
            checked={who.mode === "existing_list"}
            onChange={() => onChange({ ...who, mode: "existing_list" })}
          />
          An existing list
        </label>
        <label className="flex items-center gap-2 text-sm text-text-primary">
          <input type="radio" checked={who.mode === "new_list"} onChange={() => onChange({ ...who, mode: "new_list" })} />
          Create a new list
        </label>
      </div>

      {who.mode === "existing_list" ? (
        <div className="flex flex-col gap-2.5">
          <div className="relative">
            <Search className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-text-muted" />
            <TextInput
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search lists…"
              className="pl-8"
            />
          </div>
          <div className="max-h-64 overflow-y-auto rounded-xl border border-border-soft">
            {loadingLists ? (
              <p className="px-3 py-4 text-sm text-text-muted">Loading lists…</p>
            ) : filteredLists.length === 0 ? (
              <p className="px-3 py-4 text-sm text-text-muted">
                No lists yet for {creator.label}. Switch to &quot;Create a new list&quot; above.
              </p>
            ) : (
              filteredLists.map((list) => (
                <label
                  key={list.id}
                  className="flex items-center justify-between gap-3 border-b border-border-soft px-3 py-2.5 text-sm last:border-b-0 hover:bg-surface-muted/40"
                >
                  <span className="flex items-center gap-2 text-text-primary">
                    <input
                      type="radio"
                      checked={who.existingListId === list.id}
                      onChange={() => onChange({ ...who, existingListId: list.id })}
                    />
                    {list.name}
                  </span>
                  <span className="text-xs text-text-muted">{(list.member_count ?? 0).toLocaleString()} people</span>
                </label>
              ))
            )}
          </div>

          {selectedListPriorOwner && selectedListPriorOwner.id ? (
            <WarnNote>
              This list currently feeds &quot;{selectedListPriorOwner.name}&quot; — a list belongs to one campaign at a
              time, so picking it here will move it to this new campaign instead.
            </WarnNote>
          ) : null}

          <button
            type="button"
            onClick={onOpenLegacyEscape}
            className="flex w-full items-start gap-2 rounded-xl border border-amber-500/30 bg-amber-500/10 px-3.5 py-3 text-left"
          >
            <ArrowRight className="mt-0.5 h-4 w-4 shrink-0 text-amber-300" />
            <span>
              <span className="block text-sm font-medium text-amber-200">
                Looking for a FitFo-wide segment instead?
              </span>
              <span className="mt-0.5 block text-[11px] leading-snug text-amber-200/80">
                All users, paid subscribers, power users, dormant 30+ days, … aren&apos;t scoped to
                one creator and use the classic Broadcast composer, not this wizard. Selecting this
                closes the wizard — reopen Broadcast from the Campaigns page.
              </span>
            </span>
          </button>

          {selectedList ? (
            <p className="text-xs text-text-secondary">
              Estimated reach: <span className="font-semibold text-text-primary">{(selectedList.member_count ?? 0).toLocaleString()}</span>{" "}
              people
              {reachLoading ? (
                " · estimating…"
              ) : listReach && listReach.listId === selectedList.id ? (
                <>
                  {" "}
                  · <span className="font-semibold text-text-primary">{listReach.emailable.toLocaleString()}</span> emailable ·{" "}
                  <span className="font-semibold text-text-primary">{listReach.noConsent.toLocaleString()}</span> no consent for SMS
                </>
              ) : null}
            </p>
          ) : null}
        </div>
      ) : (
        <div className="flex flex-col gap-3">
          <div className="grid gap-3 sm:grid-cols-2">
            <Field label="Name">
              <TextInput
                value={who.newList.name}
                onChange={(e) => {
                  const name = e.target.value;
                  setNewList({ name, key: who.newList.key ? who.newList.key : slugify(name) });
                }}
                placeholder="Cold leads — August"
              />
            </Field>
            <Field label="Key" hint="Auto-generated from the name — edit if you want.">
              <TextInput value={who.newList.key} onChange={(e) => setNewList({ key: slugify(e.target.value) })} />
            </Field>
          </div>

          <div className="rounded-xl border border-border-soft px-3 py-2.5">
            <span className={labelClass}>Auto sources (optional)</span>
            <div className="mt-2 flex flex-col gap-1.5">
              {leadSources.length === 0 ? (
                <span className="text-xs text-text-muted">Loading lead sources…</span>
              ) : (
                leadSources.map((source) => {
                  const disabled = source.coach_scoped && creator.id === null;
                  const note = source.coach_scoped
                    ? `${creator.label} only`
                    : NON_COACH_SCOPED_NOTE[source.key] ?? "not coach-scoped";
                  return (
                    <label
                      key={source.key}
                      className={`flex items-center gap-2 text-sm ${disabled ? "text-text-muted" : "text-text-secondary"}`}
                      title={disabled ? "Only available when this campaign is for a specific creator." : undefined}
                    >
                      <input
                        type="checkbox"
                        disabled={disabled}
                        checked={who.newList.autoSources.includes(source.key)}
                        onChange={() =>
                          setNewList({
                            autoSources: who.newList.autoSources.includes(source.key)
                              ? who.newList.autoSources.filter((k) => k !== source.key)
                              : [...who.newList.autoSources, source.key],
                          })
                        }
                      />
                      {source.label}
                      <span className="rounded-full bg-surface-muted px-1.5 py-0.5 text-[10px] font-medium text-text-muted">
                        {note}
                      </span>
                    </label>
                  );
                })
              )}
            </div>
          </div>

          <Field label="Or paste emails or phones now" hint="One per line, comma/semicolon separated, or a CSV with headers.">
            <TextArea
              rows={4}
              value={who.newList.pasteText}
              onChange={(e) => setNewList({ pasteText: e.target.value })}
              placeholder={"jane@example.com\n+19175551234"}
            />
          </Field>
          {who.newList.pasteText.trim() ? (
            <p className="text-xs text-text-muted">~{pastedCount.toLocaleString()} row(s) will be imported.</p>
          ) : (
            <p className="text-xs text-text-muted">
              Reach from auto-sources appears once this list is created and synced — it isn&apos;t known yet.
            </p>
          )}
        </div>
      )}

      {platformTotals ? (
        <p className="rounded-lg border border-border-soft bg-surface-muted/40 px-3 py-2 text-[11px] leading-snug text-text-muted">
          Platform-wide reality check: <span className="font-semibold text-text-secondary">{platformTotals.emailable.toLocaleString()}</span>{" "}
          people are emailable, but only <span className="font-semibold text-text-secondary">{platformTotals.smsConsented.toLocaleString()}</span>{" "}
          have SMS consent — any send leaning on text is structurally a much smaller audience.
        </p>
      ) : null}
    </div>
  );
}

export type { LeadSourceOption };
