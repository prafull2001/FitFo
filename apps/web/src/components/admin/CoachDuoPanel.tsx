"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { Check, Search, UserPlus, Users } from "lucide-react";

import {
  type DuoCoachConfig,
  type PublicCoachListItem,
  type StorefrontDuoConfig,
} from "@/lib/coachingApi";
import {
  COACHES_API_BASE,
  coachAdminApi,
  type CoachDetailCoach,
  type CoachSummary,
} from "./coachAdminShared";

function snapshotFromRoster(c: PublicCoachListItem): DuoCoachConfig {
  return {
    name: c.brand_name || c.name || c.handle || "Coach",
    photoUrl: c.avatar_url || undefined,
    specialty: c.specialty || undefined,
    coachId: c.id,
  };
}

/**
 * Admin builder for a coach's storefront 2-on-1 / community page. Lets an
 * operator turn a coach's solo presale page into a community by picking other
 * coaches from the roster. Presentational only — same plan, price, checkout.
 */
export function CoachDuoPanel({ coach }: { coach: CoachDetailCoach }) {
  const [roster, setRoster] = useState<PublicCoachListItem[]>([]);
  const [enabled, setEnabled] = useState(false);
  const [layout, setLayout] = useState<"equal" | "lead">("equal");
  const [tagline, setTagline] = useState("");
  const [partners, setPartners] = useState<DuoCoachConfig[]>([]);
  const [query, setQuery] = useState("");
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const [adminCoaches, res] = await Promise.all([
        coachAdminApi<CoachSummary[]>(COACHES_API_BASE),
        coachAdminApi<{ duo: StorefrontDuoConfig | null }>(
          `/api/admin/coaching/coaches/${coach.id}/duo`,
        ),
      ]);
      setRoster(
        adminCoaches
          .filter((c) => c.id !== coach.id && c.active !== false)
          .map(
            (c): PublicCoachListItem => ({
              id: c.id,
              handle: c.handle,
              name: c.name,
              brand_name: c.brand_name,
              avatar_url: null,
              listed_in_discover: c.listed_in_discover,
            }),
          ),
      );
      const duo = res.duo;
      if (duo) {
        setEnabled(duo.enabled !== false);
        setLayout(duo.layout === "lead" ? "lead" : "equal");
        setTagline(duo.tagline ?? "");
        setPartners((duo.coaches ?? []).filter((c) => c.coachId !== coach.id));
      }
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not load coaches.");
    } finally {
      setLoading(false);
    }
  }, [coach.id]);

  useEffect(() => {
    void load();
  }, [load]);

  const selectedIds = useMemo(
    () => new Set(partners.map((p) => p.coachId).filter(Boolean)),
    [partners],
  );

  const togglePartner = (c: PublicCoachListItem) => {
    setSaved(false);
    setPartners((prev) =>
      selectedIds.has(c.id)
        ? prev.filter((p) => p.coachId !== c.id)
        : [...prev, snapshotFromRoster(c)],
    );
  };

  const filtered = roster.filter((c) => {
    const q = query.trim().toLowerCase();
    if (!q) return true;
    return (
      (c.brand_name || "").toLowerCase().includes(q) ||
      (c.name || "").toLowerCase().includes(q) ||
      (c.handle || "").toLowerCase().includes(q)
    );
  });

  const ownerSnapshot: DuoCoachConfig = {
    name: coach.brand_name || coach.name || coach.handle || "Coach",
    photoUrl: coach.photo_url || undefined,
    coachId: coach.id,
  };

  const canSave = !enabled || partners.length >= 1;

  const save = async () => {
    if (busy || !canSave) return;
    setBusy(true);
    setError(null);
    setSaved(false);
    try {
      const coaches =
        layout === "equal" ? [ownerSnapshot, ...partners] : [...partners];
      const config: StorefrontDuoConfig = {
        enabled,
        layout,
        tagline: tagline.trim() || null,
        coaches,
      };
      await coachAdminApi(`/api/admin/coaching/coaches/${coach.id}/duo`, {
        method: "PUT",
        body: JSON.stringify(config),
      });
      setSaved(true);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not save.");
    } finally {
      setBusy(false);
    }
  };

  const ownerFirst = (coach.brand_name || coach.name || "Coach").split(/\s+/)[0];
  const names = [ownerFirst, ...partners.map((p) => p.name.split(/\s+/)[0])];
  const previewName =
    names.length <= 2
      ? names.join(" & ")
      : `${names.slice(0, -1).join(", ")} & ${names[names.length - 1]}`;

  return (
    <section className="mt-8 rounded-2xl border border-border-soft bg-surface p-6">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2 className="flex items-center gap-2 text-lg font-bold text-text-primary">
            <Users size={17} className="text-primary" />
            Community / 2-on-1 page
          </h2>
          <p className="mt-0.5 text-sm text-text-muted">
            {enabled
              ? `Presale page is presented as a community: ${previewName}.`
              : "Turn this coach's solo presale page into a community with other coaches — shown together, one plan."}
          </p>
        </div>
        <button
          type="button"
          onClick={() => {
            setEnabled((v) => !v);
            setSaved(false);
          }}
          aria-pressed={enabled}
          aria-label="Toggle community page"
          className={`relative h-7 w-12 shrink-0 rounded-full transition ${
            enabled ? "bg-primary" : "border border-border-soft bg-surface-muted"
          }`}
        >
          <span
            className={`absolute top-1 h-5 w-5 rounded-full bg-white shadow transition-all ${
              enabled ? "left-6" : "left-1"
            }`}
          />
        </button>
      </div>

      {enabled ? (
        <div className="mt-4 space-y-4">
          {/* Layout */}
          <div>
            <p className="text-xs font-medium text-text-secondary">Layout</p>
            <div className="mt-2 grid grid-cols-1 gap-2 sm:grid-cols-2">
              {(
                [
                  {
                    id: "equal",
                    title: "Equal co-hosts",
                    desc: "Both shown together, combined name",
                  },
                  {
                    id: "lead",
                    title: "This coach is the lead",
                    desc: "Main photo + partners as accents",
                  },
                ] as const
              ).map((opt) => (
                <button
                  key={opt.id}
                  type="button"
                  onClick={() => {
                    setLayout(opt.id);
                    setSaved(false);
                  }}
                  className={`rounded-xl border p-3 text-left transition ${
                    layout === opt.id
                      ? "border-primary bg-primary/10"
                      : "border-border-soft bg-surface-muted hover:border-border"
                  }`}
                >
                  <span className="block text-sm font-semibold text-text-primary">
                    {opt.title}
                  </span>
                  <span className="mt-0.5 block text-xs text-text-muted">
                    {opt.desc}
                  </span>
                </button>
              ))}
            </div>
          </div>

          {/* Tagline */}
          <label className="block text-xs font-medium text-text-secondary">
            Tagline (optional)
            <input
              value={tagline}
              onChange={(e) => {
                setTagline(e.target.value);
                setSaved(false);
              }}
              placeholder="One community, two coaches, all in the FitFo app."
              className="mt-1.5 w-full rounded-xl border border-border-soft bg-surface-muted px-4 py-3 text-sm text-text-primary outline-none transition focus:border-primary"
            />
          </label>

          {/* Coach picker */}
          <div>
            <p className="text-xs font-medium text-text-secondary">
              Coaches in this community
              {partners.length ? ` · ${partners.length} selected` : ""}
            </p>
            <div className="mt-2 flex items-center gap-2 rounded-xl border border-border-soft bg-surface-muted px-3">
              <Search size={14} className="text-text-muted" />
              <input
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder="Search coaches…"
                className="w-full bg-transparent py-2.5 text-sm text-text-primary outline-none placeholder:text-text-muted"
              />
            </div>

            {loading ? (
              <p className="mt-3 text-sm text-text-muted">Loading coaches…</p>
            ) : filtered.length === 0 ? (
              <p className="mt-3 text-sm text-text-muted">No other coaches found.</p>
            ) : (
              <div className="mt-2 max-h-72 space-y-1.5 overflow-y-auto pr-1">
                {filtered.map((c) => {
                  const active = selectedIds.has(c.id);
                  return (
                    <button
                      key={c.id}
                      type="button"
                      onClick={() => togglePartner(c)}
                      className={`flex w-full items-center gap-3 rounded-xl border p-2.5 text-left transition ${
                        active
                          ? "border-primary bg-primary/10"
                          : "border-border-soft bg-surface-muted hover:border-border"
                      }`}
                    >
                      <span className="relative h-10 w-10 shrink-0 overflow-hidden rounded-full bg-surface ring-1 ring-border-soft">
                        {c.avatar_url ? (
                          // eslint-disable-next-line @next/next/no-img-element
                          <img
                            src={c.avatar_url}
                            alt={c.brand_name || c.name || ""}
                            className="h-full w-full object-cover"
                            referrerPolicy="no-referrer"
                          />
                        ) : (
                          <span className="flex h-full w-full items-center justify-center text-sm font-bold text-text-muted">
                            {(c.brand_name || c.name || "?").charAt(0).toUpperCase()}
                          </span>
                        )}
                      </span>
                      <span className="min-w-0 flex-1">
                        <span className="block truncate text-sm font-semibold text-text-primary">
                          {c.brand_name || c.name}
                        </span>
                        <span className="block truncate text-xs text-text-muted">
                          {c.handle ? `@${c.handle}` : c.specialty || ""}
                        </span>
                      </span>
                      <span
                        className={`flex h-6 w-6 shrink-0 items-center justify-center rounded-full ${
                          active
                            ? "bg-primary text-black"
                            : "border border-border-soft text-text-muted"
                        }`}
                      >
                        {active ? (
                          <Check size={13} strokeWidth={3} />
                        ) : (
                          <UserPlus size={13} />
                        )}
                      </span>
                    </button>
                  );
                })}
              </div>
            )}
          </div>

          {!canSave ? (
            <p className="text-xs text-amber-400">Pick at least one other coach.</p>
          ) : null}
        </div>
      ) : null}

      {error ? <p className="mt-3 text-sm text-red-300">{error}</p> : null}

      <div className="mt-4 flex items-center gap-3">
        <button
          type="button"
          onClick={() => void save()}
          disabled={busy || loading || !canSave}
          className="rounded-lg bg-primary px-4 py-2 text-sm font-semibold text-black transition hover:bg-primary-bright disabled:opacity-50"
        >
          {busy ? "Saving…" : "Save community page"}
        </button>
        {saved ? (
          <span className="inline-flex items-center gap-1.5 text-sm text-primary">
            <Check size={14} /> Saved
          </span>
        ) : null}
      </div>
    </section>
  );
}
