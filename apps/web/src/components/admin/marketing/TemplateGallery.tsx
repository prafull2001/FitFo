"use client";

/**
 * Template gallery — campaigns UX spec §2.7, built against the template
 * library that shipped after the spec was written (`marketing_template_library.py`,
 * `GET/POST /admin/marketing/templates`, `.../{id}/apply`, `.../save-as-template`).
 *
 * Cards are correct here (not a table) — matching Zoho Campaigns' template
 * picker, this is a visual "which one do I want" decision, per §2.7.
 *
 * Thumbnails are real, not invented: an email template's card renders through
 * the same `POST /preview` the live editor uses (see EmailPreview.tsx) —
 * never a second, client-side block renderer that could drift from what
 * actually sends. `preview_step` requires a real, existing campaign as its
 * rendering context (it calls `marketing_campaigns.require_campaign`), so
 * this picks any real campaign as a "vehicle" purely to render against — the
 * template's own blocks/subject/preheader are what's shown, not anything of
 * the vehicle campaign's. If no campaign exists anywhere yet, the thumbnail
 * says so honestly instead of faking a render.
 *
 * Self-fetching, like every other panel in this directory.
 */

import { useCallback, useEffect, useMemo, useState } from "react";
import { Pencil, Plus, Save, Search, Trash2 } from "lucide-react";

import { marketingApi } from "./api";
import {
  buildCreatorOptions,
  CreatorSwitcher,
  findCreatorOption,
  matchesCreatorSelection,
  type CreatorOption,
  type RawCoach,
} from "./CreatorSwitcher";
import type { Campaign, Channel, MarketingTemplate, Step } from "./types";
import {
  ConfirmModal,
  EmptyState,
  Field,
  InfoNote,
  Select,
  TextArea,
  TextInput,
  cardTitleClass,
  ghostButtonClass,
  inputClass,
  primaryButtonClass,
} from "./ui";

function errorMessage(err: unknown, fallback: string): string {
  return err instanceof Error ? err.message : fallback;
}

type SourceFilter = "all" | "builtin" | "custom";
type ChannelFilter = "all" | Channel;

const SOURCE_FILTERS: { value: SourceFilter; label: string }[] = [
  { value: "all", label: "All" },
  { value: "custom", label: "My templates" },
  { value: "builtin", label: "Seed arcs" },
];

/** Picks a real campaign to render a template's blocks against. Prefers one
 * belonging to the same creator (so a preview's tone/offer context is at
 * least plausible for that creator), falls back to any campaign, and returns
 * null only when no campaign exists anywhere yet. */
function pickVehicleCampaignId(campaigns: Campaign[], coachId: string | null | undefined): string | null {
  if (campaigns.length === 0) return null;
  if (coachId) {
    const match = campaigns.find((c) => c.coach_id === coachId);
    if (match) return match.id;
  }
  return campaigns[0].id;
}

function stepLabel(step: Step): string {
  const title = step.name?.trim() || step.subject?.trim() || (step.channel === "sms" ? step.sms_body?.slice(0, 40) : "");
  const channelLabel = step.channel === "sms" ? "SMS" : "Email";
  return `Step ${step.step_index + 1}${title ? ` — ${title}` : ""} (${channelLabel})`;
}

export function TemplateGallery(props: {
  onError: (message: string) => void;
  onNotice: (message: string) => void;
  /** Optional: lets a parent route to the campaign a template was just applied to or saved from. */
  onOpenCampaign?: (campaignId: string) => void;
}): React.JSX.Element {
  const { onError, onNotice, onOpenCampaign } = props;

  const [templates, setTemplates] = useState<MarketingTemplate[]>([]);
  const [coaches, setCoaches] = useState<RawCoach[]>([]);
  const [campaigns, setCampaigns] = useState<Campaign[]>([]);
  const [loading, setLoading] = useState(true);
  const [loaded, setLoaded] = useState(false);

  const [search, setSearch] = useState("");
  const [sourceFilter, setSourceFilter] = useState<SourceFilter>("all");
  const [channelFilter, setChannelFilter] = useState<ChannelFilter>("all");
  const [categoryFilter, setCategoryFilter] = useState<string>("all");
  const [creator, setCreator] = useState<string | "all">("all");

  const [newOpen, setNewOpen] = useState(false);
  const [saveAsOpen, setSaveAsOpen] = useState(false);
  const [editTarget, setEditTarget] = useState<MarketingTemplate | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<MarketingTemplate | null>(null);
  const [useTarget, setUseTarget] = useState<MarketingTemplate | null>(null);
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const [templatesRes, optionsRes, campaignsRes] = await Promise.all([
        marketingApi.templates(),
        marketingApi.options(),
        marketingApi.campaigns(),
      ]);
      setTemplates(templatesRes.templates);
      setCoaches(optionsRes.coaches);
      setCampaigns(campaignsRes.campaigns);
      setLoaded(true);
    } catch (err) {
      onError(errorMessage(err, "Could not load templates."));
    } finally {
      setLoading(false);
    }
  }, [onError]);

  useEffect(() => {
    void load();
  }, [load]);

  const creatorOptions = useMemo(() => buildCreatorOptions(coaches, { includeFitfo: true }), [coaches]);

  const categories = useMemo(() => {
    const set = new Set<string>();
    templates.forEach((t) => {
      if (t.category) set.add(t.category);
    });
    return Array.from(set).sort();
  }, [templates]);

  const filtered = useMemo(() => {
    const term = search.trim().toLowerCase();
    return templates
      .filter((t) => sourceFilter === "all" || t.source === sourceFilter)
      .filter((t) => channelFilter === "all" || t.channel === channelFilter)
      .filter((t) => categoryFilter === "all" || t.category === categoryFilter)
      .filter((t) => matchesCreatorSelection(t.coach_id, creator, creatorOptions))
      .filter(
        (t) =>
          !term ||
          t.name.toLowerCase().includes(term) ||
          t.key.toLowerCase().includes(term) ||
          (t.description ?? "").toLowerCase().includes(term),
      )
      .sort((a, b) => b.usage_count - a.usage_count || a.name.localeCompare(b.name));
  }, [templates, sourceFilter, channelFilter, categoryFilter, creator, creatorOptions, search]);

  const notify = (message: string) => onNotice(message);

  const handleDelete = async () => {
    if (!deleteTarget) return;
    setBusy(true);
    try {
      await marketingApi.deleteTemplate(deleteTarget.id);
      notify(`Deleted "${deleteTarget.name}".`);
      setDeleteTarget(null);
      await load();
    } catch (err) {
      onError(errorMessage(err, "Could not delete this template."));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className={cardTitleClass}>Templates</h2>
          <p className="text-xs text-text-muted">
            Reusable email and SMS content — apply one to any step, or save a message you already wrote.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <button type="button" onClick={() => setSaveAsOpen(true)} className={ghostButtonClass}>
            <span className="inline-flex items-center gap-1.5">
              <Save className="h-3.5 w-3.5" /> Save a message as template
            </span>
          </button>
          <button type="button" onClick={() => setNewOpen(true)} className={primaryButtonClass}>
            <span className="inline-flex items-center gap-1.5">
              <Plus className="h-3.5 w-3.5" /> New blank template
            </span>
          </button>
        </div>
      </div>

      <InfoNote>
        &ldquo;Used N×&rdquo; counts how many times a template has been applied to a step via &ldquo;Use
        this&rdquo; — it is not how many messages that step has actually sent.
      </InfoNote>

      <div className="flex flex-col gap-2 sm:flex-row sm:flex-wrap sm:items-center sm:justify-between">
        <div className="flex flex-wrap gap-1.5">
          {SOURCE_FILTERS.map((f) => (
            <button
              key={f.value}
              type="button"
              onClick={() => setSourceFilter(f.value)}
              className={`rounded-full px-3 py-1 text-[11px] font-medium ${
                sourceFilter === f.value
                  ? "bg-primary-soft text-primary-soft-text"
                  : "border border-border-soft text-text-secondary hover:text-text-primary"
              }`}
            >
              {f.label}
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
              placeholder="Search templates…"
              className={`${inputClass} pl-8`}
            />
          </div>
          <Select value={channelFilter} onChange={(e) => setChannelFilter(e.target.value as ChannelFilter)} className="w-auto">
            <option value="all">All channels</option>
            <option value="email">Email</option>
            <option value="sms">SMS</option>
          </Select>
          <Select value={categoryFilter} onChange={(e) => setCategoryFilter(e.target.value)} className="w-auto">
            <option value="all">All categories</option>
            {categories.map((c) => (
              <option key={c} value={c}>
                {c}
              </option>
            ))}
          </Select>
          <CreatorSwitcher coaches={coaches} value={creator} onChange={setCreator} />
        </div>
      </div>

      {loading && !loaded ? (
        <p className="text-sm text-text-muted">Loading templates…</p>
      ) : templates.length === 0 ? (
        <EmptyState
          title="No templates yet"
          hint="Save any message as a template from its editor, or start one blank above."
        />
      ) : filtered.length === 0 ? (
        <EmptyState title="No templates match." hint="Try clearing the search, channel, category, or creator filter." />
      ) : (
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">
          {filtered.map((template) => (
            <TemplateCard
              key={template.id}
              template={template}
              vehicleCampaignId={pickVehicleCampaignId(campaigns, template.coach_id)}
              creatorLabel={findCreatorOption(template.coach_id, creatorOptions)?.label}
              onUse={() => setUseTarget(template)}
              onEdit={() => setEditTarget(template)}
              onDelete={() => setDeleteTarget(template)}
            />
          ))}
        </div>
      )}

      {newOpen ? (
        <NewTemplateModal
          coaches={coaches}
          busy={busy}
          onCancel={() => setNewOpen(false)}
          onError={onError}
          onCreate={async (body) => {
            setBusy(true);
            try {
              const { template } = await marketingApi.createTemplate({ ...body, source: "custom" });
              notify(`Created "${template.name}".`);
              setNewOpen(false);
              await load();
            } catch (err) {
              onError(errorMessage(err, "Could not create this template."));
            } finally {
              setBusy(false);
            }
          }}
        />
      ) : null}

      {editTarget ? (
        <EditTemplateModal
          template={editTarget}
          coaches={coaches}
          busy={busy}
          onCancel={() => setEditTarget(null)}
          onSave={async (patch) => {
            setBusy(true);
            try {
              await marketingApi.updateTemplate(editTarget.id, patch);
              notify("Template updated.");
              setEditTarget(null);
              await load();
            } catch (err) {
              onError(errorMessage(err, "Could not update this template."));
            } finally {
              setBusy(false);
            }
          }}
        />
      ) : null}

      {useTarget ? (
        <UseTemplateModal
          template={useTarget}
          campaigns={campaigns}
          creatorOptions={creatorOptions}
          busy={busy}
          onCancel={() => setUseTarget(null)}
          onError={onError}
          onApply={async (stepId, campaignId) => {
            setBusy(true);
            try {
              await marketingApi.applyTemplate(useTarget.id, stepId);
              notify(`Applied "${useTarget.name}" to that step.`);
              setUseTarget(null);
              await load();
              onOpenCampaign?.(campaignId);
            } catch (err) {
              onError(errorMessage(err, "Could not apply this template."));
            } finally {
              setBusy(false);
            }
          }}
        />
      ) : null}

      {saveAsOpen ? (
        <SaveAsTemplateModal
          campaigns={campaigns}
          coaches={coaches}
          busy={busy}
          onCancel={() => setSaveAsOpen(false)}
          onError={onError}
          onSave={async (stepId, body) => {
            setBusy(true);
            try {
              const { template } = await marketingApi.saveStepAsTemplate(stepId, body);
              notify(`Saved as template "${template.name}".`);
              setSaveAsOpen(false);
              await load();
            } catch (err) {
              onError(errorMessage(err, "Could not save this message as a template."));
            } finally {
              setBusy(false);
            }
          }}
        />
      ) : null}

      <ConfirmModal
        open={Boolean(deleteTarget)}
        title={`Delete "${deleteTarget?.name ?? ""}"?`}
        confirmLabel="Delete template"
        danger
        busy={busy}
        onConfirm={handleDelete}
        onCancel={() => setDeleteTarget(null)}
      >
        <p>This removes the template from the gallery. It does not change any step it was already applied to.</p>
      </ConfirmModal>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Card + thumbnail
// ---------------------------------------------------------------------------

function TemplateCard({
  template,
  vehicleCampaignId,
  creatorLabel,
  onUse,
  onEdit,
  onDelete,
}: {
  template: MarketingTemplate;
  vehicleCampaignId: string | null;
  creatorLabel?: string;
  onUse: () => void;
  onEdit: () => void;
  onDelete: () => void;
}) {
  return (
    <div className="flex flex-col overflow-hidden rounded-2xl border border-border bg-surface">
      <TemplateThumbnail template={template} vehicleCampaignId={vehicleCampaignId} />
      <div className="flex flex-1 flex-col gap-2 p-3.5">
        <div className="flex items-start justify-between gap-2">
          <div className="min-w-0">
            <p className="truncate font-display text-sm font-bold text-text-primary" title={template.name}>
              {template.name}
            </p>
            {template.description ? (
              <p className="mt-0.5 line-clamp-2 text-xs text-text-muted">{template.description}</p>
            ) : null}
          </div>
          <span
            className={`shrink-0 rounded-full px-2 py-0.5 text-[10px] font-semibold ${
              template.source === "builtin" ? "bg-primary-soft text-primary-soft-text" : "bg-surface-muted text-text-secondary"
            }`}
          >
            {template.source === "builtin" ? "Seed arc" : "Custom"}
          </span>
        </div>
        <div className="flex flex-wrap items-center gap-1.5 text-[11px] text-text-muted">
          <span className="rounded-full border border-border-soft px-2 py-0.5">
            {template.channel === "sms" ? "SMS" : "Email"}
          </span>
          {template.category ? <span className="rounded-full border border-border-soft px-2 py-0.5">{template.category}</span> : null}
          {creatorLabel ? <span className="rounded-full border border-border-soft px-2 py-0.5">{creatorLabel}</span> : null}
          <span>Used {template.usage_count}×</span>
        </div>
        <div className="mt-auto flex items-center gap-2 pt-1">
          <button type="button" onClick={onUse} className={`${primaryButtonClass} flex-1`}>
            Use this
          </button>
          {template.source === "custom" ? (
            <>
              <button type="button" onClick={onEdit} className={ghostButtonClass} title="Edit metadata">
                <Pencil className="h-3.5 w-3.5" />
              </button>
              <button type="button" onClick={onDelete} className={ghostButtonClass} title="Delete">
                <Trash2 className="h-3.5 w-3.5" />
              </button>
            </>
          ) : null}
        </div>
      </div>
    </div>
  );
}

type ThumbStatus = "blank" | "no-vehicle" | "loading" | "ready" | "error";

function TemplateThumbnail({
  template,
  vehicleCampaignId,
}: {
  template: MarketingTemplate;
  vehicleCampaignId: string | null;
}) {
  const hasContent =
    template.channel === "sms"
      ? Boolean(template.sms_body?.trim())
      : (template.blocks?.length ?? 0) > 0 || Boolean(template.subject?.trim());

  const [status, setStatus] = useState<ThumbStatus>("blank");
  const [html, setHtml] = useState<string | null>(null);

  useEffect(() => {
    // This effect's job is exactly "derive the thumbnail's render status from
    // the template + vehicle campaign, then fetch a render when one is
    // needed" — the synchronous setStatus calls below are that derivation,
    // same pattern EmailPreview.tsx uses for its own setLoading(true).
    /* eslint-disable react-hooks/set-state-in-effect */
    if (!hasContent) {
      setStatus("blank");
      return;
    }
    if (template.channel === "sms") {
      setStatus("ready");
      return;
    }
    if (!vehicleCampaignId) {
      setStatus("no-vehicle");
      return;
    }
    let cancelled = false;
    setStatus("loading");
    /* eslint-enable react-hooks/set-state-in-effect */
    marketingApi
      .preview({
        campaign_id: vehicleCampaignId,
        step: {
          channel: "email",
          subject: template.subject ?? "",
          preheader: template.preheader ?? "",
          blocks: template.blocks ?? [],
        },
      })
      .then((result) => {
        if (cancelled) return;
        if (result.channel === "email") {
          setHtml(result.html);
          setStatus("ready");
        } else {
          setStatus("error");
        }
      })
      .catch(() => {
        if (!cancelled) setStatus("error");
      });
    return () => {
      cancelled = true;
    };
  }, [template.id, template.channel, template.subject, template.preheader, template.blocks, vehicleCampaignId, hasContent]);

  return (
    <div className="relative h-40 shrink-0 overflow-hidden border-b border-border-soft bg-surface-muted/40">
      {status === "blank" ? (
        <div className="flex h-full items-center justify-center text-xs text-text-muted">Blank template</div>
      ) : status === "no-vehicle" ? (
        <div className="flex h-full items-center justify-center px-4 text-center text-[11px] text-text-muted">
          Create any campaign first — the preview renders against a real one.
        </div>
      ) : status === "loading" ? (
        <div className="flex h-full items-center justify-center text-xs text-text-muted">Rendering…</div>
      ) : status === "error" ? (
        <div className="flex h-full items-center justify-center text-xs text-text-muted">Preview unavailable</div>
      ) : template.channel === "sms" ? (
        <div className="flex h-full items-center justify-center p-4">
          <div className="line-clamp-4 max-w-[220px] rounded-2xl rounded-bl-sm bg-[#2c2c2e] px-3 py-2 text-[11px] leading-snug text-white shadow">
            {template.sms_body}
          </div>
        </div>
      ) : (
        <iframe
          srcDoc={html ?? ""}
          sandbox=""
          title={`${template.name} preview`}
          style={{ width: 600, height: 800, transform: "scale(0.265)", transformOrigin: "top left", pointerEvents: "none" }}
          className="absolute left-0 top-0 border-0 bg-white"
        />
      )}
    </div>
  );
}

// ---------------------------------------------------------------------------
// Modals
// ---------------------------------------------------------------------------

function ModalShell({ title, children, onCancel }: { title: string; children: React.ReactNode; onCancel: () => void }) {
  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 px-4" onClick={onCancel}>
      <div
        className="max-h-[85vh] w-full max-w-lg overflow-y-auto rounded-2xl border border-border bg-surface p-5"
        onClick={(e) => e.stopPropagation()}
      >
        <h3 className={cardTitleClass}>{title}</h3>
        <div className="mt-4 flex flex-col gap-3">{children}</div>
      </div>
    </div>
  );
}

function CoachSelect({
  coaches,
  value,
  onChange,
}: {
  coaches: RawCoach[];
  value: string;
  onChange: (v: string) => void;
}) {
  return (
    <Select value={value} onChange={(e) => onChange(e.target.value)}>
      <option value="">No specific creator (shared)</option>
      {coaches.map((c) => (
        <option key={c.id} value={c.id}>
          {c.name}
        </option>
      ))}
    </Select>
  );
}

function NewTemplateModal({
  coaches,
  busy,
  onCancel,
  onCreate,
  onError,
}: {
  coaches: RawCoach[];
  busy: boolean;
  onCancel: () => void;
  onCreate: (body: { name: string; channel: Channel; category?: string; coach_id?: string | null }) => void;
  onError: (message: string) => void;
}) {
  const [name, setName] = useState("");
  const [channel, setChannel] = useState<Channel>("email");
  const [category, setCategory] = useState("");
  const [coachId, setCoachId] = useState("");

  return (
    <ModalShell title="New blank template" onCancel={onCancel}>
      <Field label="Name">
        <TextInput value={name} onChange={(e) => setName(e.target.value)} placeholder="Winback offer" autoFocus />
      </Field>
      <Field label="Channel">
        <Select value={channel} onChange={(e) => setChannel(e.target.value as Channel)}>
          <option value="email">Email</option>
          <option value="sms">SMS</option>
        </Select>
      </Field>
      <Field label="Category" hint="Free text — used for the category filter, e.g. winback, welcome, webinar.">
        <TextInput value={category} onChange={(e) => setCategory(e.target.value)} placeholder="winback" />
      </Field>
      <Field label="Creator" hint="Optional — scopes this template to one creator's brand voice.">
        <CoachSelect coaches={coaches} value={coachId} onChange={setCoachId} />
      </Field>
      <div className="mt-2 flex justify-end gap-2">
        <button type="button" onClick={onCancel} className={ghostButtonClass} disabled={busy}>
          Cancel
        </button>
        <button
          type="button"
          disabled={busy}
          className={primaryButtonClass}
          onClick={() => {
            if (!name.trim()) {
              onError("A template needs a name.");
              return;
            }
            onCreate({ name: name.trim(), channel, category: category.trim() || undefined, coach_id: coachId || null });
          }}
        >
          {busy ? "Creating…" : "Create"}
        </button>
      </div>
    </ModalShell>
  );
}

function EditTemplateModal({
  template,
  coaches,
  busy,
  onCancel,
  onSave,
}: {
  template: MarketingTemplate;
  coaches: RawCoach[];
  busy: boolean;
  onCancel: () => void;
  onSave: (patch: { name: string; description: string | null; category: string | null; coach_id: string | null }) => void;
}) {
  const [name, setName] = useState(template.name);
  const [description, setDescription] = useState(template.description ?? "");
  const [category, setCategory] = useState(template.category ?? "");
  const [coachId, setCoachId] = useState(template.coach_id ?? "");

  return (
    <ModalShell title={`Edit "${template.name}"`} onCancel={onCancel}>
      <Field label="Name">
        <TextInput value={name} onChange={(e) => setName(e.target.value)} autoFocus />
      </Field>
      <Field label="Description">
        <TextArea value={description} onChange={(e) => setDescription(e.target.value)} rows={2} />
      </Field>
      <Field label="Category">
        <TextInput value={category} onChange={(e) => setCategory(e.target.value)} />
      </Field>
      <Field label="Creator">
        <CoachSelect coaches={coaches} value={coachId} onChange={setCoachId} />
      </Field>
      <p className="text-[11px] text-text-muted">
        Content (blocks/subject/SMS body) isn&rsquo;t edited here — open the template from a step it&rsquo;s applied to,
        edit the message, then &ldquo;Save a message as template&rdquo; again to refresh a custom template&rsquo;s content.
      </p>
      <div className="mt-2 flex justify-end gap-2">
        <button type="button" onClick={onCancel} className={ghostButtonClass} disabled={busy}>
          Cancel
        </button>
        <button
          type="button"
          disabled={busy}
          className={primaryButtonClass}
          onClick={() =>
            onSave({
              name: name.trim() || template.name,
              description: description.trim() || null,
              category: category.trim() || null,
              coach_id: coachId || null,
            })
          }
        >
          {busy ? "Saving…" : "Save changes"}
        </button>
      </div>
    </ModalShell>
  );
}

/** Shared campaign→step picker used by both "Use this" and "Save as template". */
function useStepPicker() {
  const [campaignId, setCampaignId] = useState("");
  const [steps, setSteps] = useState<Step[]>([]);
  const [stepId, setStepId] = useState("");
  const [stepsLoading, setStepsLoading] = useState(false);

  useEffect(() => {
    if (!campaignId) {
      // eslint-disable-next-line react-hooks/set-state-in-effect -- resetting derived state when the selected campaign is cleared, not syncing from an external system
      setSteps([]);
      setStepId("");
      return;
    }
    let cancelled = false;
    setStepsLoading(true);
    marketingApi
      .steps(campaignId)
      .then((res) => {
        if (cancelled) return;
        const sorted = res.steps.slice().sort((a, b) => a.step_index - b.step_index);
        setSteps(sorted);
        setStepId(sorted[0]?.id ?? "");
      })
      .catch(() => {
        if (!cancelled) setSteps([]);
      })
      .finally(() => {
        if (!cancelled) setStepsLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [campaignId]);

  return { campaignId, setCampaignId, steps, stepId, setStepId, stepsLoading };
}

function UseTemplateModal({
  template,
  campaigns,
  creatorOptions,
  busy,
  onCancel,
  onApply,
  onError,
}: {
  template: MarketingTemplate;
  campaigns: Campaign[];
  creatorOptions: CreatorOption[];
  busy: boolean;
  onCancel: () => void;
  onApply: (stepId: string, campaignId: string) => void;
  onError: (message: string) => void;
}) {
  // Bias the campaign list toward this template's own creator, since that's
  // almost always the intended target — but never hide the rest, a template
  // isn't hard-restricted to one creator's campaigns on the backend.
  const sortedCampaigns = useMemo(() => {
    return campaigns.slice().sort((a, b) => {
      const aMatch = template.coach_id && a.coach_id === template.coach_id ? 0 : 1;
      const bMatch = template.coach_id && b.coach_id === template.coach_id ? 0 : 1;
      return aMatch - bMatch || a.name.localeCompare(b.name);
    });
  }, [campaigns, template.coach_id]);

  const { campaignId, setCampaignId, steps, stepId, setStepId, stepsLoading } = useStepPicker();
  const chosenStep = steps.find((s) => s.id === stepId);
  const channelMismatch = chosenStep && chosenStep.channel !== template.channel;

  return (
    <ModalShell title={`Use "${template.name}"`} onCancel={onCancel}>
      <Field label="Campaign">
        <Select value={campaignId} onChange={(e) => setCampaignId(e.target.value)}>
          <option value="">Choose a campaign…</option>
          {sortedCampaigns.map((c) => (
            <option key={c.id} value={c.id}>
              {c.name} — {findCreatorOption(c.coach_id, creatorOptions)?.label ?? "Unknown creator"}
            </option>
          ))}
        </Select>
      </Field>
      {campaignId ? (
        <Field label="Step to apply it to">
          {stepsLoading ? (
            <p className="text-xs text-text-muted">Loading messages…</p>
          ) : steps.length === 0 ? (
            <p className="text-xs text-text-muted">
              This campaign has no messages yet — add one from its Content tab first.
            </p>
          ) : (
            <Select value={stepId} onChange={(e) => setStepId(e.target.value)}>
              {steps.map((s) => (
                <option key={s.id} value={s.id}>
                  {stepLabel(s)}
                </option>
              ))}
            </Select>
          )}
        </Field>
      ) : null}
      {channelMismatch ? (
        <InfoNote>
          This is a {template.channel === "sms" ? "SMS" : "email"} template and that step is{" "}
          {chosenStep?.channel === "sms" ? "SMS" : "email"} — only the matching fields (blocks/subject for email, message
          body for SMS) will actually change.
        </InfoNote>
      ) : null}
      <div className="mt-2 flex justify-end gap-2">
        <button type="button" onClick={onCancel} className={ghostButtonClass} disabled={busy}>
          Cancel
        </button>
        <button
          type="button"
          disabled={busy || !stepId}
          className={primaryButtonClass}
          onClick={() => {
            if (!campaignId || !stepId) {
              onError("Pick a campaign and a step first.");
              return;
            }
            onApply(stepId, campaignId);
          }}
        >
          {busy ? "Applying…" : "Apply template"}
        </button>
      </div>
    </ModalShell>
  );
}

function SaveAsTemplateModal({
  campaigns,
  coaches,
  busy,
  onCancel,
  onSave,
  onError,
}: {
  campaigns: Campaign[];
  coaches: RawCoach[];
  busy: boolean;
  onCancel: () => void;
  onSave: (stepId: string, body: { name: string; description?: string; category?: string; coach_id?: string | null }) => void;
  onError: (message: string) => void;
}) {
  const sortedCampaigns = useMemo(() => campaigns.slice().sort((a, b) => a.name.localeCompare(b.name)), [campaigns]);
  const { campaignId, setCampaignId, steps, stepId, setStepId, stepsLoading } = useStepPicker();
  const chosenCampaign = campaigns.find((c) => c.id === campaignId);

  const [name, setName] = useState("");
  const [category, setCategory] = useState("");
  const [coachId, setCoachId] = useState("");

  // Default the creator field to the chosen campaign's own creator — the
  // common case is "save this creator's message for reuse by that creator."
  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- seeding a form field's default from the campaign the operator just picked, not syncing an external system
    setCoachId(chosenCampaign?.coach_id ?? "");
  }, [chosenCampaign?.coach_id]);

  return (
    <ModalShell title="Save a message as a template" onCancel={onCancel}>
      <Field label="Campaign">
        <Select value={campaignId} onChange={(e) => setCampaignId(e.target.value)}>
          <option value="">Choose a campaign…</option>
          {sortedCampaigns.map((c) => (
            <option key={c.id} value={c.id}>
              {c.name}
            </option>
          ))}
        </Select>
      </Field>
      {campaignId ? (
        <Field label="Which message">
          {stepsLoading ? (
            <p className="text-xs text-text-muted">Loading messages…</p>
          ) : steps.length === 0 ? (
            <p className="text-xs text-text-muted">This campaign has no messages yet.</p>
          ) : (
            <Select value={stepId} onChange={(e) => setStepId(e.target.value)}>
              {steps.map((s) => (
                <option key={s.id} value={s.id}>
                  {stepLabel(s)}
                </option>
              ))}
            </Select>
          )}
        </Field>
      ) : null}
      <Field label="Template name">
        <TextInput value={name} onChange={(e) => setName(e.target.value)} placeholder="Winback offer" />
      </Field>
      <Field label="Category" hint="Free text — used for the category filter.">
        <TextInput value={category} onChange={(e) => setCategory(e.target.value)} placeholder="winback" />
      </Field>
      <Field label="Creator" hint="Defaults to this campaign's own creator — change it if the template should be shared.">
        <CoachSelect coaches={coaches} value={coachId} onChange={setCoachId} />
      </Field>
      <div className="mt-2 flex justify-end gap-2">
        <button type="button" onClick={onCancel} className={ghostButtonClass} disabled={busy}>
          Cancel
        </button>
        <button
          type="button"
          disabled={busy || !stepId}
          className={primaryButtonClass}
          onClick={() => {
            if (!stepId) {
              onError("Pick a campaign and a message first.");
              return;
            }
            if (!name.trim()) {
              onError("A template needs a name.");
              return;
            }
            onSave(stepId, {
              name: name.trim(),
              category: category.trim() || undefined,
              coach_id: coachId || null,
            });
          }}
        >
          {busy ? "Saving…" : "Save as template"}
        </button>
      </div>
    </ModalShell>
  );
}
