"use client";

/**
 * Engine-wide controls: the master send switch, caps, tracking, inbound
 * forwarding, defaults, test recipients, and channel health.
 *
 * The master switch is deliberately its own thing, not a field in the general
 * settings form below — flipping it on is the one action in this whole
 * dashboard that makes real messages go out, so it gets its own confirm flow
 * and takes effect immediately rather than waiting on a "Save changes" click.
 */

import { useCallback, useEffect, useMemo, useState } from "react";
import { Trash2 } from "lucide-react";

import type { MarketingSettings, Overview, TestRecipient } from "./types";
import { marketingApi } from "./api";
import {
  Card,
  ConfirmModal,
  Field,
  TextInput,
  Toggle,
  WarnNote,
  ghostButtonClass,
  primaryButtonClass,
} from "./ui";

function StatusDot({ ok }: { ok: boolean }) {
  return <span className={`inline-block h-2 w-2 shrink-0 rounded-full ${ok ? "bg-emerald-400" : "bg-red-400"}`} />;
}

function diffSettings(base: MarketingSettings, draft: MarketingSettings): Partial<MarketingSettings> {
  const patch: Record<string, unknown> = {};
  (Object.keys(draft) as (keyof MarketingSettings)[]).forEach((key) => {
    if (key === "engine_enabled") return; // the master switch manages itself
    if (base[key] !== draft[key]) patch[key] = draft[key];
  });
  return patch as Partial<MarketingSettings>;
}

export function EngineSettingsPanel({
  overview,
  onRefresh,
  onError,
  onNotice,
}: {
  overview: Overview;
  onRefresh: () => void;
  onError: (message: string) => void;
  onNotice: (message: string) => void;
}): React.JSX.Element {
  // ---- master switch ----
  const engineEnabled = overview.settings.engine_enabled;
  const [confirmEnable, setConfirmEnable] = useState(false);
  const [masterBusy, setMasterBusy] = useState(false);

  const setEngineEnabled = useCallback(
    async (next: boolean) => {
      setMasterBusy(true);
      try {
        await marketingApi.updateSettings({ engine_enabled: next });
        onNotice(next ? "Sending engine enabled." : "Sending engine disabled.");
        onRefresh();
      } catch (err) {
        onError(err instanceof Error ? err.message : "Failed to update the master switch.");
      } finally {
        setMasterBusy(false);
        setConfirmEnable(false);
      }
    },
    [onNotice, onError, onRefresh],
  );

  const onToggleEngine = (next: boolean) => {
    if (next) setConfirmEnable(true);
    else void setEngineEnabled(false);
  };

  // ---- caps / tracking / inbound / defaults draft ----
  const [draft, setDraft] = useState<MarketingSettings>(overview.settings);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    setDraft(overview.settings);
     
  }, [overview.settings]);

  const patch = useMemo(() => diffSettings(overview.settings, draft), [overview.settings, draft]);
  const dirty = Object.keys(patch).length > 0;

  const update = <K extends keyof MarketingSettings>(key: K, value: MarketingSettings[K]) => {
    setDraft((current) => ({ ...current, [key]: value }));
  };

  const saveDraft = useCallback(async () => {
    if (Object.keys(patch).length === 0) return;
    setSaving(true);
    try {
      await marketingApi.updateSettings(patch);
      onNotice("Settings saved.");
      onRefresh();
    } catch (err) {
      onError(err instanceof Error ? err.message : "Failed to save settings.");
    } finally {
      setSaving(false);
    }
  }, [patch, onNotice, onError, onRefresh]);

  // ---- test recipients ----
  const [recipients, setRecipients] = useState<TestRecipient[]>([]);
  const [addLabel, setAddLabel] = useState("");
  const [addEmail, setAddEmail] = useState("");
  const [addPhone, setAddPhone] = useState("");
  const [addBusy, setAddBusy] = useState(false);
  const [deleteBusyId, setDeleteBusyId] = useState<string | null>(null);

  const loadRecipients = useCallback(async () => {
    try {
      const res = await marketingApi.testRecipients();
      setRecipients(res.recipients);
    } catch (err) {
      onError(err instanceof Error ? err.message : "Failed to load test recipients.");
    }
  }, [onError]);

  useEffect(() => {
    void loadRecipients();
  }, [loadRecipients]);

  const addRecipient = useCallback(async () => {
    if (!addLabel.trim() || (!addEmail.trim() && !addPhone.trim())) return;
    setAddBusy(true);
    try {
      await marketingApi.addTestRecipient({
        label: addLabel.trim(),
        email: addEmail.trim() || undefined,
        phone: addPhone.trim() || undefined,
      });
      setAddLabel("");
      setAddEmail("");
      setAddPhone("");
      await loadRecipients();
      onNotice("Test recipient added.");
    } catch (err) {
      onError(err instanceof Error ? err.message : "Failed to add test recipient.");
    } finally {
      setAddBusy(false);
    }
  }, [addLabel, addEmail, addPhone, loadRecipients, onNotice, onError]);

  const removeRecipient = useCallback(
    async (id: string) => {
      setDeleteBusyId(id);
      try {
        await marketingApi.removeTestRecipient(id);
        await loadRecipients();
      } catch (err) {
        onError(err instanceof Error ? err.message : "Failed to remove test recipient.");
      } finally {
        setDeleteBusyId(null);
      }
    },
    [loadRecipients, onError],
  );

  return (
    <div className="flex flex-col gap-6">
      <Card title="Master switch">
        <Toggle
          checked={engineEnabled}
          onChange={onToggleEngine}
          disabled={masterBusy}
          label={engineEnabled ? "Sending engine is ON" : "Sending engine is OFF"}
          hint="When on, active campaigns send real email and SMS on their normal schedule. Turning it off stops new sends immediately and needs no confirmation."
        />
      </Card>

      <Card title="Channel health">
        <div className="grid gap-2 sm:grid-cols-3">
          <span className="flex items-center gap-2 text-sm text-text-secondary">
            <StatusDot ok={overview.channels.email.configured} /> Email provider configured
          </span>
          <span className="flex items-center gap-2 text-sm text-text-secondary">
            <StatusDot ok={overview.channels.sms.configured} /> SMS provider configured
          </span>
          <span className="flex items-center gap-2 text-sm text-text-secondary">
            <StatusDot ok={overview.tables_ready} /> Database tables ready
          </span>
        </div>
        {!overview.tables_ready ? (
          <div className="mt-3">
            <WarnNote>
              The marketing tables aren&apos;t deployed yet. Run{" "}
              <span className="font-mono">{overview.migration_file}</span> in the Supabase SQL editor before
              enabling the engine or sending anything.
            </WarnNote>
          </div>
        ) : null}
      </Card>

      <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-border-soft bg-surface-muted/40 px-4 py-3">
        <p className="text-sm text-text-secondary">
          {dirty ? "Unsaved changes to caps, tracking, inbound, or defaults." : "Caps, tracking, inbound, and defaults are saved."}
        </p>
        <div className="flex gap-2">
          <button type="button" disabled={!dirty || saving} onClick={() => setDraft(overview.settings)} className={ghostButtonClass}>
            Discard
          </button>
          <button type="button" disabled={!dirty || saving} onClick={() => void saveDraft()} className={primaryButtonClass}>
            {saving ? "Saving…" : "Save changes"}
          </button>
        </div>
      </div>

      <Card title="Caps">
        <div className="grid gap-3 sm:grid-cols-2">
          <Field label="SMS daily segment cap" hint="Segments, not messages — a 2-segment text burns 2 against this cap.">
            <TextInput
              type="number"
              min={0}
              value={draft.sms_daily_segment_cap}
              onChange={(e) => update("sms_daily_segment_cap", Number(e.target.value) || 0)}
            />
          </Field>
          <Field label="Email daily cap" hint="Messages per day, across every campaign combined.">
            <TextInput
              type="number"
              min={0}
              value={draft.email_daily_cap}
              onChange={(e) => update("email_daily_cap", Number(e.target.value) || 0)}
            />
          </Field>
        </div>
        <div className="mt-3">
          <Toggle
            checked={draft.sms_carrier_verified}
            onChange={(next) => update("sms_carrier_verified", next)}
            label="10DLC brand is carrier-verified"
            hint="Only turn this on after external vetting actually completes — this flag documents reality, it doesn't change what T-Mobile allows. Leaving it off when verification is pending is what shows the warning on the Pricing tab."
          />
        </div>
      </Card>

      <Card title="Tracking">
        <div className="flex flex-col gap-2">
          <Toggle
            checked={draft.open_tracking_enabled}
            onChange={(next) => update("open_tracking_enabled", next)}
            label="Open tracking"
            hint="Embeds a 1x1 pixel in emails; a fetch of it counts as an open. Apple Mail Privacy Protection and Gmail's image cache both pre-fetch it automatically, which inflates this number — see Analytics for the human-only figure."
          />
          <Toggle
            checked={draft.click_tracking_enabled}
            onChange={(next) => update("click_tracking_enabled", next)}
            label="Click tracking"
            hint="Rewrites every link in a message through a redirect we own, then forwards to the real destination, so the click can be attributed to a step and a link."
          />
          <Toggle
            checked={draft.read_time_tracking_enabled}
            onChange={(next) => update("read_time_tracking_enabled", next)}
            label="Read time tracking"
            hint={`Holds the tracking pixel's connection open for as long as the message stays displayed, capped at ${draft.read_time_max_seconds}s, to approximate how long it was read.`}
          />
          <Field
            label="Read time cap (seconds)"
            hint="How long the pixel connection is held open before the server forces it closed."
            className="max-w-[220px]"
          >
            <TextInput
              type="number"
              min={1}
              value={draft.read_time_max_seconds}
              onChange={(e) => update("read_time_max_seconds", Number(e.target.value) || 0)}
            />
          </Field>
          <Toggle
            checked={draft.geo_tracking_enabled}
            onChange={(next) => update("geo_tracking_enabled", next)}
            label="Geo tracking"
            hint="Uses the CDN's edge-location headers for a coarse location on every open/click, and only performs a full IP lookup when one is configured."
          />
        </div>
      </Card>

      <Card title="Inbound">
        <div className="flex flex-col gap-3">
          <Toggle
            checked={draft.inbound_forward_enabled}
            onChange={(next) => update("inbound_forward_enabled", next)}
            label="Forward inbound replies"
            hint="When on, every reply is also emailed to the address below (STOP/START/HELP keyword traffic is excluded — that's handled automatically)."
          />
          <Field label="Forward-to email">
            <TextInput
              type="email"
              value={draft.inbound_forward_email}
              onChange={(e) => update("inbound_forward_email", e.target.value)}
            />
          </Field>
        </div>
      </Card>

      <Card title="Defaults">
        <div className="grid gap-3 sm:grid-cols-2">
          <Field label="Default from name">
            <TextInput value={draft.default_from_name} onChange={(e) => update("default_from_name", e.target.value)} />
          </Field>
          <Field label="Default from email">
            <TextInput
              type="email"
              value={draft.default_from_email}
              onChange={(e) => update("default_from_email", e.target.value)}
            />
          </Field>
          <Field label="Default reply-to" className="sm:col-span-2">
            <TextInput
              type="email"
              value={draft.default_reply_to}
              onChange={(e) => update("default_reply_to", e.target.value)}
            />
          </Field>
        </div>
      </Card>

      <Card title="Test recipients">
        <p className="text-xs text-text-muted">
          Test sends bypass the opt-out list entirely, which is why a destination has to be added here first —
          this allowlist is what lets someone test with their own email or phone even if they previously opted out.
        </p>
        <ul className="mt-3 flex flex-col divide-y divide-border-soft">
          {recipients.length === 0 ? (
            <li className="py-2 text-sm text-text-muted">No test recipients yet.</li>
          ) : (
            recipients.map((recipient) => (
              <li key={recipient.id} className="flex items-center justify-between gap-3 py-2">
                <div className="min-w-0">
                  <p className="truncate text-sm text-text-primary">{recipient.label}</p>
                  <p className="truncate text-xs text-text-muted">
                    {[recipient.email, recipient.phone].filter(Boolean).join(" · ") || "—"}
                  </p>
                </div>
                <button
                  type="button"
                  disabled={deleteBusyId === recipient.id}
                  onClick={() => void removeRecipient(recipient.id)}
                  className="shrink-0 rounded-lg p-1.5 text-text-muted hover:text-red-300 disabled:opacity-40"
                  aria-label={`Remove ${recipient.label}`}
                >
                  <Trash2 className="h-4 w-4" />
                </button>
              </li>
            ))
          )}
        </ul>
        <div className="mt-3 grid gap-2 sm:grid-cols-4">
          <TextInput value={addLabel} onChange={(e) => setAddLabel(e.target.value)} placeholder="Label" />
          <TextInput
            type="email"
            value={addEmail}
            onChange={(e) => setAddEmail(e.target.value)}
            placeholder="Email (optional)"
          />
          <TextInput
            type="tel"
            value={addPhone}
            onChange={(e) => setAddPhone(e.target.value)}
            placeholder="Phone (optional)"
          />
          <button
            type="button"
            disabled={addBusy || !addLabel.trim() || (!addEmail.trim() && !addPhone.trim())}
            onClick={() => void addRecipient()}
            className={primaryButtonClass}
          >
            {addBusy ? "Adding…" : "Add"}
          </button>
        </div>
      </Card>

      <ConfirmModal
        open={confirmEnable}
        title="Enable the sending engine?"
        confirmLabel="Enable sending"
        requirePhrase="ENABLE SENDING"
        danger
        busy={masterBusy}
        onCancel={() => setConfirmEnable(false)}
        onConfirm={() => void setEngineEnabled(true)}
      >
        <p>Every active campaign will begin sending real email and SMS on the next scheduler tick. This is not a test.</p>
      </ConfirmModal>
    </div>
  );
}
