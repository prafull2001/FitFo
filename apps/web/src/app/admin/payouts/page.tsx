"use client";

import { useCallback, useEffect, useMemo, useState } from "react";

import {
  AdminPageHeader,
  ADMIN_PAGE_MAIN_CLASS,
} from "@/components/admin/AdminPageHeader";

const API = "/api/admin/payouts";

interface Recipient {
  coach_id: string;
  name: string;
  handle: string | null;
  email: string | null;
  stripe_account_id: string | null;
  connected: boolean;
  payouts_enabled: boolean;
  payouts_frozen: boolean;
  payable: boolean;
  status: string;
}

interface PayoutConfig {
  stripe_configured: boolean;
  tables_ready: boolean;
  available_balance_cents: number | null;
  large_payout_cents: number;
  max_payout_cents: number;
  verify_ttl_minutes: number;
}

interface Preflight {
  ok: boolean;
  errors: string[];
  warnings: string[];
  available_balance_cents: number | null;
}

interface Payout {
  id: string;
  recipient_name: string;
  recipient_account_id: string | null;
  amount_cents: number;
  currency: string;
  memo: string;
  status: string;
  stripe_transfer_id: string | null;
  failure_reason: string | null;
  created_at: string;
  verified_at: string | null;
  authorized_at: string | null;
}

function fmtUsd(cents: number | null | undefined): string {
  if (cents === null || cents === undefined) return "—";
  return (cents / 100).toLocaleString(undefined, {
    style: "currency",
    currency: "USD",
  });
}

function fmtWhen(iso: string | null | undefined): string {
  if (!iso) return "—";
  const d = new Date(iso);
  return Number.isNaN(d.getTime())
    ? "—"
    : d.toLocaleString(undefined, {
        month: "short",
        day: "numeric",
        hour: "numeric",
        minute: "2-digit",
      });
}

/** "3500", "3,500", "$3500.00" -> 350000 cents. NaN when unparseable. */
function parseDollarsToCents(raw: string): number {
  const cleaned = raw.replace(/[$,\s]/g, "");
  if (!cleaned || !/^\d*\.?\d{0,2}$/.test(cleaned)) return Number.NaN;
  const value = Number.parseFloat(cleaned);
  return Number.isFinite(value) ? Math.round(value * 100) : Number.NaN;
}

async function api<T>(path: string, init?: RequestInit): Promise<T> {
  const res = await fetch(`${API}${path}`, { cache: "no-store", ...init });
  const text = await res.text();
  let json: unknown = null;
  try {
    json = text ? JSON.parse(text) : null;
  } catch {
    // fall through to status-based message
  }
  if (!res.ok) {
    const detail =
      json && typeof json === "object" && "detail" in json
        ? String((json as { detail: unknown }).detail)
        : null;
    throw new Error(
      detail ||
        (res.status === 401
          ? "Admin login required."
          : `Request failed (${res.status}).`),
    );
  }
  return json as T;
}

const STATUS_CHIP: Record<string, string> = {
  draft: "bg-surface text-text-muted border border-border-soft",
  verified: "bg-amber-500/15 text-amber-300",
  paid: "bg-emerald-500/15 text-emerald-300",
  failed: "bg-red-500/15 text-red-300",
  cancelled: "bg-surface text-text-muted border border-border-soft",
};

const inputClass =
  "w-full rounded-xl border border-border bg-surface px-3 py-2.5 text-sm text-text-primary outline-none focus:border-primary/50 disabled:opacity-60";
const cardClass = "rounded-2xl border border-border bg-surface p-4 sm:p-5";
const cardTitleClass = "font-display text-lg font-bold text-text-primary";
const ghostButtonClass =
  "rounded-lg border border-border-soft px-3 py-1.5 text-xs font-medium text-text-secondary hover:text-text-primary disabled:opacity-40";

function StageBadge({ n, label, done, active }: { n: number; label: string; done: boolean; active: boolean }) {
  return (
    <span className="flex items-center gap-2">
      <span
        className={`flex h-6 w-6 items-center justify-center rounded-full text-[11px] font-bold ${
          done
            ? "bg-emerald-500 text-black"
            : active
              ? "bg-primary text-black"
              : "border border-border-soft text-text-muted"
        }`}
      >
        {done ? "✓" : n}
      </span>
      <span className={`text-xs ${active || done ? "text-text-primary" : "text-text-muted"}`}>
        {label}
      </span>
    </span>
  );
}

export default function AdminPayoutsPage() {
  const [config, setConfig] = useState<PayoutConfig | null>(null);
  const [recipients, setRecipients] = useState<Recipient[]>([]);
  const [history, setHistory] = useState<Payout[]>([]);
  const [loadError, setLoadError] = useState<string | null>(null);

  // Stage 1 — draft
  const [coachId, setCoachId] = useState("");
  const [amountInput, setAmountInput] = useState("");
  const [memo, setMemo] = useState("");
  const [preflight, setPreflight] = useState<Preflight | null>(null);
  const [draft, setDraft] = useState<Payout | null>(null);

  // Stage 2 — verify
  const [confirmAmount, setConfirmAmount] = useState("");
  const [confirmName, setConfirmName] = useState("");
  const [confirmToken, setConfirmToken] = useState<string | null>(null);

  // Stage 3 — authorize
  const [tokenInput, setTokenInput] = useState("");
  const [sent, setSent] = useState<Payout | null>(null);

  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const amountCents = useMemo(() => parseDollarsToCents(amountInput), [amountInput]);
  const selected = recipients.find((r) => r.coach_id === coachId) ?? null;

  const stage: 1 | 2 | 3 | 4 = sent ? 4 : confirmToken ? 3 : draft ? 2 : 1;

  const load = useCallback(async () => {
    try {
      const [cfg, recips, hist] = await Promise.all([
        api<PayoutConfig>("/config"),
        api<{ recipients: Recipient[] }>("/recipients"),
        api<{ payouts: Payout[] }>("?limit=25"),
      ]);
      setConfig(cfg);
      setRecipients(recips.recipients);
      setHistory(hist.payouts);
      setLoadError(null);
    } catch (err) {
      setLoadError(err instanceof Error ? err.message : "Failed to load.");
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const runPreflight = useCallback(async () => {
    if (!coachId || !Number.isFinite(amountCents)) return;
    setBusy(true);
    setError(null);
    try {
      setPreflight(
        await api<Preflight>("/preflight", {
          method: "POST",
          body: JSON.stringify({ coach_id: coachId, amount_cents: amountCents }),
        }),
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : "Preflight failed.");
    } finally {
      setBusy(false);
    }
  }, [coachId, amountCents]);

  const createDraft = useCallback(async () => {
    setBusy(true);
    setError(null);
    try {
      const json = await api<{ payout: Payout; preflight: Preflight }>("", {
        method: "POST",
        body: JSON.stringify({
          coach_id: coachId,
          amount_cents: amountCents,
          memo: memo.trim(),
        }),
      });
      setDraft(json.payout);
      setPreflight(json.preflight);
      void load();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not create draft.");
    } finally {
      setBusy(false);
    }
  }, [coachId, amountCents, memo, load]);

  const submitVerify = useCallback(async () => {
    if (!draft) return;
    setBusy(true);
    setError(null);
    try {
      const json = await api<{ confirm_token: string; payout: Payout }>(
        `/${draft.id}/verify`,
        {
          method: "POST",
          body: JSON.stringify({
            confirm_amount_cents: parseDollarsToCents(confirmAmount),
            confirm_name: confirmName.trim(),
          }),
        },
      );
      setConfirmToken(json.confirm_token);
      void load();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Verification failed.");
    } finally {
      setBusy(false);
    }
  }, [draft, confirmAmount, confirmName, load]);

  const submitAuthorize = useCallback(async () => {
    if (!draft) return;
    setBusy(true);
    setError(null);
    try {
      const json = await api<{ payout: Payout }>(`/${draft.id}/authorize`, {
        method: "POST",
        body: JSON.stringify({ confirm_token: tokenInput.trim() }),
      });
      setSent(json.payout);
      void load();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Authorization failed.");
    } finally {
      setBusy(false);
    }
  }, [draft, tokenInput, load]);

  const cancelDraft = useCallback(async () => {
    if (!draft) return;
    setBusy(true);
    try {
      await api(`/${draft.id}/cancel`, { method: "POST" });
      void load();
    } catch {
      // fall through to reset regardless
    } finally {
      resetAll();
      setBusy(false);
    }
  }, [draft, load]);

  function resetAll() {
    setDraft(null);
    setConfirmToken(null);
    setConfirmAmount("");
    setConfirmName("");
    setTokenInput("");
    setSent(null);
    setPreflight(null);
    setError(null);
    setAmountInput("");
    setMemo("");
  }

  const payableCount = recipients.filter((r) => r.payable).length;

  return (
    <main className={`${ADMIN_PAGE_MAIN_CLASS} flex min-h-dvh flex-col`}>
      <AdminPageHeader
        title="Payouts"
        description="Send a one-off payment to a creator over Stripe Connect. Three stages, and money only moves at the last one."
        actions={
          config ? (
            <span className="rounded-full bg-surface px-3 py-1 text-xs font-medium text-text-secondary">
              Stripe balance: {fmtUsd(config.available_balance_cents)}
            </span>
          ) : null
        }
      />

      {loadError ? (
        <p className="mt-6 rounded-xl bg-red-500/10 px-4 py-3 text-sm text-red-300">
          {loadError}
        </p>
      ) : null}

      {config && !config.tables_ready ? (
        <p className="mt-6 rounded-xl bg-amber-500/10 px-4 py-3 text-sm text-amber-300">
          Payout tables are missing — run apps/api/sql/233_creator_payouts.sql in
          the Supabase SQL editor.
        </p>
      ) : null}

      {config && !config.stripe_configured ? (
        <p className="mt-4 rounded-xl bg-amber-500/10 px-4 py-3 text-sm text-amber-300">
          Stripe is not configured on the API server — payouts cannot be sent.
        </p>
      ) : null}

      {payableCount === 0 && recipients.length > 0 ? (
        <p className="mt-4 rounded-xl bg-amber-500/10 px-4 py-3 text-sm text-amber-300">
          No creator has connected a Stripe account yet, so nobody can be paid.
          Each creator must finish Stripe Express onboarding from their own coach
          dashboard — Stripe requires them to enter their own identity and bank
          details, so this cannot be done for them.
        </p>
      ) : null}

      <div className="mt-6 grid gap-6 xl:grid-cols-5">
        <div className="flex min-w-0 flex-col gap-6 xl:col-span-3">
          <section className={cardClass}>
            <div className="flex flex-wrap items-center justify-between gap-3">
              <h2 className={cardTitleClass}>New payout</h2>
              {draft ? (
                <button type="button" onClick={resetAll} className={ghostButtonClass}>
                  Start over
                </button>
              ) : null}
            </div>

            <div className="mt-4 flex flex-wrap items-center gap-4 border-b border-border-soft pb-4">
              <StageBadge n={1} label="Details" done={stage > 1} active={stage === 1} />
              <span className="text-text-muted">→</span>
              <StageBadge n={2} label="Verify" done={stage > 2} active={stage === 2} />
              <span className="text-text-muted">→</span>
              <StageBadge n={3} label="Authorize" done={stage > 3} active={stage === 3} />
            </div>

            {/* ---------- Stage 1 ---------- */}
            {stage === 1 ? (
              <div className="mt-4 flex flex-col gap-3">
                <label className="flex flex-col gap-1">
                  <span className="text-xs font-medium text-text-secondary">Recipient</span>
                  <select
                    value={coachId}
                    onChange={(e) => {
                      setCoachId(e.target.value);
                      setPreflight(null);
                    }}
                    className={inputClass}
                  >
                    <option value="">Pick a creator…</option>
                    {recipients.map((r) => (
                      <option key={r.coach_id} value={r.coach_id}>
                        {r.name}
                        {r.payable ? "" : " — not connected"}
                      </option>
                    ))}
                  </select>
                  {selected && !selected.payable ? (
                    <span className="text-[11px] text-amber-300">
                      {selected.connected
                        ? "Stripe account exists but payouts aren't enabled yet."
                        : "Hasn't connected Stripe — they must complete Express onboarding first."}
                    </span>
                  ) : null}
                </label>

                <label className="flex flex-col gap-1">
                  <span className="text-xs font-medium text-text-secondary">
                    Amount (USD)
                  </span>
                  <input
                    type="text"
                    inputMode="decimal"
                    value={amountInput}
                    onChange={(e) => {
                      setAmountInput(e.target.value);
                      setPreflight(null);
                    }}
                    placeholder="3500.00"
                    className={inputClass}
                  />
                  {amountInput && !Number.isFinite(amountCents) ? (
                    <span className="text-[11px] text-red-400">
                      Enter a plain dollar amount, e.g. 3500 or 3500.00
                    </span>
                  ) : Number.isFinite(amountCents) && amountCents > 0 ? (
                    <span className="text-[11px] text-text-muted">
                      Sending {fmtUsd(amountCents)}
                      {config && amountCents >= config.large_payout_cents
                        ? " — large payment"
                        : ""}
                    </span>
                  ) : null}
                </label>

                <label className="flex flex-col gap-1">
                  <span className="text-xs font-medium text-text-secondary">
                    Reason / memo
                  </span>
                  <input
                    type="text"
                    value={memo}
                    onChange={(e) => setMemo(e.target.value)}
                    placeholder="Q3 creator bonus"
                    className={inputClass}
                  />
                  <span className="text-[11px] text-text-muted">
                    Required — recorded on the payout and sent to Stripe.
                  </span>
                </label>

                <div className="flex flex-wrap items-center gap-3 pt-1">
                  <button
                    type="button"
                    disabled={busy || !coachId || !Number.isFinite(amountCents)}
                    onClick={() => void runPreflight()}
                    className={ghostButtonClass}
                  >
                    {busy ? "…" : "Run checks"}
                  </button>
                  <button
                    type="button"
                    disabled={
                      busy ||
                      !coachId ||
                      !Number.isFinite(amountCents) ||
                      amountCents <= 0 ||
                      !memo.trim() ||
                      !preflight?.ok
                    }
                    onClick={() => void createDraft()}
                    title={preflight?.ok ? undefined : "Run checks first"}
                    className="rounded-lg bg-primary px-4 py-2 text-xs font-semibold text-black disabled:opacity-40"
                  >
                    Continue to verify
                  </button>
                </div>

                {preflight ? (
                  <div
                    className={`rounded-xl border px-4 py-3 text-sm ${
                      preflight.ok
                        ? "border-emerald-500/30 bg-emerald-500/10 text-emerald-200"
                        : "border-red-500/30 bg-red-500/10 text-red-200"
                    }`}
                  >
                    <p className="font-semibold">
                      {preflight.ok ? "Checks passed — nothing sent yet." : "Cannot send"}
                    </p>
                    <ul className="mt-1 list-disc space-y-0.5 pl-4 text-xs">
                      {preflight.errors.map((e) => (
                        <li key={e}>{e}</li>
                      ))}
                      {preflight.warnings.map((w) => (
                        <li key={w} className="text-amber-300">
                          {w}
                        </li>
                      ))}
                    </ul>
                  </div>
                ) : null}
              </div>
            ) : null}

            {/* ---------- Stage 2 ---------- */}
            {stage === 2 && draft ? (
              <div className="mt-4 flex flex-col gap-3">
                <div className="rounded-xl border border-border-soft px-4 py-3 text-sm">
                  <p className="text-text-primary">
                    Paying{" "}
                    <span className="font-semibold">{draft.recipient_name}</span>{" "}
                    <span className="font-semibold">{fmtUsd(draft.amount_cents)}</span>
                  </p>
                  <p className="mt-0.5 text-xs text-text-muted">{draft.memo}</p>
                </div>
                <p className="text-xs text-text-secondary">
                  Re-type both fields from scratch. They must match the draft
                  exactly — this is the check that catches a wrong amount or the
                  wrong person.
                </p>
                <label className="flex flex-col gap-1">
                  <span className="text-xs font-medium text-text-secondary">
                    Re-type the amount (USD)
                  </span>
                  <input
                    type="text"
                    inputMode="decimal"
                    value={confirmAmount}
                    onChange={(e) => setConfirmAmount(e.target.value)}
                    placeholder="0.00"
                    className={inputClass}
                  />
                </label>
                <label className="flex flex-col gap-1">
                  <span className="text-xs font-medium text-text-secondary">
                    Re-type the recipient&apos;s name
                  </span>
                  <input
                    type="text"
                    value={confirmName}
                    onChange={(e) => setConfirmName(e.target.value)}
                    className={inputClass}
                  />
                </label>
                <div className="flex flex-wrap items-center gap-3">
                  <button
                    type="button"
                    disabled={busy || !confirmAmount.trim() || !confirmName.trim()}
                    onClick={() => void submitVerify()}
                    className="rounded-lg bg-primary px-4 py-2 text-xs font-semibold text-black disabled:opacity-40"
                  >
                    {busy ? "…" : "Verify"}
                  </button>
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => void cancelDraft()}
                    className={ghostButtonClass}
                  >
                    Cancel payout
                  </button>
                </div>
              </div>
            ) : null}

            {/* ---------- Stage 3 ---------- */}
            {stage === 3 && draft && confirmToken ? (
              <div className="mt-4 flex flex-col gap-3">
                <div className="rounded-xl border border-red-500/30 bg-red-500/10 px-4 py-3">
                  <p className="text-sm font-semibold text-red-200">
                    Final step — this sends {fmtUsd(draft.amount_cents)} to{" "}
                    {draft.recipient_name}. It cannot be undone.
                  </p>
                  <p className="mt-2 text-xs text-red-200/90">
                    Your one-time confirmation code is{" "}
                    <span className="font-mono text-base font-bold tracking-widest text-white">
                      {confirmToken}
                    </span>
                    . Type it below to authorize. Expires in{" "}
                    {config?.verify_ttl_minutes ?? 30} minutes.
                  </p>
                </div>
                <input
                  type="text"
                  inputMode="numeric"
                  value={tokenInput}
                  onChange={(e) => setTokenInput(e.target.value)}
                  placeholder="6-digit code"
                  className={`${inputClass} font-mono tracking-widest`}
                />
                <div className="flex flex-wrap items-center gap-3">
                  <button
                    type="button"
                    disabled={busy || tokenInput.trim().length < 4}
                    onClick={() => void submitAuthorize()}
                    className="rounded-lg bg-red-600 px-4 py-2 text-xs font-semibold text-white disabled:opacity-40"
                  >
                    {busy ? "Sending…" : `Send ${fmtUsd(draft.amount_cents)}`}
                  </button>
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => void cancelDraft()}
                    className={ghostButtonClass}
                  >
                    Cancel payout
                  </button>
                </div>
              </div>
            ) : null}

            {/* ---------- Done ---------- */}
            {stage === 4 && sent ? (
              <div className="mt-4 rounded-xl border border-emerald-500/30 bg-emerald-500/10 px-4 py-3">
                <p className="text-sm font-semibold text-emerald-200">
                  Sent {fmtUsd(sent.amount_cents)} to {sent.recipient_name}.
                </p>
                <p className="mt-1 break-words text-xs text-emerald-200/90">
                  Stripe transfer{" "}
                  <span className="font-mono">{sent.stripe_transfer_id}</span>. It
                  lands in their Stripe balance now and pays out to their bank on
                  their normal schedule.
                </p>
                <button type="button" onClick={resetAll} className={`${ghostButtonClass} mt-3`}>
                  New payout
                </button>
              </div>
            ) : null}

            {error ? <p className="mt-3 text-sm text-red-400">{error}</p> : null}
          </section>

          {/* History */}
          <section className={cardClass}>
            <div className="flex flex-wrap items-center justify-between gap-3">
              <h2 className={cardTitleClass}>Payout history</h2>
              <button type="button" onClick={() => void load()} className={ghostButtonClass}>
                Refresh
              </button>
            </div>
            {history.length === 0 ? (
              <p className="mt-3 text-sm text-text-muted">
                No payouts yet. Every one shows here with its amount, reason, and
                Stripe transfer id.
              </p>
            ) : (
              <div className="mt-3 overflow-x-auto">
                <table className="w-full min-w-[620px] text-left text-xs">
                  <thead>
                    <tr className="text-text-muted">
                      <th className="pb-2 pr-3 font-medium">Recipient</th>
                      <th className="pb-2 pr-3 font-medium">Amount</th>
                      <th className="pb-2 pr-3 font-medium">Reason</th>
                      <th className="pb-2 pr-3 font-medium">When</th>
                      <th className="pb-2 font-medium">Status</th>
                    </tr>
                  </thead>
                  <tbody>
                    {history.map((p) => (
                      <tr key={p.id} className="border-t border-border-soft">
                        <td className="py-2 pr-3 text-text-primary">
                          {p.recipient_name}
                        </td>
                        <td className="py-2 pr-3 font-medium text-text-primary">
                          {fmtUsd(p.amount_cents)}
                        </td>
                        <td className="max-w-[180px] truncate py-2 pr-3 text-text-muted">
                          {p.memo}
                        </td>
                        <td className="whitespace-nowrap py-2 pr-3 text-text-muted">
                          {fmtWhen(p.created_at)}
                        </td>
                        <td className="py-2">
                          <span
                            className={`rounded-full px-2 py-0.5 text-[11px] font-medium ${STATUS_CHIP[p.status] ?? STATUS_CHIP.draft}`}
                          >
                            {p.status}
                          </span>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </section>
        </div>

        {/* Recipients panel */}
        <div className="flex min-w-0 flex-col gap-6 xl:col-span-2">
          <section className={cardClass}>
            <h2 className={cardTitleClass}>Creator payout status</h2>
            <p className="mt-1 text-xs text-text-muted">
              Only creators with a connected, payouts-enabled Stripe account can
              receive money.
            </p>
            <ul className="mt-3 flex flex-col divide-y divide-border-soft">
              {recipients.map((r) => (
                <li key={r.coach_id} className="flex items-center justify-between gap-3 py-2">
                  <div className="min-w-0">
                    <p className="truncate text-xs text-text-primary">{r.name}</p>
                    <p className="truncate text-[11px] text-text-muted">
                      {r.stripe_account_id ?? "no Stripe account"}
                    </p>
                  </div>
                  <span
                    className={`shrink-0 rounded-full px-2 py-0.5 text-[11px] font-medium ${
                      r.payable
                        ? "bg-emerald-500/15 text-emerald-300"
                        : "bg-red-500/15 text-red-300"
                    }`}
                  >
                    {r.payable ? "payable" : r.connected ? "pending" : "not connected"}
                  </span>
                </li>
              ))}
            </ul>
          </section>
        </div>
      </div>
    </main>
  );
}
