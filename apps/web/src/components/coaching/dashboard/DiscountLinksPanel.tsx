"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { Check, Copy, Link2, MessageSquare, Plus, Trash2 } from "lucide-react";

import {
  activateDiscountLink,
  createDiscountLink,
  deactivateDiscountLink,
  deleteDiscountLink,
  listDiscountLinks,
  type CoachDiscountLink,
} from "@/lib/coachingApi";

import { DASHBOARD } from "./dashboardTheme";

function discountSmsBody(link: CoachDiscountLink): string {
  const url = (link.url || "").trim();
  const offer =
    link.intro_price_cents != null
      ? link.intro_price_cents === 0
        ? "free 7-day trial"
        : "first week special"
      : `${link.discount_pct ?? 0}% off`;
  return `hey, lock your spot — ${offer}. tap here:\n\n${url}`;
}

type OfferKind = "percent" | "intro_week";

function formatIntroDollars(cents: number): string {
  if (cents <= 0) return "Free";
  const dollars = cents / 100;
  return Number.isInteger(dollars) ? `$${dollars}` : `$${dollars.toFixed(2)}`;
}

function durationLabel(link: CoachDiscountLink): string {
  if (link.intro_price_cents != null) {
    const days = link.intro_days && link.intro_days > 0 ? link.intro_days : 7;
    if (link.intro_price_cents === 0) {
      return days === 7 ? "Free trial" : `Free ${days}-day trial`;
    }
    return days === 7 ? "First week" : `First ${days} days`;
  }
  const months = link.discount_duration_months;
  if (months == null) return "Forever";
  if (months <= 1) return "First month";
  return `First ${months} months`;
}

function offerLabel(link: CoachDiscountLink): string {
  if (link.intro_price_cents != null) {
    if (link.intro_price_cents === 0) return "Free 7-day trial";
    return `${formatIntroDollars(link.intro_price_cents)} first week`;
  }
  return `${link.discount_pct ?? 0}% off`;
}

export function DiscountLinksPanel({
  onLinksChange,
}: {
  onLinksChange?: (items: CoachDiscountLink[]) => void;
} = {}) {
  const [items, setItems] = useState<CoachDiscountLink[]>([]);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [code, setCode] = useState("");
  const [offerKind, setOfferKind] = useState<OfferKind>("percent");
  const [pct, setPct] = useState(20);
  const [introDollars, setIntroDollars] = useState(1);
  const [duration, setDuration] = useState<"1" | "3" | "forever">("1");
  const [maxUses, setMaxUses] = useState("");
  const [copiedId, setCopiedId] = useState<string | null>(null);

  // Keep the latest callback in a ref so a new inline `onLinksChange` from the
  // parent doesn't change `reload`'s identity and retrigger the load effect
  // (which would cause an infinite fetch loop / stuck "Loading…").
  const onLinksChangeRef = useRef(onLinksChange);
  useEffect(() => {
    onLinksChangeRef.current = onLinksChange;
  }, [onLinksChange]);

  const replaceItems = useCallback((next: CoachDiscountLink[]) => {
    setItems(next);
    onLinksChangeRef.current?.(next);
  }, []);

  const updateItems = useCallback(
    (updater: (prev: CoachDiscountLink[]) => CoachDiscountLink[]) => {
      setItems((prev) => {
        const next = updater(prev);
        onLinksChangeRef.current?.(next);
        return next;
      });
    },
    [],
  );

  const reload = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await listDiscountLinks();
      replaceItems(res.items ?? []);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not load discount links.");
    } finally {
      setLoading(false);
    }
  }, [replaceItems]);

  useEffect(() => {
    void reload();
  }, [reload]);

  const onCreate = async () => {
    if (busy) return;
    setBusy(true);
    setError(null);
    try {
      const res =
        offerKind === "intro_week"
          ? await createDiscountLink({
              code: code.trim().toUpperCase(),
              intro_price_cents: Math.round(Math.max(0, introDollars) * 100),
              intro_days: 7,
              max_uses: maxUses.trim() ? Number(maxUses) : null,
            })
          : await createDiscountLink({
              code: code.trim().toUpperCase(),
              discount_pct: pct,
              forever: duration === "forever",
              discount_duration_months:
                duration === "forever" ? null : Number(duration),
              max_uses: maxUses.trim() ? Number(maxUses) : null,
            });
      updateItems((prev) => [res.item, ...prev]);
      setCode("");
      setMaxUses("");
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not create link.");
    } finally {
      setBusy(false);
    }
  };

  const copyUrl = async (link: CoachDiscountLink) => {
    if (!link.url) return;
    try {
      await navigator.clipboard.writeText(link.url);
      setCopiedId(link.id);
      window.setTimeout(() => setCopiedId(null), 1600);
    } catch {
      window.prompt("Copy discount link:", link.url);
    }
  };

  const toggleActive = async (link: CoachDiscountLink) => {
    setBusy(true);
    setError(null);
    try {
      const res = link.active
        ? await deactivateDiscountLink(link.id)
        : await activateDiscountLink(link.id);
      updateItems((prev) =>
        prev.map((row) => (row.id === link.id ? res.item : row)),
      );
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not update link.");
    } finally {
      setBusy(false);
    }
  };

  const onDelete = async (link: CoachDiscountLink) => {
    if (busy) return;
    setBusy(true);
    setError(null);
    try {
      await deleteDiscountLink(link.id);
      updateItems((prev) => prev.filter((row) => row.id !== link.id));
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not delete link.");
    } finally {
      setBusy(false);
    }
  };

  return (
    <section
      className="mb-3.5 overflow-hidden rounded-xl border"
      style={{ borderColor: DASHBOARD.border, background: DASHBOARD.cardAlt }}
    >
      <div className="flex flex-wrap items-start justify-between gap-3 px-5 py-4">
        <div className="min-w-0">
          <div className="flex items-center gap-2">
            <Link2 size={15} style={{ color: DASHBOARD.accentSoft }} />
            <h3 className="text-[14px] font-bold" style={{ color: DASHBOARD.text }}>
              Discount links
            </h3>
          </div>
          <p className="mt-1 text-[12.5px]" style={{ color: DASHBOARD.textMuted }}>
            Share a link — percent off, $ first week, or $0 for a free 7-day trial
            (card down today, full rate after 7 days).
          </p>
        </div>
      </div>

      <div
        className="space-y-3 border-t px-5 py-4"
        style={{ borderColor: DASHBOARD.border }}
      >
        <div className="flex flex-wrap gap-1.5">
          {(
            [
              ["percent", "% off"],
              ["intro_week", "$ first week"],
            ] as const
          ).map(([value, label]) => {
            const active = offerKind === value;
            return (
              <button
                key={value}
                type="button"
                onClick={() => setOfferKind(value)}
                className="h-8 rounded-md px-3 text-[12px] font-semibold"
                style={{
                  background: active ? DASHBOARD.accentMutedBg : DASHBOARD.elevated,
                  color: active ? DASHBOARD.accentSoft : DASHBOARD.textMuted,
                }}
              >
                {label}
              </button>
            );
          })}
        </div>

        <div className="flex flex-col gap-2 sm:flex-row sm:flex-wrap sm:items-end">
          <label className="block min-w-[140px] flex-1">
            <span
              className="text-[11px] font-semibold uppercase tracking-wide"
              style={{ color: DASHBOARD.textFaint }}
            >
              Code
            </span>
            <input
              value={code}
              onChange={(e) => setCode(e.target.value.toUpperCase().replace(/[^A-Z0-9]/g, ""))}
              placeholder={offerKind === "intro_week" ? "WEEK1" : "SUMMER20"}
              maxLength={24}
              className="mt-1 h-9 w-full rounded border px-3 text-[13px] outline-none"
              style={{
                borderColor: DASHBOARD.borderStrong,
                background: DASHBOARD.elevated,
                color: DASHBOARD.text,
              }}
            />
          </label>
          {offerKind === "percent" ? (
            <>
              <label className="block w-[88px]">
                <span
                  className="text-[11px] font-semibold uppercase tracking-wide"
                  style={{ color: DASHBOARD.textFaint }}
                >
                  % off
                </span>
                <input
                  type="number"
                  min={1}
                  max={90}
                  value={pct}
                  onChange={(e) => setPct(Number(e.target.value) || 1)}
                  className="mt-1 h-9 w-full rounded border px-3 text-[13px] outline-none"
                  style={{
                    borderColor: DASHBOARD.borderStrong,
                    background: DASHBOARD.elevated,
                    color: DASHBOARD.text,
                  }}
                />
              </label>
              <label className="block min-w-[140px]">
                <span
                  className="text-[11px] font-semibold uppercase tracking-wide"
                  style={{ color: DASHBOARD.textFaint }}
                >
                  Applies
                </span>
                <select
                  value={duration}
                  onChange={(e) => setDuration(e.target.value as "1" | "3" | "forever")}
                  className="mt-1 h-9 w-full rounded border px-3 text-[13px] outline-none"
                  style={{
                    borderColor: DASHBOARD.borderStrong,
                    background: DASHBOARD.elevated,
                    color: DASHBOARD.text,
                  }}
                >
                  <option value="1">First month</option>
                  <option value="3">First 3 months</option>
                  <option value="forever">Forever</option>
                </select>
              </label>
            </>
          ) : (
            <label className="block w-[100px]">
              <span
                className="text-[11px] font-semibold uppercase tracking-wide"
                style={{ color: DASHBOARD.textFaint }}
              >
                $ first week
              </span>
              <input
                type="number"
                min={0}
                max={500}
                step={1}
                value={introDollars}
                onChange={(e) => {
                  const n = Number(e.target.value);
                  setIntroDollars(Number.isFinite(n) ? Math.max(0, n) : 0);
                }}
                className="mt-1 h-9 w-full rounded border px-3 text-[13px] outline-none"
                style={{
                  borderColor: DASHBOARD.borderStrong,
                  background: DASHBOARD.elevated,
                  color: DASHBOARD.text,
                }}
              />
            </label>
          )}
          <label className="block w-[100px]">
            <span
              className="text-[11px] font-semibold uppercase tracking-wide"
              style={{ color: DASHBOARD.textFaint }}
            >
              Max uses
            </span>
            <input
              value={maxUses}
              onChange={(e) => setMaxUses(e.target.value.replace(/\D/g, ""))}
              placeholder="∞"
              className="mt-1 h-9 w-full rounded border px-3 text-[13px] outline-none"
              style={{
                borderColor: DASHBOARD.borderStrong,
                background: DASHBOARD.elevated,
                color: DASHBOARD.text,
              }}
            />
          </label>
          <button
            type="button"
            disabled={busy || code.trim().length < 3}
            onClick={() => void onCreate()}
            className="inline-flex h-9 items-center gap-1.5 rounded px-3.5 text-[13px] font-bold disabled:opacity-40"
            style={{ background: DASHBOARD.accent, color: "#000" }}
          >
            <Plus size={14} />
            Create link
          </button>
        </div>

        {error ? (
          <p className="text-[13px]" style={{ color: DASHBOARD.red }}>
            {error}
          </p>
        ) : null}

        {loading ? (
          <p className="text-[13px]" style={{ color: DASHBOARD.textMuted }}>
            Loading…
          </p>
        ) : items.length === 0 ? (
          <p className="text-[13px]" style={{ color: DASHBOARD.textMuted }}>
            No discount links yet. Create one to share with leads or on socials.
          </p>
        ) : (
          <ul className="divide-y" style={{ borderColor: DASHBOARD.borderSubtle }}>
            {items.map((link) => (
              <li
                key={link.id}
                className="flex flex-wrap items-center gap-3 py-3"
                style={{ borderColor: DASHBOARD.borderSubtle }}
              >
                <div className="min-w-0 flex-1">
                  <p className="text-[13px] font-semibold" style={{ color: DASHBOARD.text }}>
                    {link.code}{" "}
                    <span style={{ color: DASHBOARD.accentSoft }}>
                      · {offerLabel(link)}
                    </span>
                  </p>
                  <p className="mt-0.5 truncate text-[11.5px]" style={{ color: DASHBOARD.textFaint }}>
                    {durationLabel(link)}
                    {" · "}
                    {link.used_count}
                    {link.max_uses != null ? `/${link.max_uses}` : ""} used
                    {!link.active ? " · Off" : ""}
                  </p>
                  {link.url ? (
                    <p className="mt-0.5 truncate text-[11px]" style={{ color: DASHBOARD.textMuted }}>
                      {link.url.replace(/^https?:\/\//, "")}
                    </p>
                  ) : null}
                </div>
                <div className="flex shrink-0 items-center gap-2">
                  {link.url && link.active ? (
                    <a
                      href={`sms:&body=${encodeURIComponent(discountSmsBody(link))}`}
                      onClick={() => {
                        void navigator.clipboard
                          .writeText(discountSmsBody(link))
                          .catch(() => undefined);
                      }}
                      className="inline-flex h-8 items-center gap-1.5 rounded border px-2.5 text-[12px] font-bold no-underline"
                      style={{
                        borderColor: DASHBOARD.borderStrong,
                        background: DASHBOARD.accentMutedBg,
                        color: DASHBOARD.accentSoft,
                      }}
                    >
                      <MessageSquare size={12} />
                      Text
                    </a>
                  ) : null}
                  <button
                    type="button"
                    disabled={!link.url}
                    onClick={() => void copyUrl(link)}
                    className="inline-flex h-8 items-center gap-1.5 rounded border px-2.5 text-[12px] font-bold"
                    style={{
                      borderColor: DASHBOARD.borderStrong,
                      background: DASHBOARD.elevated,
                      color: DASHBOARD.text,
                    }}
                  >
                    {copiedId === link.id ? <Check size={12} /> : <Copy size={12} />}
                    {copiedId === link.id ? "Copied" : "Copy"}
                  </button>
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => void toggleActive(link)}
                    className="h-8 rounded border px-2.5 text-[12px] font-semibold"
                    style={{
                      borderColor: DASHBOARD.borderStrong,
                      color: link.active ? DASHBOARD.textMuted : DASHBOARD.green,
                    }}
                  >
                    {link.active ? "Turn off" : "Turn on"}
                  </button>
                  <button
                    type="button"
                    disabled={busy}
                    aria-label={`Delete ${link.code}`}
                    onClick={() => void onDelete(link)}
                    className="inline-flex h-8 w-8 items-center justify-center rounded border"
                    style={{
                      borderColor: "rgba(248,113,113,0.35)",
                      color: DASHBOARD.red,
                    }}
                  >
                    <Trash2 size={14} />
                  </button>
                </div>
              </li>
            ))}
          </ul>
        )}
      </div>
    </section>
  );
}
