"use client";

import Link from "next/link";
import { useCallback, useEffect, useMemo, useState } from "react";

import { AdminPageHeader, ADMIN_PAGE_MAIN_CLASS } from "@/components/admin/AdminPageHeader";
import { AdminLoginGate } from "@/components/admin/AdminLoginGate";

interface Capabilities {
  list: boolean;
  toggle_access: boolean;
  grant: boolean;
  message_sms: boolean;
  message_email: boolean;
}

interface Subscriber {
  entitlement_id: string;
  access_active: boolean;
  status: string | null;
  has_code: boolean;
  code_claimed: boolean;
  claim_code: string | null;
  is_linked: boolean;
  coach: { id: string | null; name: string; handle: string | null };
  offer: string | null;
  profile: {
    id?: string | null;
    full_name?: string | null;
    username?: string | null;
    phone?: string | null;
    email?: string | null;
    avatar_url?: string | null;
  };
  activity: { last_workout_at: string | null; workouts_30d: number };
  created_at: string | null;
}

interface Coach {
  id: string;
  name?: string | null;
  brand_name?: string | null;
  handle?: string | null;
}

interface UserResult {
  id: string;
  full_name?: string | null;
  username?: string | null;
  phone?: string | null;
  email?: string | null;
}

function fmtDate(iso: string | null): string {
  if (!iso) return "—";
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? iso : d.toLocaleDateString();
}

function relDays(iso: string | null): string {
  if (!iso) return "No workouts";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "—";
  const days = Math.floor((Date.now() - d.getTime()) / 86_400_000);
  if (days <= 0) return "Active today";
  if (days === 1) return "1 day ago";
  return `${days} days ago`;
}

export default function CoachingSubscribersPage() {
  const [caps, setCaps] = useState<Capabilities | null>(null);
  // null = still probing; "unavailable" = backend not deployed yet
  const [backendState, setBackendState] = useState<
    "probing" | "ready" | "unavailable"
  >("probing");
  const [needsLogin, setNeedsLogin] = useState(false);

  const [items, setItems] = useState<Subscriber[]>([]);
  const [coaches, setCoaches] = useState<Coach[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const [coachFilter, setCoachFilter] = useState("");
  const [statusFilter, setStatusFilter] = useState("");
  const [search, setSearch] = useState("");

  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [busyId, setBusyId] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const [showGrant, setShowGrant] = useState(false);
  const [showMessage, setShowMessage] = useState(false);

  // Feature-detect the backend once. A 404 means this build isn't deployed to
  // the API yet, so the whole panel renders a friendly "activating" state and
  // no action buttons appear until it's live.
  const probe = useCallback(async () => {
    setBackendState("probing");
    try {
      const res = await fetch("/api/admin/coaching/subscribers/capabilities", {
        cache: "no-store",
      });
      if (res.status === 401) {
        setNeedsLogin(true);
        return;
      }
      if (res.status === 404) {
        setBackendState("unavailable");
        return;
      }
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const data = await res.json();
      setCaps(data.features as Capabilities);
      setBackendState("ready");
    } catch {
      // Network/proxy hiccup — treat as not-yet-available rather than crash.
      setBackendState("unavailable");
    }
  }, []);

  useEffect(() => {
    void probe();
  }, [probe]);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const params = new URLSearchParams();
      if (coachFilter) params.set("coach_id", coachFilter);
      if (statusFilter) params.set("status_filter", statusFilter);
      if (search.trim()) params.set("search", search.trim());
      const res = await fetch(`/api/admin/coaching/subscribers?${params}`, {
        cache: "no-store",
      });
      if (res.status === 401) {
        setNeedsLogin(true);
        return;
      }
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const data = await res.json();
      setItems(data.subscribers ?? []);
      setSelected(new Set());
    } catch (exc) {
      setError(exc instanceof Error ? exc.message : String(exc));
    } finally {
      setLoading(false);
    }
  }, [coachFilter, statusFilter, search]);

  useEffect(() => {
    if (backendState !== "ready") return;
    void load();
    void fetch("/api/admin/coaching/coaches", { cache: "no-store" })
      .then((r) => (r.ok ? r.json() : []))
      .then((d) => setCoaches(Array.isArray(d) ? d : (d.coaches ?? [])))
      .catch(() => setCoaches([]));
  }, [backendState, load]);

  const toggleAccess = useCallback(
    async (s: Subscriber) => {
      setBusyId(s.entitlement_id);
      setNotice(null);
      try {
        const res = await fetch(
          `/api/admin/coaching/subscribers/${s.entitlement_id}/access`,
          {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ active: !s.access_active }),
          },
        );
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        setItems((prev) =>
          prev.map((x) =>
            x.entitlement_id === s.entitlement_id
              ? { ...x, access_active: !s.access_active }
              : x,
          ),
        );
      } catch (exc) {
        setNotice(exc instanceof Error ? exc.message : String(exc));
      } finally {
        setBusyId(null);
      }
    },
    [],
  );

  const allSelected = items.length > 0 && selected.size === items.length;
  const toggleSelectAll = () =>
    setSelected(allSelected ? new Set() : new Set(items.map((i) => i.entitlement_id)));
  const toggleOne = (id: string) =>
    setSelected((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });

  const stats = useMemo(() => {
    const active = items.filter((i) => i.access_active).length;
    const withCode = items.filter((i) => i.has_code).length;
    return { total: items.length, active, inactive: items.length - active, withCode };
  }, [items]);

  const canMessage = Boolean(caps?.message_sms || caps?.message_email);

  if (needsLogin) return <AdminLoginGate />;

  return (
    <main className={ADMIN_PAGE_MAIN_CLASS.replace("max-w-[1600px]", "max-w-6xl")}>
      <AdminPageHeader
        title="Coaching subscribers"
        description="Everyone paying for a coach — codes, activity, access control, and messaging."
        actions={
          <Link
            href="/admin/coaching"
            className="rounded-lg border border-border px-3 py-1.5 text-sm text-text-secondary hover:text-text-primary"
          >
            ← Coaching
          </Link>
        }
      />

      {backendState === "probing" ? (
        <div className="mt-8 rounded-2xl border border-border bg-surface p-10 text-center text-text-secondary">
          Loading…
        </div>
      ) : backendState === "unavailable" ? (
        <div className="mt-8 rounded-2xl border border-amber-700/40 bg-amber-950/20 p-8 text-center">
          <p className="text-base font-semibold text-amber-200">
            This panel activates once the latest backend update is deployed.
          </p>
          <p className="mx-auto mt-2 max-w-md text-sm text-amber-200/70">
            The subscribers API isn&apos;t live on the server yet. As soon as the
            backend is updated, refresh this page and everything here turns on
            automatically — no further setup needed.
          </p>
          <button
            onClick={() => void probe()}
            className="mt-4 rounded-lg border border-amber-600/50 px-4 py-2 text-sm font-medium text-amber-200 hover:bg-amber-900/30"
          >
            Check again
          </button>
        </div>
      ) : (
        <>
          {/* Stats */}
          <section className="mt-6 grid grid-cols-2 gap-3 sm:grid-cols-4">
            {[
              { label: "Total", value: stats.total },
              { label: "Active", value: stats.active },
              { label: "Inactive", value: stats.inactive },
              { label: "Has code", value: stats.withCode },
            ].map((s) => (
              <div
                key={s.label}
                className="rounded-xl border border-border bg-surface p-4"
              >
                <p className="text-2xl font-bold text-text-primary">{s.value}</p>
                <p className="text-xs text-text-muted">{s.label}</p>
              </div>
            ))}
          </section>

          {/* Controls */}
          <section className="mt-4 flex flex-wrap items-center gap-2">
            <input
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              onKeyDown={(e) => e.key === "Enter" && void load()}
              placeholder="Search name, @username, email, phone, code…"
              className="min-w-[240px] flex-1 rounded-lg border border-border bg-surface-muted px-3 py-2 text-sm text-text-primary placeholder:text-text-muted"
            />
            <select
              value={coachFilter}
              onChange={(e) => setCoachFilter(e.target.value)}
              className="rounded-lg border border-border bg-surface-muted px-3 py-2 text-sm text-text-primary"
            >
              <option value="">All coaches</option>
              {coaches.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.brand_name || c.name || c.handle || c.id}
                </option>
              ))}
            </select>
            <select
              value={statusFilter}
              onChange={(e) => setStatusFilter(e.target.value)}
              className="rounded-lg border border-border bg-surface-muted px-3 py-2 text-sm text-text-primary"
            >
              <option value="">All statuses</option>
              <option value="active">Active only</option>
              <option value="inactive">Inactive only</option>
            </select>
            <button
              onClick={() => void load()}
              disabled={loading}
              className="rounded-lg border border-border px-3 py-2 text-sm text-text-secondary hover:text-text-primary disabled:opacity-50"
            >
              {loading ? "Loading…" : "Apply"}
            </button>
            {caps?.grant ? (
              <button
                onClick={() => setShowGrant(true)}
                className="rounded-lg bg-primary px-3 py-2 text-sm font-semibold text-white"
              >
                + Add subscriber
              </button>
            ) : null}
          </section>

          {/* Bulk actions bar — only when rows are selected and messaging works */}
          {selected.size > 0 && canMessage ? (
            <div className="mt-3 flex items-center gap-3 rounded-lg border border-primary/40 bg-primary/10 px-4 py-2">
              <span className="text-sm text-text-primary">
                {selected.size} selected
              </span>
              <button
                onClick={() => setShowMessage(true)}
                className="rounded-lg bg-primary px-3 py-1.5 text-sm font-semibold text-white"
              >
                Message them
              </button>
            </div>
          ) : null}

          {notice ? (
            <p className="mt-3 text-sm text-red-300">{notice}</p>
          ) : null}
          {error ? (
            <div className="mt-4 rounded-lg border border-red-700/60 bg-red-950/40 p-3 text-sm text-red-300">
              {error}
            </div>
          ) : null}

          {/* Table */}
          <section className="mt-4 overflow-x-auto rounded-2xl border border-border">
            <table className="w-full min-w-[860px] text-sm">
              <thead className="bg-surface-muted text-left text-xs uppercase text-text-muted">
                <tr>
                  <th className="p-3">
                    <input
                      type="checkbox"
                      checked={allSelected}
                      onChange={toggleSelectAll}
                      aria-label="Select all"
                    />
                  </th>
                  <th className="p-3">Member</th>
                  <th className="p-3">Coach</th>
                  <th className="p-3">Code</th>
                  <th className="p-3">Activity</th>
                  <th className="p-3">Status</th>
                  <th className="p-3 text-right">Access</th>
                </tr>
              </thead>
              <tbody>
                {!loading && items.length === 0 ? (
                  <tr>
                    <td colSpan={7} className="p-8 text-center text-text-secondary">
                      No subscribers match these filters.
                    </td>
                  </tr>
                ) : (
                  items.map((s) => (
                    <tr
                      key={s.entitlement_id}
                      className="border-t border-border-soft"
                    >
                      <td className="p-3">
                        <input
                          type="checkbox"
                          checked={selected.has(s.entitlement_id)}
                          onChange={() => toggleOne(s.entitlement_id)}
                          aria-label="Select row"
                        />
                      </td>
                      <td className="p-3">
                        <p className="font-medium text-text-primary">
                          {s.profile.full_name ||
                            (s.profile.username ? `@${s.profile.username}` : null) ||
                            s.profile.email ||
                            "Unclaimed"}
                        </p>
                        <p className="text-xs text-text-muted">
                          {s.profile.email || s.profile.phone || "—"}
                        </p>
                      </td>
                      <td className="p-3">
                        <p className="text-text-primary">{s.coach.name}</p>
                        {s.offer ? (
                          <p className="text-xs text-text-muted">{s.offer}</p>
                        ) : null}
                      </td>
                      <td className="p-3">
                        {s.has_code ? (
                          <span
                            className={`rounded-full px-2 py-0.5 text-xs ${
                              s.code_claimed
                                ? "bg-emerald-950/40 text-emerald-300"
                                : "bg-amber-950/40 text-amber-300"
                            }`}
                          >
                            {s.code_claimed ? "Claimed" : "Unclaimed"}
                          </span>
                        ) : (
                          <span className="text-xs text-text-muted">No code</span>
                        )}
                      </td>
                      <td className="p-3">
                        <p className="text-text-primary">{relDays(s.activity.last_workout_at)}</p>
                        <p className="text-xs text-text-muted">
                          {s.activity.workouts_30d} in 30d
                        </p>
                      </td>
                      <td className="p-3">
                        <span
                          className={`rounded-full px-2 py-0.5 text-xs ${
                            s.access_active
                              ? "bg-emerald-950/40 text-emerald-300"
                              : "bg-neutral-800 text-neutral-400"
                          }`}
                        >
                          {s.access_active ? "Active" : "Inactive"}
                        </span>
                      </td>
                      <td className="p-3 text-right">
                        {caps?.toggle_access ? (
                          <button
                            onClick={() => void toggleAccess(s)}
                            disabled={busyId === s.entitlement_id}
                            className={`rounded-lg border px-3 py-1.5 text-xs font-medium disabled:opacity-50 ${
                              s.access_active
                                ? "border-red-700/50 text-red-300 hover:bg-red-950/30"
                                : "border-emerald-700/50 text-emerald-300 hover:bg-emerald-950/30"
                            }`}
                          >
                            {busyId === s.entitlement_id
                              ? "…"
                              : s.access_active
                                ? "Deactivate"
                                : "Activate"}
                          </button>
                        ) : null}
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </section>
        </>
      )}

      {showGrant && caps?.grant ? (
        <GrantModal
          coaches={coaches}
          onClose={() => setShowGrant(false)}
          onGranted={() => {
            setShowGrant(false);
            void load();
          }}
        />
      ) : null}

      {showMessage && canMessage ? (
        <MessageModal
          count={selected.size}
          entitlementIds={[...selected]}
          canSms={Boolean(caps?.message_sms)}
          canEmail={Boolean(caps?.message_email)}
          onClose={() => setShowMessage(false)}
          onSent={(msg) => {
            setShowMessage(false);
            setNotice(msg);
          }}
        />
      ) : null}
    </main>
  );
}

function GrantModal({
  coaches,
  onClose,
  onGranted,
}: {
  coaches: Coach[];
  onClose: () => void;
  onGranted: () => void;
}) {
  const [coachId, setCoachId] = useState("");
  const [q, setQ] = useState("");
  const [results, setResults] = useState<UserResult[]>([]);
  const [picked, setPicked] = useState<UserResult | null>(null);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);

  useEffect(() => {
    if (q.trim().length < 2) {
      setResults([]);
      return;
    }
    const t = setTimeout(async () => {
      try {
        const res = await fetch(
          `/api/admin/coaching/subscribers/user-search?q=${encodeURIComponent(q.trim())}`,
          { cache: "no-store" },
        );
        if (res.ok) setResults((await res.json()).users ?? []);
      } catch {
        /* ignore */
      }
    }, 300);
    return () => clearTimeout(t);
  }, [q]);

  const submit = async () => {
    if (!coachId || !picked) return;
    setBusy(true);
    setErr(null);
    try {
      const res = await fetch("/api/admin/coaching/subscribers/grant", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ coach_id: coachId, profile_id: picked.id }),
      });
      if (!res.ok) {
        const b = await res.json().catch(() => ({}));
        throw new Error(b.detail || `HTTP ${res.status}`);
      }
      onGranted();
    } catch (exc) {
      setErr(exc instanceof Error ? exc.message : String(exc));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Overlay onClose={onClose} title="Add a subscriber">
      <label className="block text-sm text-text-secondary">Coach</label>
      <select
        value={coachId}
        onChange={(e) => setCoachId(e.target.value)}
        className="mt-1 w-full rounded-lg border border-border bg-surface-muted px-3 py-2 text-sm text-text-primary"
      >
        <option value="">Select a coach…</option>
        {coaches.map((c) => (
          <option key={c.id} value={c.id}>
            {c.brand_name || c.name || c.handle || c.id}
          </option>
        ))}
      </select>

      <label className="mt-4 block text-sm text-text-secondary">Find a user</label>
      {picked ? (
        <div className="mt-1 flex items-center justify-between rounded-lg border border-primary/40 bg-primary/10 px-3 py-2">
          <span className="text-sm text-text-primary">
            {picked.full_name || (picked.username ? `@${picked.username}` : picked.email)}
          </span>
          <button
            onClick={() => setPicked(null)}
            className="text-xs text-text-muted hover:text-text-primary"
          >
            Change
          </button>
        </div>
      ) : (
        <>
          <input
            value={q}
            onChange={(e) => setQ(e.target.value)}
            placeholder="Search name, @username, email, phone…"
            className="mt-1 w-full rounded-lg border border-border bg-surface-muted px-3 py-2 text-sm text-text-primary placeholder:text-text-muted"
          />
          {results.length > 0 ? (
            <ul className="mt-2 max-h-48 overflow-y-auto rounded-lg border border-border">
              {results.map((u) => (
                <li key={u.id}>
                  <button
                    onClick={() => {
                      setPicked(u);
                      setResults([]);
                      setQ("");
                    }}
                    className="flex w-full flex-col items-start px-3 py-2 text-left hover:bg-surface-muted"
                  >
                    <span className="text-sm text-text-primary">
                      {u.full_name || (u.username ? `@${u.username}` : u.email)}
                    </span>
                    <span className="text-xs text-text-muted">
                      {u.email || u.phone || u.id}
                    </span>
                  </button>
                </li>
              ))}
            </ul>
          ) : null}
        </>
      )}

      {err ? <p className="mt-3 text-sm text-red-300">{err}</p> : null}

      <div className="mt-5 flex justify-end gap-2">
        <button
          onClick={onClose}
          className="rounded-lg border border-border px-4 py-2 text-sm text-text-secondary"
        >
          Cancel
        </button>
        <button
          onClick={() => void submit()}
          disabled={!coachId || !picked || busy}
          className="rounded-lg bg-primary px-4 py-2 text-sm font-semibold text-white disabled:opacity-50"
        >
          {busy ? "Granting…" : "Grant access"}
        </button>
      </div>
    </Overlay>
  );
}

function MessageModal({
  count,
  entitlementIds,
  canSms,
  canEmail,
  onClose,
  onSent,
}: {
  count: number;
  entitlementIds: string[];
  canSms: boolean;
  canEmail: boolean;
  onClose: () => void;
  onSent: (msg: string) => void;
}) {
  const [channel, setChannel] = useState<"sms" | "email">(
    canEmail ? "email" : "sms",
  );
  const [subject, setSubject] = useState("");
  const [body, setBody] = useState("");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);

  const send = async () => {
    if (!body.trim()) return;
    setBusy(true);
    setErr(null);
    try {
      const res = await fetch("/api/admin/coaching/subscribers/message", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          entitlement_ids: entitlementIds,
          channel,
          subject: subject.trim() || undefined,
          body: body.trim(),
        }),
      });
      if (!res.ok) {
        const b = await res.json().catch(() => ({}));
        throw new Error(b.detail || `HTTP ${res.status}`);
      }
      const data = await res.json();
      onSent(`Sent to ${data.sent} of ${count} (${data.skipped} skipped).`);
    } catch (exc) {
      setErr(exc instanceof Error ? exc.message : String(exc));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Overlay onClose={onClose} title={`Message ${count} subscriber${count === 1 ? "" : "s"}`}>
      <div className="flex gap-2">
        {canEmail ? (
          <ChannelButton active={channel === "email"} onClick={() => setChannel("email")}>
            Email
          </ChannelButton>
        ) : null}
        {canSms ? (
          <ChannelButton active={channel === "sms"} onClick={() => setChannel("sms")}>
            SMS
          </ChannelButton>
        ) : null}
      </div>

      {channel === "email" ? (
        <input
          value={subject}
          onChange={(e) => setSubject(e.target.value)}
          placeholder="Subject"
          className="mt-3 w-full rounded-lg border border-border bg-surface-muted px-3 py-2 text-sm text-text-primary placeholder:text-text-muted"
        />
      ) : null}
      <textarea
        value={body}
        onChange={(e) => setBody(e.target.value)}
        placeholder={
          channel === "sms"
            ? "Your text message… (recipients without a phone number are skipped)"
            : "Your email… (recipients without an email are skipped)"
        }
        className="mt-3 min-h-[120px] w-full resize-y rounded-lg border border-border bg-surface-muted px-3 py-2 text-sm text-text-primary placeholder:text-text-muted"
      />
      {err ? <p className="mt-3 text-sm text-red-300">{err}</p> : null}

      <div className="mt-5 flex justify-end gap-2">
        <button
          onClick={onClose}
          className="rounded-lg border border-border px-4 py-2 text-sm text-text-secondary"
        >
          Cancel
        </button>
        <button
          onClick={() => void send()}
          disabled={!body.trim() || busy}
          className="rounded-lg bg-primary px-4 py-2 text-sm font-semibold text-white disabled:opacity-50"
        >
          {busy ? "Sending…" : `Send ${channel === "sms" ? "text" : "email"}`}
        </button>
      </div>
    </Overlay>
  );
}

function ChannelButton({
  active,
  onClick,
  children,
}: {
  active: boolean;
  onClick: () => void;
  children: React.ReactNode;
}) {
  return (
    <button
      onClick={onClick}
      className={`rounded-lg border px-4 py-1.5 text-sm font-medium ${
        active
          ? "border-primary bg-primary/15 text-text-primary"
          : "border-border text-text-secondary"
      }`}
    >
      {children}
    </button>
  );
}

function Overlay({
  title,
  onClose,
  children,
}: {
  title: string;
  onClose: () => void;
  children: React.ReactNode;
}) {
  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4">
      <div className="absolute inset-0 bg-black/60" onClick={onClose} />
      <div className="relative w-full max-w-md rounded-2xl border border-border bg-surface p-6">
        <h2 className="text-lg font-bold text-text-primary">{title}</h2>
        <div className="mt-4">{children}</div>
      </div>
    </div>
  );
}
