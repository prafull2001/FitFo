"use client";

import { useCallback, useEffect, useState } from "react";

import { coachAdminApi } from "@/components/admin/coachAdminShared";

interface PayoutRequestRow {
  id: string;
  coach_id: string;
  amount_cents: number;
  note: string | null;
  status: string;
  created_at: string;
}

interface EscrowCoach {
  coach_id: string;
  name: string;
  handle: string | null;
  email: string | null;
  platform_fee_bps: number;
  stripe_account_id: string | null;
  stripe_account_status: string;
  stripe_payouts_enabled: boolean;
  payouts_frozen: boolean;
  bank_verification_status?: string;
  bank_verification_at?: string | null;
  held_cents: number;
  on_hold_cents: number;
  released_cents: number;
  failed_cents: number;
  legacy_unpaid_cents: number;
  pre_escrow_cents: number;
  payout_requests: PayoutRequestRow[];
}

interface EscrowOverview {
  coaches: EscrowCoach[];
  pending_requests: PayoutRequestRow[];
}

interface PartnershipRow {
  id: string;
  coach_a: string;
  coach_b: string;
  coach_a_share_bps: number;
  coach_b_share_bps: number;
  active: boolean;
  coach_a_info: { id: string; name: string; handle: string | null };
  coach_b_info: { id: string; name: string; handle: string | null };
}

function money(cents: number): string {
  return new Intl.NumberFormat("en-US", {
    style: "currency",
    currency: "USD",
  }).format((cents || 0) / 100);
}

function fmtDate(iso: string): string {
  const d = new Date(iso);
  return Number.isFinite(d.getTime())
    ? d.toLocaleString("en-US", { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" })
    : "—";
}

function splitLabel(platformFeeBps: number): string {
  const fitfoPct = platformFeeBps / 100;
  const coachPct = 100 - fitfoPct;
  return `Coach ${coachPct.toFixed(0)}% · FitFo ${fitfoPct.toFixed(0)}%`;
}

export function CoachingEscrowSection() {
  const [overview, setOverview] = useState<EscrowOverview | null>(null);
  const [partnerships, setPartnerships] = useState<PartnershipRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);

  const load = useCallback(async () => {
    setError(null);
    try {
      const [o, p] = await Promise.all([
        coachAdminApi<EscrowOverview>("/api/admin/coaching/escrow/overview"),
        coachAdminApi<{ partnerships: PartnershipRow[] }>(
          "/api/admin/coaching/partnerships",
        ),
      ]);
      setOverview(o);
      setPartnerships(p.partnerships ?? []);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to load escrow data");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const act = useCallback(
    async (key: string, path: string, successMsg: string, body?: unknown) => {
      setBusy(key);
      setError(null);
      setNotice(null);
      try {
        await coachAdminApi(path, {
          method: "POST",
          body: JSON.stringify(body ?? {}),
        });
        setNotice(successMsg);
        await load();
      } catch (err) {
        setError(err instanceof Error ? err.message : "Action failed");
      } finally {
        setBusy(null);
      }
    },
    [load],
  );

  const coachName = useCallback(
    (coachId: string): string => {
      const c = overview?.coaches.find((x) => x.coach_id === coachId);
      return c ? c.name : coachId.slice(0, 8);
    },
    [overview],
  );

  if (loading) {
    return <p className="text-sm text-text-muted">Loading escrow…</p>;
  }

  const requests = overview?.pending_requests ?? [];
  const coaches = overview?.coaches ?? [];

  return (
    <div className="space-y-6">
      {(error || notice) && (
        <div
          className={`rounded-lg border px-3 py-2 text-[13px] ${
            error
              ? "border-red-500/40 bg-red-500/10 text-red-400"
              : "border-primary/30 bg-primary/10 text-primary"
          }`}
        >
          {error ?? notice}
        </div>
      )}

      <div className="flex items-center justify-between">
        <div>
          <h2 className="text-sm font-semibold text-text-primary">
            Escrow &amp; Stripe Express payouts
          </h2>
          <p className="mt-0.5 text-[12px] text-text-muted">
            New payments hold the coach pool for 8 days, then auto-transfer.
            Pre-escrow = money FitFo holds until you approve it (legacy ledger +
            payments before the coach connected banking). Bank goes live →
            $0.05 test deposit is sent automatically. Default split is 70/30;
            per-coach overrides apply to future payments only.
          </p>
        </div>
        <button
          type="button"
          onClick={() =>
            void act("run", "/api/admin/coaching/escrow/run-release", "Transfer worker ran.")
          }
          disabled={busy === "run"}
          className="rounded-lg border border-border-soft px-3 py-1.5 text-[12px] font-semibold text-text-primary hover:bg-surface-muted disabled:opacity-50"
        >
          {busy === "run" ? "Running…" : "Run transfers now"}
        </button>
      </div>

      {/* Pending payout requests */}
      {requests.length > 0 && (
        <div className="rounded-xl border border-amber-500/40 bg-amber-500/5 p-4">
          <h3 className="text-[13px] font-semibold text-text-primary">
            Payout requests awaiting review
          </h3>
          <ul className="mt-2 space-y-2">
            {requests.map((r) => (
              <li
                key={r.id}
                className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-border-soft bg-surface p-3"
              >
                <div className="text-[13px] text-text-primary">
                  <strong>{coachName(r.coach_id)}</strong> requested{" "}
                  <strong>{money(r.amount_cents)}</strong>
                  <span className="ml-2 text-text-muted">{fmtDate(r.created_at)}</span>
                  {r.note ? (
                    <span className="ml-2 text-text-muted">“{r.note}”</span>
                  ) : null}
                </div>
                <div className="flex gap-2">
                  <button
                    type="button"
                    onClick={() =>
                      void act(
                        `approve-${r.id}`,
                        `/api/admin/coaching/escrow/requests/${r.id}/approve`,
                        "Request approved — transfers queued.",
                      )
                    }
                    disabled={busy === `approve-${r.id}`}
                    className="rounded-lg bg-primary px-3 py-1 text-[12px] font-semibold text-black disabled:opacity-50"
                  >
                    Approve &amp; release
                  </button>
                  <button
                    type="button"
                    onClick={() =>
                      void act(
                        `deny-${r.id}`,
                        `/api/admin/coaching/escrow/requests/${r.id}/deny`,
                        "Request denied.",
                      )
                    }
                    disabled={busy === `deny-${r.id}`}
                    className="rounded-lg border border-border-soft px-3 py-1 text-[12px] font-semibold text-text-primary disabled:opacity-50"
                  >
                    Deny
                  </button>
                </div>
              </li>
            ))}
          </ul>
        </div>
      )}

      {/* Per-coach control table */}
      <div className="overflow-x-auto rounded-xl border border-border-soft bg-surface">
        <table className="w-full min-w-[880px] text-left text-[13px]">
          <thead>
            <tr className="border-b border-border-soft text-[11px] uppercase tracking-wide text-text-muted">
              <th className="px-3 py-2">Coach</th>
              <th className="px-3 py-2">Platform split</th>
              <th className="px-3 py-2">Banking</th>
              <th className="px-3 py-2 text-right">In escrow</th>
              <th className="px-3 py-2 text-right">Pre-escrow (hold)</th>
              <th className="px-3 py-2 text-right">Paid out</th>
              <th className="px-3 py-2 text-right">Failed</th>
              <th className="px-3 py-2">Actions</th>
            </tr>
          </thead>
          <tbody>
            {coaches.map((c) => (
              <tr key={c.coach_id} className="border-b border-border-soft/60">
                <td className="px-3 py-2">
                  <p className="font-medium text-text-primary">{c.name}</p>
                  <p className="text-[11px] text-text-muted">@{c.handle ?? "—"}</p>
                </td>
                <td className="px-3 py-2">
                  <p className="text-text-primary">{splitLabel(c.platform_fee_bps)}</p>
                  <button
                    type="button"
                    onClick={() => {
                      const raw = window.prompt(
                        `FitFo platform fee for ${c.name} (% of gross). Coach keeps the rest.\n\nApplies to future payments only.`,
                        String(c.platform_fee_bps / 100),
                      );
                      if (raw === null) return;
                      const pct = Number(raw);
                      if (!Number.isFinite(pct) || pct < 0 || pct > 50) {
                        setError("Platform fee must be between 0% and 50%.");
                        return;
                      }
                      void act(
                        `fee-${c.coach_id}`,
                        `/api/admin/coaching/escrow/coaches/${c.coach_id}/platform-fee`,
                        `Platform split updated for ${c.name}.`,
                        { platform_fee_bps: Math.round(pct * 100) },
                      );
                    }}
                    disabled={busy === `fee-${c.coach_id}`}
                    className="mt-1 rounded-md border border-border-soft px-2 py-0.5 text-[11px] font-medium text-text-primary hover:bg-surface-muted disabled:opacity-50"
                  >
                    Edit split
                  </button>
                </td>
                <td className="px-3 py-2">
                  <span
                    className={`rounded-full px-2 py-0.5 text-[11px] font-semibold ${
                      c.payouts_frozen
                        ? "bg-red-500/10 text-red-400"
                        : c.stripe_payouts_enabled
                          ? "bg-emerald-500/10 text-emerald-500"
                          : c.stripe_account_id
                            ? "bg-amber-500/10 text-amber-500"
                            : "bg-surface-muted text-text-muted"
                    }`}
                  >
                    {c.payouts_frozen
                      ? "Frozen"
                      : c.stripe_payouts_enabled
                        ? "Connected"
                        : c.stripe_account_id
                          ? c.stripe_account_status
                          : "Not connected"}
                  </span>
                  {c.stripe_payouts_enabled ? (
                    <p
                      className={`mt-1 text-[11px] ${
                        c.bank_verification_status === "sent"
                          ? "text-emerald-500"
                          : c.bank_verification_status === "failed"
                            ? "text-red-400"
                            : "text-text-muted"
                      }`}
                    >
                      {c.bank_verification_status === "sent"
                        ? "$0.05 test sent"
                        : c.bank_verification_status === "failed"
                          ? "$0.05 test FAILED"
                          : "No test deposit yet"}
                    </p>
                  ) : null}
                </td>
                <td className="px-3 py-2 text-right text-text-primary">
                  {money(c.held_cents)}
                </td>
                <td className="px-3 py-2 text-right text-text-primary">
                  {money(c.pre_escrow_cents)}
                  {c.legacy_unpaid_cents > 0 ? (
                    <p className="text-[11px] text-text-muted">
                      {money(c.legacy_unpaid_cents)} legacy
                    </p>
                  ) : null}
                </td>
                <td className="px-3 py-2 text-right text-text-muted">
                  {money(c.released_cents)}
                </td>
                <td className="px-3 py-2 text-right">
                  {c.failed_cents > 0 ? (
                    <span className="text-red-400">{money(c.failed_cents)}</span>
                  ) : (
                    <span className="text-text-muted">—</span>
                  )}
                </td>
                <td className="px-3 py-2">
                  <div className="flex flex-wrap gap-1.5">
                    <button
                      type="button"
                      onClick={() =>
                        void act(
                          `freeze-${c.coach_id}`,
                          `/api/admin/coaching/escrow/coaches/${c.coach_id}/freeze`,
                          c.payouts_frozen ? "Payouts unfrozen." : "Payouts frozen.",
                          { frozen: !c.payouts_frozen },
                        )
                      }
                      disabled={busy === `freeze-${c.coach_id}`}
                      className="rounded-md border border-border-soft px-2 py-1 text-[11px] font-medium text-text-primary hover:bg-surface-muted disabled:opacity-50"
                    >
                      {c.payouts_frozen ? "Unfreeze" : "Freeze"}
                    </button>
                    {c.held_cents + c.pre_escrow_cents > 0 && (
                      <button
                        type="button"
                        onClick={() => {
                          if (
                            !window.confirm(
                              `Release everything FitFo holds for ${c.name} (${money(
                                c.held_cents + c.pre_escrow_cents,
                              )}) right now?`,
                            )
                          )
                            return;
                          void act(
                            `release-${c.coach_id}`,
                            `/api/admin/coaching/escrow/coaches/${c.coach_id}/release-now`,
                            `Release queued for ${c.name}.`,
                          );
                        }}
                        disabled={busy === `release-${c.coach_id}`}
                        className="rounded-md bg-primary px-2 py-1 text-[11px] font-semibold text-black disabled:opacity-50"
                      >
                        Release all now
                      </button>
                    )}
                    {c.legacy_unpaid_cents > 0 && (
                      <button
                        type="button"
                        onClick={() =>
                          void act(
                            `legacy-${c.coach_id}`,
                            `/api/admin/coaching/escrow/coaches/${c.coach_id}/convert-legacy`,
                            `Legacy ledger moved into escrow for ${c.name}.`,
                          )
                        }
                        disabled={busy === `legacy-${c.coach_id}`}
                        className="rounded-md border border-border-soft px-2 py-1 text-[11px] font-medium text-text-primary hover:bg-surface-muted disabled:opacity-50"
                      >
                        Convert legacy
                      </button>
                    )}
                    {c.stripe_payouts_enabled && (
                      <button
                        type="button"
                        onClick={() =>
                          void act(
                            `verify-${c.coach_id}`,
                            `/api/admin/coaching/escrow/coaches/${c.coach_id}/verify-bank`,
                            `$0.05 test deposit sent to ${c.name}.`,
                          )
                        }
                        disabled={busy === `verify-${c.coach_id}`}
                        className="rounded-md border border-border-soft px-2 py-1 text-[11px] font-medium text-text-primary hover:bg-surface-muted disabled:opacity-50"
                      >
                        {c.bank_verification_status === "sent"
                          ? "Resend $0.05 test"
                          : "Send $0.05 test"}
                      </button>
                    )}
                  </div>
                </td>
              </tr>
            ))}
            {coaches.length === 0 && (
              <tr>
                <td colSpan={8} className="px-3 py-6 text-center text-text-muted">
                  No active coaches.
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>

      {/* Partnerships */}
      <div className="rounded-xl border border-border-soft bg-surface p-4">
        <h3 className="text-[13px] font-semibold text-text-primary">
          Payout partnerships (shared pools)
        </h3>
        <p className="mt-0.5 text-[12px] text-text-muted">
          Sales under either partner split the coach pool by these shares.
          Coaches can renegotiate from their dashboard (mutual approval); edits
          here apply immediately.
        </p>
        <ul className="mt-2 space-y-2">
          {partnerships.map((p) => (
            <li
              key={p.id}
              className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-border-soft bg-surface-muted p-3 text-[13px]"
            >
              <span className="text-text-primary">
                <strong>{p.coach_a_info.name}</strong>{" "}
                {(p.coach_a_share_bps / 100).toFixed(0)}% ·{" "}
                <strong>{p.coach_b_info.name}</strong>{" "}
                {(p.coach_b_share_bps / 100).toFixed(0)}%
                {!p.active && (
                  <span className="ml-2 rounded-full bg-surface px-2 py-0.5 text-[11px] text-text-muted">
                    inactive
                  </span>
                )}
              </span>
              <div className="flex gap-1.5">
                <button
                  type="button"
                  onClick={() => {
                    const raw = window.prompt(
                      `${p.coach_a_info.name}'s share of the pool (%)`,
                      String(p.coach_a_share_bps / 100),
                    );
                    if (!raw) return;
                    const pct = Number(raw);
                    if (!Number.isFinite(pct) || pct <= 0 || pct >= 100) return;
                    void act(
                      `split-${p.id}`,
                      "/api/admin/coaching/partnerships",
                      "Split updated.",
                      {
                        coach_a: p.coach_a,
                        coach_b: p.coach_b,
                        coach_a_share_bps: Math.round(pct * 100),
                        active: p.active,
                      },
                    );
                  }}
                  disabled={busy === `split-${p.id}`}
                  className="rounded-md border border-border-soft px-2 py-1 text-[11px] font-medium text-text-primary hover:bg-surface disabled:opacity-50"
                >
                  Edit split
                </button>
                <button
                  type="button"
                  onClick={() =>
                    void act(
                      `toggle-${p.id}`,
                      "/api/admin/coaching/partnerships",
                      p.active ? "Partnership deactivated." : "Partnership activated.",
                      {
                        coach_a: p.coach_a,
                        coach_b: p.coach_b,
                        coach_a_share_bps: p.coach_a_share_bps,
                        active: !p.active,
                      },
                    )
                  }
                  disabled={busy === `toggle-${p.id}`}
                  className="rounded-md border border-border-soft px-2 py-1 text-[11px] font-medium text-text-primary hover:bg-surface disabled:opacity-50"
                >
                  {p.active ? "Deactivate" : "Activate"}
                </button>
              </div>
            </li>
          ))}
          {partnerships.length === 0 && (
            <li className="text-[12px] text-text-muted">No partnerships yet.</li>
          )}
        </ul>
      </div>
    </div>
  );
}
