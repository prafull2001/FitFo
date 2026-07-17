"use client";

import { useEffect, useState, type ChangeEvent, type ReactNode } from "react";
import { X } from "lucide-react";

import {
  updateClientSettings,
  type ClientProfilePatch,
  type CohortClient,
} from "@/lib/coachingApi";

const STATUS_OPTIONS = [
  { value: "active", label: "Active" },
  { value: "waitlist", label: "Waitlist" },
  { value: "paused", label: "Paused" },
  { value: "cancelled", label: "Cancelled" },
] as const;

const TIER_OPTIONS = [
  { value: "", label: "No tier" },
  { value: "solo", label: "1:1 / Solo" },
  { value: "group", label: "Group" },
  { value: "app", label: "App" },
  { value: "community", label: "Community" },
] as const;

type FormState = {
  name: string;
  preferred_name: string;
  email: string;
  phone: string;
  status: string;
  tier: string;
  goal_statement: string;
  instagram_handle: string;
  timezone: string;
  check_in_interval_days: string;
};

function formFromClient(
  client: CohortClient,
  deepClient?: Record<string, unknown> | null,
): FormState {
  const deep = deepClient ?? {};
  const str = (key: string, fallback = "") => {
    const fromDeep = deep[key];
    if (typeof fromDeep === "string") return fromDeep;
    if (fromDeep == null) return fallback;
    return String(fromDeep);
  };
  const num = (key: string, fallback: number) => {
    const fromDeep = deep[key];
    if (typeof fromDeep === "number" && Number.isFinite(fromDeep)) return fromDeep;
    return fallback;
  };

  return {
    name: client.name || str("name"),
    preferred_name: client.preferred_name || str("preferred_name"),
    email: client.email || str("email"),
    phone: client.phone || str("phone"),
    status: (client.status || str("status", "active")).toLowerCase(),
    tier: (client.tier || str("tier")).toLowerCase(),
    goal_statement: client.goal_statement || str("goal_statement"),
    instagram_handle: (client.instagram_handle || str("instagram_handle")).replace(
      /^@+/,
      "",
    ),
    timezone: client.timezone || str("timezone"),
    check_in_interval_days: String(
      client.check_in_interval_days ?? num("check_in_interval_days", 7),
    ),
  };
}

function Field({
  label,
  children,
}: {
  label: string;
  children: ReactNode;
}) {
  return (
    <label className="block">
      <span className="mb-1.5 block text-[11px] font-bold uppercase tracking-wide text-text-faint">
        {label}
      </span>
      {children}
    </label>
  );
}

const inputCls =
  "w-full rounded-xl border border-border-soft bg-surface-muted px-3 py-2.5 text-sm text-text-primary outline-none transition focus:border-primary/50";

export function EditClientModal({
  client,
  deepClient,
  onClose,
  onSaved,
}: {
  client: CohortClient;
  deepClient?: Record<string, unknown> | null;
  onClose: () => void;
  onSaved: (patch: Partial<CohortClient>) => void;
}) {
  const [form, setForm] = useState<FormState>(() => formFromClient(client, deepClient));
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    setForm(formFromClient(client, deepClient));
  }, [client, deepClient]);

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  const set =
    (key: keyof FormState) =>
    (e: ChangeEvent<HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement>) => {
      setForm((prev) => ({ ...prev, [key]: e.target.value }));
    };

  const save = async () => {
    const name = form.name.trim();
    if (!name) {
      setError("Name is required.");
      return;
    }
    const interval = Number.parseInt(form.check_in_interval_days, 10);
    if (!Number.isFinite(interval) || interval < 1 || interval > 30) {
      setError("Check-in interval must be between 1 and 30 days.");
      return;
    }

    const patch: ClientProfilePatch = {
      name,
      preferred_name: form.preferred_name.trim() || null,
      email: form.email.trim() || null,
      phone: form.phone.trim() || null,
      status: form.status.trim() || "active",
      tier: form.tier.trim() || null,
      goal_statement: form.goal_statement.trim() || null,
      instagram_handle: form.instagram_handle.trim().replace(/^@+/, "") || null,
      timezone: form.timezone.trim() || null,
      check_in_interval_days: interval,
    };

    setSaving(true);
    setError(null);
    try {
      const res = await updateClientSettings(client.id, patch);
      const row = res.client ?? {};
      onSaved({
        name: (row.name as string | null | undefined) ?? patch.name ?? null,
        preferred_name:
          (row.preferred_name as string | null | undefined) ?? patch.preferred_name ?? null,
        email: (row.email as string | null | undefined) ?? patch.email ?? null,
        phone: (row.phone as string | null | undefined) ?? patch.phone ?? null,
        status: (row.status as string | null | undefined) ?? patch.status ?? null,
        tier: (row.tier as string | null | undefined) ?? patch.tier ?? null,
        goal_statement:
          (row.goal_statement as string | null | undefined) ?? patch.goal_statement ?? null,
        instagram_handle:
          (row.instagram_handle as string | null | undefined) ??
          patch.instagram_handle ??
          null,
        timezone: (row.timezone as string | null | undefined) ?? patch.timezone ?? null,
        check_in_interval_days:
          (row.check_in_interval_days as number | null | undefined) ??
          patch.check_in_interval_days ??
          null,
      });
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not save client.");
    } finally {
      setSaving(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4"
      onClick={onClose}
      role="presentation"
    >
      <div
        className="max-h-[90vh] w-full max-w-lg overflow-y-auto rounded-2xl border border-border-soft bg-surface shadow-2xl shadow-black/40"
        onClick={(event) => event.stopPropagation()}
        role="dialog"
        aria-modal="true"
        aria-labelledby="edit-client-title"
      >
        <div className="sticky top-0 z-10 flex items-center justify-between border-b border-border-soft bg-surface px-4 py-3">
          <h3 id="edit-client-title" className="text-sm font-semibold text-text-primary">
            Edit client
          </h3>
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg p-1.5 text-text-muted transition hover:bg-surface-muted hover:text-text-primary"
            aria-label="Close"
          >
            <X size={16} />
          </button>
        </div>

        <div className="space-y-5 px-4 py-4">
          <section className="space-y-3">
            <p className="text-[11px] font-bold uppercase tracking-wide text-text-faint">
              Identity
            </p>
            <div className="grid gap-3 sm:grid-cols-2">
              <Field label="Full name">
                <input className={inputCls} value={form.name} onChange={set("name")} />
              </Field>
              <Field label="Preferred name">
                <input
                  className={inputCls}
                  value={form.preferred_name}
                  onChange={set("preferred_name")}
                  placeholder="What you call them"
                />
              </Field>
              <Field label="Email">
                <input
                  className={inputCls}
                  type="email"
                  value={form.email}
                  onChange={set("email")}
                  autoComplete="off"
                />
              </Field>
              <Field label="Phone">
                <input className={inputCls} value={form.phone} onChange={set("phone")} />
              </Field>
              <Field label="Instagram">
                <input
                  className={inputCls}
                  value={form.instagram_handle}
                  onChange={set("instagram_handle")}
                  placeholder="handle"
                />
              </Field>
              <Field label="Timezone">
                <input
                  className={inputCls}
                  value={form.timezone}
                  onChange={set("timezone")}
                  placeholder="America/New_York"
                />
              </Field>
            </div>
          </section>

          <section className="space-y-3">
            <p className="text-[11px] font-bold uppercase tracking-wide text-text-faint">
              Coaching
            </p>
            <div className="grid gap-3 sm:grid-cols-2">
              <Field label="Status">
                <select className={inputCls} value={form.status} onChange={set("status")}>
                  {STATUS_OPTIONS.map((opt) => (
                    <option key={opt.value} value={opt.value}>
                      {opt.label}
                    </option>
                  ))}
                </select>
              </Field>
              <Field label="Tier">
                <select className={inputCls} value={form.tier} onChange={set("tier")}>
                  {TIER_OPTIONS.map((opt) => (
                    <option key={opt.value || "none"} value={opt.value}>
                      {opt.label}
                    </option>
                  ))}
                  {form.tier &&
                  !TIER_OPTIONS.some((opt) => opt.value === form.tier) ? (
                    <option value={form.tier}>{form.tier}</option>
                  ) : null}
                </select>
              </Field>
              <Field label="Check-in every (days)">
                <input
                  className={inputCls}
                  type="number"
                  min={1}
                  max={30}
                  value={form.check_in_interval_days}
                  onChange={set("check_in_interval_days")}
                />
              </Field>
            </div>
            <Field label="Goal">
              <textarea
                className={`${inputCls} min-h-[88px] resize-y`}
                value={form.goal_statement}
                onChange={set("goal_statement")}
                placeholder="What are they working toward?"
              />
            </Field>
          </section>

          {error ? <p className="text-sm text-red-400">{error}</p> : null}
        </div>

        <div className="sticky bottom-0 flex items-center justify-end gap-2 border-t border-border-soft bg-surface px-4 py-3">
          <button
            type="button"
            onClick={onClose}
            className="rounded-[10px] border border-border-soft bg-surface-muted px-3.5 py-2 text-sm font-bold text-text-secondary transition hover:text-text-primary"
          >
            Cancel
          </button>
          <button
            type="button"
            disabled={saving}
            onClick={() => void save()}
            className="rounded-[10px] bg-primary px-3.5 py-2 text-sm font-bold text-black transition hover:bg-primary-bright disabled:opacity-50"
          >
            {saving ? "Saving…" : "Save changes"}
          </button>
        </div>
      </div>
    </div>
  );
}
