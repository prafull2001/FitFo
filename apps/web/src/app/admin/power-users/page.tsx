"use client";

import Link from "next/link";
import { useCallback, useEffect, useMemo, useState } from "react";
import {
  AtSign,
  Check,
  Copy,
  Loader2,
  Mail,
  MessageSquareText,
} from "lucide-react";

import { AdminPageHeader, ADMIN_PAGE_MAIN_CLASS } from "@/components/admin/AdminPageHeader";
import { AdminLoginGate } from "@/components/admin/AdminLoginGate";

const API = "/api/admin/power-users";
const CONTACTED_KEY = "fitfo.admin.power-users.contacted";

interface PowerUser {
  user_id: string;
  full_name: string | null;
  username: string | null;
  email: string | null;
  phone: string | null;
  instagram_handle: string | null;
  instagram_dm_url: string | null;
  avatar_url: string | null;
  signed_up_at: string | null;
  recent_workouts: number;
  total_workouts: number;
  active_days: number;
  last_workout_at: string | null;
  first_workout_at: string | null;
}

interface PowerUsersResponse {
  generated_at: string;
  window_days: number;
  min_recent_workouts: number;
  total_matching: number;
  users: PowerUser[];
}

function interviewEmail(user: PowerUser): { subject: string; body: string } {
  const first = (user.full_name || user.username || "").trim().split(/\s+/)[0] || "there";
  const subject = "Quick chat about how you use FitFo? (from the founder)";
  const body = [
    `Hey ${first},`,
    "",
    `I'm Arjun, the founder of FitFo. You're one of our most active users — ${user.recent_workouts} workouts in the last month — and I'd love to hear how you actually train with the app.`,
    "",
    "Would you be up for a quick 15-minute call sometime this week? I want to build the things that matter to people like you, and your take would genuinely shape what we ship next.",
    "",
    "Happy to work around your schedule — just reply with a couple times that work.",
    "",
    "Arjun",
    "Founder, FitFo",
  ].join("\n");
  return { subject, body };
}

function mailtoUrl(user: PowerUser): string | null {
  if (!user.email) return null;
  const { subject, body } = interviewEmail(user);
  return `mailto:${user.email}?subject=${encodeURIComponent(subject)}&body=${encodeURIComponent(body)}`;
}

function fmtDate(iso: string | null): string {
  if (!iso) return "—";
  const d = new Date(iso);
  return Number.isNaN(d.getTime())
    ? "—"
    : d.toLocaleDateString(undefined, { month: "short", day: "numeric" });
}

function daysAgo(iso: string | null): string {
  if (!iso) return "—";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "—";
  const days = Math.floor((Date.now() - d.getTime()) / 86_400_000);
  if (days <= 0) return "today";
  if (days === 1) return "1d ago";
  return `${days}d ago`;
}

function loadContacted(): Record<string, string> {
  if (typeof window === "undefined") return {};
  try {
    const raw = window.localStorage.getItem(CONTACTED_KEY);
    const parsed = raw ? JSON.parse(raw) : {};
    return parsed && typeof parsed === "object" ? parsed : {};
  } catch {
    return {};
  }
}

export default function AdminPowerUsersPage() {
  const [data, setData] = useState<PowerUsersResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [needsLogin, setNeedsLogin] = useState(false);
  const [days, setDays] = useState<7 | 30 | 90>(30);
  const [minWorkouts, setMinWorkouts] = useState(3);
  const [emailOnly, setEmailOnly] = useState(false);
  const [contacted, setContacted] = useState<Record<string, string>>({});
  const [copiedId, setCopiedId] = useState<string | null>(null);

  useEffect(() => {
    setContacted(loadContacted());
  }, []);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const params = new URLSearchParams({
        days: String(days),
        min_recent_workouts: String(minWorkouts),
        limit: "100",
      });
      const res = await fetch(`${API}?${params}`, { cache: "no-store" });
      if (res.status === 401) {
        setNeedsLogin(true);
        return;
      }
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      setData((await res.json()) as PowerUsersResponse);
      setNeedsLogin(false);
    } catch (exc) {
      setError(exc instanceof Error ? exc.message : String(exc));
    } finally {
      setLoading(false);
    }
  }, [days, minWorkouts]);

  useEffect(() => {
    void load();
  }, [load]);

  const toggleContacted = (userId: string) => {
    setContacted((prev) => {
      const next = { ...prev };
      if (next[userId]) {
        delete next[userId];
      } else {
        next[userId] = new Date().toISOString();
      }
      try {
        window.localStorage.setItem(CONTACTED_KEY, JSON.stringify(next));
      } catch {
        // private mode / quota — tracking is best-effort
      }
      return next;
    });
  };

  const copyEmail = async (user: PowerUser) => {
    if (!user.email) return;
    try {
      await navigator.clipboard.writeText(user.email);
      setCopiedId(user.user_id);
      setTimeout(() => setCopiedId((current) => (current === user.user_id ? null : current)), 1500);
    } catch {
      // clipboard unavailable — no-op
    }
  };

  const copyAllEmails = async () => {
    const emails = users.filter((u) => u.email).map((u) => u.email);
    if (!emails.length) return;
    try {
      await navigator.clipboard.writeText(emails.join(", "));
      setCopiedId("__all__");
      setTimeout(() => setCopiedId((current) => (current === "__all__" ? null : current)), 1500);
    } catch {
      // clipboard unavailable — no-op
    }
  };

  const users = useMemo(() => {
    const list = data?.users ?? [];
    return emailOnly ? list.filter((u) => Boolean(u.email)) : list;
  }, [data, emailOnly]);

  const contactedCount = users.filter((u) => contacted[u.user_id]).length;

  if (needsLogin) return <AdminLoginGate />;

  return (
    <main className={ADMIN_PAGE_MAIN_CLASS}>
      <AdminPageHeader
        title="Power users"
        description="Your most active users, ranked by workouts completed recently — reach out and book user interviews. The email button opens a prewritten invite; check people off as you contact them."
        actions={
          <>
            <button
              type="button"
              onClick={() => void copyAllEmails()}
              disabled={loading || !users.some((u) => u.email)}
              className="rounded-lg border border-border px-3 py-1.5 text-sm text-text-secondary hover:text-text-primary disabled:opacity-50"
            >
              {copiedId === "__all__" ? "Copied!" : "Copy all emails"}
            </button>
            <button
              type="button"
              onClick={() => void load()}
              disabled={loading}
              className="rounded-lg border border-border px-3 py-1.5 text-sm text-text-secondary hover:text-text-primary disabled:opacity-50"
            >
              {loading ? "Loading…" : "Refresh"}
            </button>
          </>
        }
      >
        <Link
          href="/admin/users"
          className="mt-2 inline-block text-sm text-text-muted hover:text-text-primary"
        >
          ← Users
        </Link>
      </AdminPageHeader>

      <div className="mb-4 mt-6 flex flex-wrap items-center gap-2">
        {([7, 30, 90] as const).map((d) => (
          <button
            key={d}
            type="button"
            onClick={() => setDays(d)}
            className={`rounded-lg px-3 py-1.5 text-sm ${
              days === d
                ? "bg-primary text-white"
                : "border border-border text-text-secondary hover:text-text-primary"
            }`}
          >
            Last {d}d
          </button>
        ))}
        <span className="mx-1 h-5 w-px bg-border-soft" />
        {[3, 5, 10].map((n) => (
          <button
            key={n}
            type="button"
            onClick={() => setMinWorkouts(n)}
            className={`rounded-lg px-3 py-1.5 text-sm ${
              minWorkouts === n
                ? "bg-surface-muted text-text-primary"
                : "text-text-muted hover:text-text-primary"
            }`}
          >
            {n}+ workouts
          </button>
        ))}
        <label className="ml-2 flex items-center gap-2 text-sm text-text-secondary">
          <input
            type="checkbox"
            checked={emailOnly}
            onChange={(e) => setEmailOnly(e.target.checked)}
          />
          Has email
        </label>
        {data ? (
          <span className="ml-auto text-xs text-text-muted">
            {data.total_matching} match · showing {users.length} · {contactedCount} contacted
          </span>
        ) : null}
      </div>

      {error ? (
        <p className="mb-4 rounded-lg border border-rose-500/30 bg-rose-500/10 px-3 py-2 text-sm text-rose-700">
          {error}
        </p>
      ) : null}

      <div className="overflow-hidden rounded-lg border border-border bg-surface">
        <table className="w-full text-left text-xs">
          <thead className="border-b border-border-soft bg-surface-muted/60 text-[10px] uppercase tracking-wide text-text-muted">
            <tr>
              <th className="px-4 py-2.5 font-semibold">User</th>
              <th className="px-4 py-2.5 font-semibold">Last {days}d</th>
              <th className="hidden px-4 py-2.5 font-semibold sm:table-cell">Active days</th>
              <th className="hidden px-4 py-2.5 font-semibold md:table-cell">All time</th>
              <th className="hidden px-4 py-2.5 font-semibold md:table-cell">Last workout</th>
              <th className="hidden px-4 py-2.5 font-semibold lg:table-cell">Signed up</th>
              <th className="px-4 py-2.5 font-semibold">Reach out</th>
              <th className="px-4 py-2.5 text-center font-semibold">Contacted</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-border-soft">
            {loading && !data ? (
              <tr>
                <td colSpan={8} className="px-4 py-12 text-center text-text-muted">
                  <Loader2 size={16} className="mx-auto animate-spin" />
                </td>
              </tr>
            ) : users.length === 0 ? (
              <tr>
                <td colSpan={8} className="px-4 py-12 text-center text-text-muted">
                  No users match this window — try a longer range or lower the workout floor.
                </td>
              </tr>
            ) : (
              users.map((user, index) => {
                const isContacted = Boolean(contacted[user.user_id]);
                const mailto = mailtoUrl(user);
                return (
                  <tr key={user.user_id} className={isContacted ? "opacity-55" : ""}>
                    <td className="px-4 py-3">
                      <div className="flex items-center gap-3">
                        <span className="w-5 shrink-0 text-right text-[11px] font-semibold text-text-muted">
                          {index + 1}
                        </span>
                        <div className="min-w-0">
                          <p className="truncate font-semibold text-text-primary">
                            {user.full_name || user.username || "Unnamed"}
                          </p>
                          <p className="truncate text-[11px] text-text-muted">
                            {user.email || (user.username ? `@${user.username}` : user.user_id.slice(0, 8))}
                          </p>
                        </div>
                      </div>
                    </td>
                    <td className="px-4 py-3">
                      <span className="font-bold text-text-primary">{user.recent_workouts}</span>
                      <span className="text-text-muted"> workouts</span>
                    </td>
                    <td className="hidden px-4 py-3 text-text-secondary sm:table-cell">
                      {user.active_days}
                    </td>
                    <td className="hidden px-4 py-3 text-text-secondary md:table-cell">
                      {user.total_workouts}
                    </td>
                    <td className="hidden px-4 py-3 text-text-secondary md:table-cell">
                      {daysAgo(user.last_workout_at)}
                    </td>
                    <td className="hidden px-4 py-3 text-text-secondary lg:table-cell">
                      {fmtDate(user.signed_up_at)}
                    </td>
                    <td className="px-4 py-3">
                      <div className="flex items-center gap-1.5">
                        {mailto ? (
                          <a
                            href={mailto}
                            className="inline-flex items-center gap-1 rounded-lg bg-primary/10 px-2 py-1 font-semibold text-primary transition hover:bg-primary/20"
                            title="Open prewritten interview invite"
                          >
                            <Mail size={12} />
                            Email
                          </a>
                        ) : null}
                        {user.email ? (
                          <button
                            type="button"
                            onClick={() => void copyEmail(user)}
                            className="inline-flex items-center gap-1 rounded-lg border border-border px-2 py-1 text-text-secondary transition hover:text-text-primary"
                            title={`Copy ${user.email}`}
                          >
                            {copiedId === user.user_id ? <Check size={12} /> : <Copy size={12} />}
                          </button>
                        ) : null}
                        {user.instagram_dm_url ? (
                          <a
                            href={user.instagram_dm_url}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="inline-flex items-center gap-1 rounded-lg border border-border px-2 py-1 text-text-secondary transition hover:text-text-primary"
                            title={`DM @${user.instagram_handle}`}
                          >
                            <AtSign size={12} />
                          </a>
                        ) : null}
                        {user.phone ? (
                          <a
                            href={`sms:${user.phone}`}
                            className="inline-flex items-center gap-1 rounded-lg border border-border px-2 py-1 text-text-secondary transition hover:text-text-primary"
                            title={`Text ${user.phone}`}
                          >
                            <MessageSquareText size={12} />
                          </a>
                        ) : null}
                        {!user.email && !user.instagram_dm_url && !user.phone ? (
                          <span className="text-[11px] text-text-muted">No contact info</span>
                        ) : null}
                      </div>
                    </td>
                    <td className="px-4 py-3 text-center">
                      <input
                        type="checkbox"
                        checked={isContacted}
                        onChange={() => toggleContacted(user.user_id)}
                        title={
                          isContacted
                            ? `Contacted ${fmtDate(contacted[user.user_id])}`
                            : "Mark as contacted"
                        }
                      />
                    </td>
                  </tr>
                );
              })
            )}
          </tbody>
        </table>
      </div>

      <p className="mt-3 text-[11px] leading-relaxed text-text-muted">
        Ranked by workouts completed in the selected window (ties broken by all-time total).
        &ldquo;Contacted&rdquo; checkmarks are saved in this browser only.
      </p>
    </main>
  );
}
