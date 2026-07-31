"use client";

/**
 * Right-hand slide-over for one contact — the drill-in target from
 * `AudienceWorkspace`'s `ContactTable` (campaigns UX spec, §2.6).
 *
 * Everything here comes from `marketingApi.contactActivity(id)`, which
 * merges two real tables: `sends` (one row per message actually sent to
 * this person, with open/click rollups already computed) and `events` (the
 * per-interaction firehose — open, click, bounce, complaint, unsubscribe,
 * reply, conversion, read_time — each carrying where/what-device it
 * happened on). The "sent" fact is only shown once, from the `sends` row —
 * `events` also carries lifecycle rows (`queued`/`sent`/`delivered`/`failed`)
 * that would otherwise duplicate it, so those types are filtered out of the
 * rendered timeline on purpose (see `DEDUPED_AGAINST_SENDS` below).
 *
 * "Lists (N)" and "Enrollments (N)" appear in the spec's wireframe, but no
 * endpoint answers "which lists / campaigns is this one contact in" — only
 * the reverse (a list's members, a campaign's enrollments). Rather than
 * fan out one request per list/campaign to guess an answer, this renders an
 * honest placeholder instead (see the note near the bottom of the panel).
 */

import { useCallback, useEffect, useMemo, useState } from "react";
import {
  Award,
  CircleAlert,
  CircleCheck,
  Clock,
  Eye,
  Globe2,
  Mail,
  MailWarning,
  MapPin,
  MessageCircleReply,
  MousePointerClick,
  Pencil,
  Phone,
  Send,
  Smartphone,
  Tag as TagIcon,
  UserMinus,
  X,
} from "lucide-react";

import { marketingApi } from "./api";
import { findCreatorOption, buildCreatorOptions, type RawCoach } from "./CreatorSwitcher";
import type { Contact } from "./types";
import {
  ConfirmModal,
  Field,
  StatusPill,
  TextInput,
  WarnNote,
  cardTitleClass,
  formatDate,
  formatMs,
  ghostButtonClass,
  primaryButtonClass,
} from "./ui";

function errorMessage(err: unknown, fallback: string): string {
  return err instanceof Error ? err.message : fallback;
}

function contactName(contact: Contact | null | undefined): string {
  if (!contact) return "—";
  return (
    contact.full_name ||
    [contact.first_name, contact.last_name].filter(Boolean).join(" ") ||
    contact.email ||
    contact.phone ||
    "Unnamed contact"
  );
}

type SendRow = {
  id: string;
  campaign_id?: string | null;
  campaign_name?: string | null;
  step_index?: number | null;
  channel?: string | null;
  recipient?: string | null;
  subject?: string | null;
  status?: string | null;
  sent_at?: string | null;
  open_count?: number | null;
  click_count?: number | null;
  read_ms?: number | null;
  is_test?: boolean | null;
};

type EventRow = {
  type?: string | null;
  url?: string | null;
  country?: string | null;
  city?: string | null;
  device_type?: string | null;
  client_name?: string | null;
  is_proxy?: boolean | null;
  dwell_ms?: number | null;
  occurred_at?: string | null;
};

// Lifecycle facts already represented by a `sends` row's own `status` field
// — showing their `events` counterpart too would just repeat the same fact
// twice on the timeline.
const DEDUPED_AGAINST_SENDS = new Set(["queued", "sent", "delivered", "failed"]);

const EVENT_META: Record<string, { icon: typeof Eye; label: string; tone: string }> = {
  open: { icon: Eye, label: "Opened", tone: "text-sky-300" },
  click: { icon: MousePointerClick, label: "Clicked", tone: "text-sky-300" },
  bounce: { icon: MailWarning, label: "Bounced", tone: "text-red-300" },
  complaint: { icon: CircleAlert, label: "Marked as spam", tone: "text-red-300" },
  unsubscribe: { icon: UserMinus, label: "Unsubscribed", tone: "text-red-300" },
  reply: { icon: MessageCircleReply, label: "Replied", tone: "text-emerald-300" },
  conversion: { icon: Award, label: "Converted", tone: "text-violet-300" },
  read_time: { icon: Clock, label: "Read", tone: "text-text-secondary" },
};

type TimelineEntry = { at: string; render: () => React.JSX.Element };

function buildTimeline(sends: SendRow[], events: EventRow[]): TimelineEntry[] {
  const entries: TimelineEntry[] = [];

  sends.forEach((send) => {
    const at = send.sent_at ?? "";
    entries.push({
      at,
      render: () => (
        <div className="flex gap-2.5">
          <Send className="mt-0.5 h-3.5 w-3.5 shrink-0 text-primary" aria-hidden />
          <div className="min-w-0">
            <p className="text-sm text-text-primary">
              Sent {send.subject ? <span className="font-medium">&ldquo;{send.subject}&rdquo;</span> : `a ${send.channel ?? ""} message`}
              {send.campaign_name ? <span className="text-text-muted"> — {send.campaign_name}</span> : null}
              {typeof send.step_index === "number" ? (
                <span className="text-text-muted">, step {send.step_index + 1}</span>
              ) : null}
              {send.is_test ? <span className="ml-1 text-[11px] text-amber-300">(test)</span> : null}
            </p>
            <p className="mt-0.5 flex flex-wrap items-center gap-1.5 text-[11px] text-text-muted">
              {send.status ? <StatusPill status={send.status} /> : null}
              <span>{formatDate(send.sent_at)}</span>
              {(send.open_count ?? 0) > 0 ? <span>· opened {send.open_count}×</span> : null}
              {(send.click_count ?? 0) > 0 ? <span>· clicked {send.click_count}×</span> : null}
              {send.read_ms ? <span>· read {formatMs(send.read_ms)}</span> : null}
            </p>
          </div>
        </div>
      ),
    });
  });

  events
    .filter((event) => event.type && !DEDUPED_AGAINST_SENDS.has(event.type))
    .forEach((event) => {
      const meta = (event.type && EVENT_META[event.type]) || {
        icon: CircleCheck,
        label: event.type ?? "Event",
        tone: "text-text-secondary",
      };
      const Icon = meta.icon;
      const where = [event.city, event.country].filter(Boolean).join(", ");
      const device = [event.client_name, event.device_type].filter(Boolean).join(" · ");
      entries.push({
        at: event.occurred_at ?? "",
        render: () => (
          <div className="flex gap-2.5">
            <Icon className={`mt-0.5 h-3.5 w-3.5 shrink-0 ${meta.tone}`} aria-hidden />
            <div className="min-w-0">
              <p className="text-sm text-text-primary">
                {meta.label}
                {event.type === "click" && event.url ? (
                  <span className="text-text-muted"> — {event.url}</span>
                ) : null}
                {event.type === "read_time" && event.dwell_ms ? (
                  <span className="text-text-muted"> for {formatMs(event.dwell_ms)}</span>
                ) : null}
              </p>
              <p className="mt-0.5 flex flex-wrap items-center gap-1.5 text-[11px] text-text-muted">
                <span>{formatDate(event.occurred_at)}</span>
                {where ? (
                  <span className="inline-flex items-center gap-1">
                    <MapPin className="h-3 w-3" aria-hidden /> {where}
                  </span>
                ) : null}
                {device ? (
                  <span className="inline-flex items-center gap-1">
                    <Smartphone className="h-3 w-3" aria-hidden /> {device}
                  </span>
                ) : null}
                {event.is_proxy ? <span>· proxied (address bar prefetch, not a real open)</span> : null}
              </p>
            </div>
          </div>
        ),
      });
    });

  return entries.sort((a, b) => (a.at < b.at ? 1 : a.at > b.at ? -1 : 0));
}

export function ContactDrawer(props: {
  contactId: string | null;
  coaches: RawCoach[];
  onClose: () => void;
  /** Parent should re-fetch its own contact list after an edit or unsubscribe. */
  onChanged: () => void;
  onError: (message: string) => void;
  onNotice: (message: string) => void;
}): React.JSX.Element | null {
  const { contactId, coaches, onClose, onChanged, onError, onNotice } = props;

  const [contact, setContact] = useState<Contact | null>(null);
  const [sends, setSends] = useState<SendRow[]>([]);
  const [events, setEvents] = useState<EventRow[]>([]);
  const [loading, setLoading] = useState(false);
  const [editing, setEditing] = useState(false);
  const [unsubTarget, setUnsubTarget] = useState<"email" | "sms" | null>(null);
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    if (!contactId) return;
    setLoading(true);
    try {
      const result = await marketingApi.contactActivity(contactId);
      setContact(result.contact);
      setSends((result.sends as SendRow[]) ?? []);
      setEvents((result.events as EventRow[]) ?? []);
    } catch (err) {
      onError(errorMessage(err, "Could not load this contact's activity."));
    } finally {
      setLoading(false);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [contactId]);

  useEffect(() => {
    setEditing(false);
    void load();
  }, [load]);

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") onClose();
    };
    if (contactId) window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [contactId, onClose]);

  const timeline = useMemo(() => buildTimeline(sends, events), [sends, events]);

  const creatorOptions = useMemo(() => buildCreatorOptions(coaches), [coaches]);
  const creator = findCreatorOption(contact?.coach_id, creatorOptions);

  const runUnsubscribe = async () => {
    if (!contact || !unsubTarget) return;
    setBusy(true);
    try {
      await marketingApi.unsubscribeContact(contact.id, unsubTarget, "unsubscribed from Audience workspace");
      onNotice(`Unsubscribed ${contactName(contact)} from every FitFo ${unsubTarget} send.`);
      setUnsubTarget(null);
      onChanged();
      void load();
    } catch (err) {
      onError(errorMessage(err, "Could not unsubscribe this contact."));
    } finally {
      setBusy(false);
    }
  };

  if (!contactId) return null;

  return (
    <div className="fixed inset-0 z-40 flex justify-end">
      <button
        type="button"
        aria-label="Close contact"
        onClick={onClose}
        className="absolute inset-0 bg-black/60"
      />
      <div className="relative flex h-full w-full max-w-md flex-col overflow-y-auto border-l border-border bg-surface-raised p-5 shadow-2xl">
        <div className="flex items-start justify-between gap-3">
          <div className="min-w-0">
            <h2 className={cardTitleClass}>{contactName(contact)}</h2>
            <p className="mt-0.5 truncate text-xs text-text-muted">
              {contact?.source_detail ?? contact?.source ?? "—"} · joined {formatDate(contact?.created_at)}
            </p>
          </div>
          <button type="button" onClick={onClose} className={ghostButtonClass} aria-label="Close">
            <X className="h-4 w-4" />
          </button>
        </div>

        {loading && !contact ? (
          <p className="mt-6 text-sm text-text-muted">Loading…</p>
        ) : contact ? (
          <>
            <div className="mt-4 flex flex-col gap-2 rounded-xl border border-border-soft bg-surface-muted/30 p-3">
              <div className="flex items-center gap-2 text-sm">
                <Mail className="h-3.5 w-3.5 shrink-0 text-text-muted" aria-hidden />
                <span className="min-w-0 truncate text-text-secondary">{contact.email ?? "—"}</span>
                {contact.email ? <StatusPill status={contact.email_status} /> : null}
              </div>
              <div className="flex items-center gap-2 text-sm">
                <Phone className="h-3.5 w-3.5 shrink-0 text-text-muted" aria-hidden />
                <span className="min-w-0 truncate text-text-secondary">{contact.phone ?? "—"}</span>
                {contact.phone ? <StatusPill status={contact.sms_status} /> : null}
              </div>
              <div className="flex items-center gap-2 text-sm text-text-secondary">
                <Globe2 className="h-3.5 w-3.5 shrink-0 text-text-muted" aria-hidden />
                <span>{[contact.city, contact.country].filter(Boolean).join(", ") || "—"}</span>
              </div>
              <div className="flex items-center gap-2 text-sm text-text-secondary">
                <span className="inline-flex h-3.5 w-3.5 shrink-0 items-center justify-center text-text-muted">◐</span>
                <span>
                  {/* Null coach_id is a real value (FitFo-wide), not "unknown" — see types.ts's comment on Contact.coach_id. */}
                  {creator ? creator.label : "FitFo (no creator)"}
                  {contact.coach_source ? (
                    <span className="text-text-muted"> · attributed via {contact.coach_source}</span>
                  ) : null}
                </span>
              </div>
              {contact.tags.length > 0 ? (
                <div className="flex flex-wrap items-center gap-1.5 pt-1">
                  <TagIcon className="h-3.5 w-3.5 shrink-0 text-text-muted" aria-hidden />
                  {contact.tags.map((tag) => (
                    <span key={tag} className="rounded-full bg-surface-muted px-2 py-0.5 text-[11px] text-text-secondary">
                      {tag}
                    </span>
                  ))}
                </div>
              ) : null}
              {contact.converted_at ? (
                <p className="pt-1 text-[11px] text-emerald-300">Converted {formatDate(contact.converted_at)}</p>
              ) : null}
            </div>

            <div className="mt-3 flex flex-wrap gap-2">
              <button type="button" onClick={() => setEditing((v) => !v)} className={ghostButtonClass}>
                <span className="inline-flex items-center gap-1.5">
                  <Pencil className="h-3.5 w-3.5" /> {editing ? "Cancel edit" : "Edit"}
                </span>
              </button>
              {contact.email && contact.email_status !== "unsubscribed" ? (
                <button
                  type="button"
                  onClick={() => setUnsubTarget("email")}
                  className="rounded-lg border border-red-500/40 px-3 py-1.5 text-xs font-medium text-red-300 disabled:opacity-40"
                >
                  Unsubscribe email…
                </button>
              ) : null}
              {contact.phone && contact.sms_status !== "unsubscribed" ? (
                <button
                  type="button"
                  onClick={() => setUnsubTarget("sms")}
                  className="rounded-lg border border-red-500/40 px-3 py-1.5 text-xs font-medium text-red-300 disabled:opacity-40"
                >
                  Unsubscribe SMS…
                </button>
              ) : null}
            </div>

            {editing ? (
              <EditContactForm
                contact={contact}
                onCancel={() => setEditing(false)}
                onSaved={(updated) => {
                  setContact(updated);
                  setEditing(false);
                  onNotice("Contact updated.");
                  onChanged();
                }}
                onError={onError}
              />
            ) : null}

            <div className="mt-5 border-t border-border-soft pt-4">
              <WarnNote>
                Lists and campaign enrollments for one contact aren&rsquo;t shown here — no endpoint
                looks up membership in that direction (only a list&rsquo;s or campaign&rsquo;s own
                member/enrollment list, not a contact&rsquo;s). Check a specific list&rsquo;s Contacts
                view and search this person to confirm membership.
              </WarnNote>
            </div>

            <div className="mt-4">
              <h3 className="text-xs font-semibold uppercase tracking-wide text-text-muted">Timeline</h3>
              {loading ? (
                <p className="mt-2 text-xs text-text-muted">Loading…</p>
              ) : timeline.length === 0 ? (
                <p className="mt-2 text-xs text-text-muted">
                  No activity yet — this person hasn&rsquo;t been sent anything.
                </p>
              ) : (
                <ul className="mt-3 flex flex-col gap-4">
                  {timeline.map((entry, index) => (
                    <li key={`${entry.at}-${index}`}>{entry.render()}</li>
                  ))}
                </ul>
              )}
            </div>
          </>
        ) : null}
      </div>

      <ConfirmModal
        open={unsubTarget !== null}
        title={`Unsubscribe this contact's ${unsubTarget === "sms" ? "phone number" : "email"}?`}
        confirmLabel="Unsubscribe"
        danger
        busy={busy}
        onConfirm={() => void runUnsubscribe()}
        onCancel={() => setUnsubTarget(null)}
      >
        <p>
          This suppresses {contactName(contact)} across <strong>every FitFo campaign</strong>,
          permanently — not just the ones you can see from here — on this one channel. It is not
          the same as removing them from a list, which only stops this list&rsquo;s sends and can be
          undone by re-adding them.
        </p>
      </ConfirmModal>
    </div>
  );
}

function EditContactForm({
  contact,
  onCancel,
  onSaved,
  onError,
}: {
  contact: Contact;
  onCancel: () => void;
  onSaved: (updated: Contact) => void;
  onError: (message: string) => void;
}) {
  const [fullName, setFullName] = useState(contact.full_name ?? "");
  const [country, setCountry] = useState(contact.country ?? "");
  const [city, setCity] = useState(contact.city ?? "");
  const [tagsText, setTagsText] = useState(contact.tags.join(", "));
  const [busy, setBusy] = useState(false);

  const submit = async () => {
    setBusy(true);
    try {
      const result = await marketingApi.updateContact(contact.id, {
        full_name: fullName.trim() || null,
        country: country.trim().toUpperCase() || null,
        city: city.trim() || null,
        tags: tagsText
          .split(",")
          .map((t) => t.trim())
          .filter(Boolean),
      });
      onSaved(result.contact);
    } catch (err) {
      onError(errorMessage(err, "Could not update this contact."));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="mt-3 flex flex-col gap-3 rounded-xl border border-primary/30 p-3">
      <Field label="Full name">
        <TextInput value={fullName} onChange={(e) => setFullName(e.target.value)} />
      </Field>
      <div className="grid grid-cols-2 gap-3">
        <Field label="Country" hint="Two-letter code">
          <TextInput value={country} onChange={(e) => setCountry(e.target.value)} maxLength={2} />
        </Field>
        <Field label="City">
          <TextInput value={city} onChange={(e) => setCity(e.target.value)} />
        </Field>
      </div>
      <Field label="Tags" hint="Comma-separated">
        <TextInput value={tagsText} onChange={(e) => setTagsText(e.target.value)} />
      </Field>
      <div className="flex justify-end gap-2">
        <button type="button" onClick={onCancel} className={ghostButtonClass} disabled={busy}>
          Cancel
        </button>
        <button type="button" onClick={() => void submit()} className={primaryButtonClass} disabled={busy}>
          {busy ? "Saving…" : "Save"}
        </button>
      </div>
    </div>
  );
}

// Exported so `AudienceWorkspace` doesn't need its own copy of the same
// "what do we call this person" fallback chain.
export { contactName };
