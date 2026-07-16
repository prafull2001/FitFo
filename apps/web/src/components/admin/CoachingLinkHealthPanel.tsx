"use client";

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { AlertTriangle, RefreshCw, Wrench } from "lucide-react";

import { AdminDetailModal } from "@/components/admin/AdminDetailModal";
import {
  UserCoachingPanel,
  type CoachingStatus,
} from "@/components/admin/UserCoachingPanel";

interface StuckMember {
  profile_id: string;
  profile: {
    id: string;
    full_name: string | null;
    username: string | null;
    email: string | null;
    phone: string | null;
  };
  coach_id: string;
  coach_name: string | null;
  community_name: string | null;
  issue: string;
  member_since: string | null;
}

function displayName(row: StuckMember): string {
  const p = row.profile;
  return (
    p.full_name ||
    (p.username ? `@${p.username}` : null) ||
    p.email ||
    p.phone ||
    row.profile_id.slice(0, 8)
  );
}

export function CoachingLinkHealthPanel() {
  const [items, setItems] = useState<StuckMember[]>([]);
  const [total, setTotal] = useState(0);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [coachFilter, setCoachFilter] = useState("");
  const [busyProfile, setBusyProfile] = useState<string | null>(null);
  const [batchBusy, setBatchBusy] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);

  const [modalUserId, setModalUserId] = useState<string | null>(null);
  const [modalCoaching, setModalCoaching] = useState<CoachingStatus | null>(null);
  const [modalLoading, setModalLoading] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const params = new URLSearchParams({ limit: "100", offset: "0" });
      if (coachFilter.trim()) params.set("coach_id", coachFilter.trim());
      const res = await fetch(`/api/admin/coaching/link-health?${params}`, {
        cache: "no-store",
      });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const data = (await res.json()) as {
        items: StuckMember[];
        total: number;
      };
      setItems(data.items ?? []);
      setTotal(data.total ?? 0);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
      setItems([]);
      setTotal(0);
    } finally {
      setLoading(false);
    }
  }, [coachFilter]);

  useEffect(() => {
    void load();
  }, [load]);

  const openUser = useCallback(async (profileId: string) => {
    setModalUserId(profileId);
    setModalCoaching(null);
    setModalLoading(true);
    try {
      const res = await fetch(
        `/api/admin/coaching/link-health/profile/${encodeURIComponent(profileId)}`,
        { cache: "no-store" },
      );
      if (res.ok) {
        setModalCoaching((await res.json()) as CoachingStatus);
      }
    } finally {
      setModalLoading(false);
    }
  }, []);

  const repairOne = useCallback(
    async (profileId: string) => {
      setBusyProfile(profileId);
      setNotice(null);
      try {
        const res = await fetch("/api/admin/coaching/link-health/repair", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ profile_id: profileId }),
        });
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        const data = (await res.json()) as {
          repaired_count?: number;
          status?: CoachingStatus;
        };
        setNotice(
          `Repaired ${data.repaired_count ?? 0} link(s) for ${profileId.slice(0, 8)}…`,
        );
        await load();
        if (modalUserId === profileId && data.status) {
          setModalCoaching(data.status);
        }
      } catch (err) {
        setNotice(err instanceof Error ? err.message : String(err));
      } finally {
        setBusyProfile(null);
      }
    },
    [load, modalUserId],
  );

  const repairBatch = useCallback(async () => {
    setBatchBusy(true);
    setNotice(null);
    try {
      const res = await fetch("/api/admin/coaching/link-health/repair-batch", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ limit: 100 }),
      });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const data = (await res.json()) as {
        profiles_repaired?: number;
        remaining_total?: number;
      };
      setNotice(
        `Batch done — ${data.profiles_repaired ?? 0} profile(s) repaired. ` +
          `${data.remaining_total ?? 0} still stuck.`,
      );
      await load();
    } catch (err) {
      setNotice(err instanceof Error ? err.message : String(err));
    } finally {
      setBatchBusy(false);
    }
  }, [load]);

  const modalMember = items.find((i) => i.profile_id === modalUserId);

  return (
    <div className="space-y-6">
      <div className="rounded-2xl border border-amber-500/25 bg-amber-500/5 p-4">
        <div className="flex items-start gap-3">
          <AlertTriangle className="mt-0.5 shrink-0 text-amber-400" size={20} />
          <div>
            <p className="text-sm font-semibold text-text-primary">
              Chat link health
            </p>
            <p className="mt-1 text-sm text-text-secondary">
              Members in Jacob &amp; Nuno (or other) communities who are missing a{" "}
              <code className="text-xs">coaching_clients</code> roster row see
              &ldquo;Couldn&apos;t load chat&rdquo; in the app. Repair adopts ghost
              rows or creates missing links.
            </p>
          </div>
        </div>
      </div>

      <div className="flex flex-wrap items-end gap-3">
        <label className="block min-w-[200px] flex-1">
          <span className="mb-1 block text-xs font-medium text-text-muted">
            Filter by coach ID
          </span>
          <input
            type="text"
            value={coachFilter}
            onChange={(e) => setCoachFilter(e.target.value)}
            placeholder="Optional coach UUID"
            className="h-10 w-full rounded-lg border border-border bg-surface-muted px-3 text-sm text-text-primary outline-none focus:border-primary-bright"
          />
        </label>
        <button
          type="button"
          onClick={() => void load()}
          disabled={loading}
          className="inline-flex h-10 items-center gap-2 rounded-lg border border-border px-4 text-sm font-medium text-text-secondary hover:text-text-primary disabled:opacity-50"
        >
          <RefreshCw size={16} className={loading ? "animate-spin" : ""} />
          Refresh
        </button>
        <button
          type="button"
          onClick={() => void repairBatch()}
          disabled={batchBusy || total === 0}
          className="inline-flex h-10 items-center gap-2 rounded-lg bg-primary px-4 text-sm font-bold text-black disabled:opacity-50"
        >
          <Wrench size={16} />
          {batchBusy ? "Repairing…" : `Repair all (${total})`}
        </button>
      </div>

      {notice ? (
        <p className="rounded-lg border border-border-soft bg-surface-muted/50 px-4 py-2 text-sm text-text-secondary">
          {notice}
        </p>
      ) : null}

      {error ? (
        <p className="rounded-lg border border-red-700/50 bg-red-950/30 px-4 py-3 text-sm text-red-300">
          {error}
        </p>
      ) : null}

      <div className="overflow-hidden rounded-xl border border-border bg-surface">
        <div className="border-b border-border-soft bg-surface-muted/40 px-4 py-3">
          <p className="text-sm text-text-secondary">
            {loading
              ? "Scanning…"
              : `${total} stuck member${total === 1 ? "" : "s"}`}
          </p>
        </div>
        <table className="w-full text-left text-sm">
          <thead>
            <tr className="border-b border-border-soft text-[10px] uppercase tracking-wide text-text-muted">
              <th className="px-4 py-2 font-semibold">Member</th>
              <th className="px-4 py-2 font-semibold">Community</th>
              <th className="hidden px-4 py-2 font-semibold sm:table-cell">
                Since
              </th>
              <th className="px-4 py-2 text-right font-semibold">Actions</th>
            </tr>
          </thead>
          <tbody>
            {loading ? (
              <tr>
                <td colSpan={4} className="px-4 py-10 text-center text-text-muted">
                  Loading…
                </td>
              </tr>
            ) : null}
            {!loading && items.length === 0 ? (
              <tr>
                <td colSpan={4} className="px-4 py-10 text-center text-text-muted">
                  No stuck members found.
                </td>
              </tr>
            ) : null}
            {!loading
              ? items.map((row) => (
                  <tr
                    key={`${row.profile_id}-${row.coach_id}`}
                    className="border-b border-border-soft/60 last:border-0"
                  >
                    <td className="px-4 py-3">
                      <button
                        type="button"
                        onClick={() => void openUser(row.profile_id)}
                        className="group text-left"
                      >
                        <span className="font-medium text-primary group-hover:underline">
                          {displayName(row)}
                        </span>
                        {row.profile.username ? (
                          <p className="text-xs text-text-muted">
                            @{row.profile.username}
                          </p>
                        ) : null}
                        {row.profile.email ? (
                          <p className="text-xs text-text-muted">{row.profile.email}</p>
                        ) : null}
                      </button>
                    </td>
                    <td className="px-4 py-3 text-text-secondary">
                      {row.community_name ?? row.coach_name ?? "—"}
                    </td>
                    <td className="hidden px-4 py-3 text-text-muted sm:table-cell">
                      {row.member_since
                        ? new Date(row.member_since).toLocaleDateString()
                        : "—"}
                    </td>
                    <td className="px-4 py-3 text-right">
                      <div className="flex justify-end gap-2">
                        <Link
                          href={`/admin/users?user=${row.profile_id}`}
                          className="rounded-lg border border-border-soft px-2.5 py-1 text-xs font-medium text-text-muted hover:text-text-primary"
                        >
                          Users
                        </Link>
                        <button
                          type="button"
                          disabled={busyProfile === row.profile_id}
                          onClick={() => void repairOne(row.profile_id)}
                          className="rounded-lg border border-primary/40 bg-primary/10 px-2.5 py-1 text-xs font-semibold text-primary disabled:opacity-50"
                        >
                          {busyProfile === row.profile_id ? "…" : "Repair"}
                        </button>
                      </div>
                    </td>
                  </tr>
                ))
              : null}
          </tbody>
        </table>
      </div>

      <AdminDetailModal
        open={modalUserId !== null}
        onClose={() => {
          setModalUserId(null);
          setModalCoaching(null);
        }}
        wide
        title={
          modalMember ? displayName(modalMember) : modalUserId?.slice(0, 8) ?? "Member"
        }
        subtitle={
          modalMember?.profile.username
            ? `@${modalMember.profile.username}`
            : modalMember?.profile.email ?? undefined
        }
        footer={
          modalUserId ? (
            <div className="flex flex-wrap justify-end gap-2">
              <Link
                href={`/admin/users?user=${modalUserId}`}
                className="rounded-lg border border-border px-3 py-1.5 text-xs font-medium text-text-secondary hover:text-text-primary"
              >
                Open in Users
              </Link>
              <button
                type="button"
                disabled={busyProfile === modalUserId}
                onClick={() => modalUserId && void repairOne(modalUserId)}
                className="inline-flex items-center gap-2 rounded-lg bg-primary px-3 py-1.5 text-xs font-bold text-black disabled:opacity-50"
              >
                <Wrench size={14} />
                Repair links
              </button>
            </div>
          ) : null
        }
      >
        {modalLoading ? (
          <p className="text-sm text-text-muted">Loading coaching status…</p>
        ) : modalUserId && modalCoaching ? (
          <UserCoachingPanel
            userId={modalUserId}
            coaching={modalCoaching}
            onRepaired={() => void load()}
          />
        ) : (
          <p className="text-sm text-text-muted">Could not load coaching status.</p>
        )}
      </AdminDetailModal>
    </div>
  );
}
