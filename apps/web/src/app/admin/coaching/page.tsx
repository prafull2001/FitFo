"use client";

import Link from "next/link";
import {
  useCallback,
  useEffect,
  useState,
  type FormEvent,
  type ReactNode,
} from "react";

interface Coach {
  id: string;
  name: string | null;
  email: string | null;
  handle: string | null;
  brand_name: string | null;
  active: boolean | null;
  created_at: string | null;
  has_password: boolean;
}

const BASE = "/api/admin/coaching/coaches";

async function api<T>(path: string, init?: RequestInit): Promise<T> {
  const res = await fetch(path, {
    ...init,
    headers: { "Content-Type": "application/json", ...init?.headers },
  });
  const text = await res.text();
  if (!res.ok) {
    let msg = `HTTP ${res.status}`;
    try {
      msg = JSON.parse(text).detail || msg;
    } catch {
      if (text) msg = text;
    }
    throw new Error(msg);
  }
  return (text ? JSON.parse(text) : null) as T;
}

function coachInitials(c: Coach): string {
  const source = c.name?.trim() || c.email?.trim() || c.handle?.trim() || "?";
  const parts = source.split(/\s+/).filter(Boolean);
  if (parts.length >= 2) {
    return `${parts[0][0]}${parts[1][0]}`.toUpperCase();
  }
  return source.slice(0, 2).toUpperCase();
}

export default function AdminCoachingPage() {
  const [coaches, setCoaches] = useState<Coach[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [success, setSuccess] = useState<string | null>(null);

  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [handle, setHandle] = useState("");
  const [brand, setBrand] = useState("");
  const [password, setPassword] = useState("");
  const [saving, setSaving] = useState(false);

  const [passwordTarget, setPasswordTarget] = useState<Coach | null>(null);
  const [newPassword, setNewPassword] = useState("");
  const [passwordSaving, setPasswordSaving] = useState(false);
  const [deletingId, setDeletingId] = useState<string | null>(null);

  const refresh = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      setCoaches(await api<Coach[]>(BASE));
    } catch (e) {
      setError(e instanceof Error ? e.message : "Failed to load coaches.");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  useEffect(() => {
    if (!success) return;
    const t = window.setTimeout(() => setSuccess(null), 4000);
    return () => window.clearTimeout(t);
  }, [success]);

  const createCoach = async (e: FormEvent) => {
    e.preventDefault();
    if (!name.trim() || !email.trim() || saving) return;
    setSaving(true);
    setError(null);
    setSuccess(null);
    try {
      await api(BASE, {
        method: "POST",
        body: JSON.stringify({
          name: name.trim(),
          email: email.trim(),
          handle: handle.trim() || undefined,
          brand_name: brand.trim() || undefined,
          password: password.trim() || undefined,
        }),
      });
      setName("");
      setEmail("");
      setHandle("");
      setBrand("");
      setPassword("");
      setSuccess("Coach created.");
      await refresh();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Failed to create coach.");
    } finally {
      setSaving(false);
    }
  };

  const openPasswordDialog = (c: Coach) => {
    setPasswordTarget(c);
    setNewPassword("");
    setError(null);
  };

  const savePassword = async () => {
    if (!passwordTarget || passwordSaving) return;
    const pc = newPassword.trim();
    if (pc.length < 6) {
      setError("Password must be at least 6 characters.");
      return;
    }
    setPasswordSaving(true);
    setError(null);
    try {
      await api(`${BASE}/${passwordTarget.id}/password`, {
        method: "POST",
        body: JSON.stringify({ password: pc }),
      });
      setPasswordTarget(null);
      setNewPassword("");
      setSuccess(`Password updated for ${passwordTarget.name ?? passwordTarget.email}.`);
      await refresh();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Failed to set password.");
    } finally {
      setPasswordSaving(false);
    }
  };

  const toggleActive = async (c: Coach) => {
    setError(null);
    try {
      await api(`${BASE}/${c.id}`, {
        method: "PATCH",
        body: JSON.stringify({ active: !c.active }),
      });
      await refresh();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Failed to update coach.");
    }
  };

  const deleteCoach = async (c: Coach) => {
    const label = c.name ?? c.email ?? "this coach";
    if (
      !window.confirm(
        `Delete ${label}? This permanently removes the coach and their coaching data.`,
      )
    ) {
      return;
    }

    setDeletingId(c.id);
    setError(null);
    setSuccess(null);
    try {
      await api(`${BASE}/${c.id}`, { method: "DELETE" });
      setSuccess(`${label} deleted.`);
      await refresh();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Failed to delete coach.");
    } finally {
      setDeletingId(null);
    }
  };

  const activeCount = coaches.filter((c) => c.active).length;

  return (
    <div className="min-h-screen bg-bg">
      <div className="pointer-events-none fixed inset-0 bg-[radial-gradient(ellipse_at_top,rgba(255,90,20,0.07),transparent_50%)]" />

      <div className="relative mx-auto flex min-h-screen w-full max-w-7xl flex-col px-5 py-8 sm:px-8 lg:px-10">
        <header className="border-b border-border-soft pb-8">
          <p className="text-[10px] font-bold uppercase tracking-[0.2em] text-primary">
            Coaching admin
          </p>
          <div className="mt-2 flex flex-wrap items-end justify-between gap-4">
            <div>
              <h1
                className="text-3xl font-bold tracking-tight text-text-primary sm:text-4xl"
                style={{ fontFamily: "var(--font-display)" }}
              >
                Coaches
              </h1>
              <p className="mt-2 max-w-2xl text-sm leading-relaxed text-text-secondary">
                Create coaches and set their dashboard password. Coaches sign in at{" "}
                <code className="rounded-md bg-surface-muted px-1.5 py-0.5 text-xs text-text-primary">
                  /coaching/dashboard
                </code>
                .
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <StatPill label="Total" value={loading ? "—" : String(coaches.length)} />
              <StatPill label="Active" value={loading ? "—" : String(activeCount)} />
            </div>
          </div>
          <nav className="mt-5 flex flex-wrap gap-4 text-sm">
            <Link
              href="/admin/dashboard"
              className="font-medium text-text-muted transition hover:text-text-primary"
            >
              ← Admin dashboard
            </Link>
          </nav>
        </header>

        {(error || success) && (
          <div
            className={`mt-6 rounded-xl border px-4 py-3 text-sm ${
              error
                ? "border-red-500/30 bg-red-500/10 text-red-300"
                : "border-primary/30 bg-primary-soft text-primary-soft-text"
            }`}
          >
            {error ?? success}
          </div>
        )}

        <div className="mt-8 grid flex-1 gap-8 pb-10 lg:grid-cols-[minmax(300px,380px)_1fr] lg:items-start">
          <aside className="lg:sticky lg:top-8">
            <form
              onSubmit={createCoach}
              className="rounded-2xl border border-border-soft bg-surface p-6 shadow-[0_24px_80px_rgba(0,0,0,0.35)]"
            >
              <h2
                className="text-lg font-bold text-text-primary"
                style={{ fontFamily: "var(--font-display)" }}
              >
                New coach
              </h2>
              <p className="mt-1 text-xs text-text-muted">
                Password can be set now or later from the table.
              </p>

              <div className="mt-5 flex flex-col gap-4">
                <Field label="Name" required>
                  <input
                    className={inputCls}
                    value={name}
                    onChange={(e) => setName(e.target.value)}
                    placeholder="Jacob Oestreicher"
                    autoComplete="name"
                  />
                </Field>
                <Field label="Email" required>
                  <input
                    className={inputCls}
                    type="email"
                    value={email}
                    onChange={(e) => setEmail(e.target.value)}
                    placeholder="coach@example.com"
                    autoComplete="email"
                  />
                </Field>
                <Field label="Handle">
                  <input
                    className={inputCls}
                    value={handle}
                    onChange={(e) => setHandle(e.target.value)}
                    placeholder="jacob"
                  />
                </Field>
                <Field label="Brand name">
                  <input
                    className={inputCls}
                    value={brand}
                    onChange={(e) => setBrand(e.target.value)}
                    placeholder="JO Coaching"
                  />
                </Field>
                <Field label="Password" hint="Optional · min 6 characters">
                  <input
                    className={inputCls}
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    placeholder="••••••"
                    autoComplete="new-password"
                  />
                </Field>
              </div>

              <button
                type="submit"
                disabled={saving || !name.trim() || !email.trim()}
                className="mt-6 w-full rounded-xl bg-primary px-4 py-3 text-sm font-bold text-black transition hover:bg-primary-bright disabled:cursor-not-allowed disabled:opacity-50"
              >
                {saving ? "Creating…" : "Create coach"}
              </button>
            </form>
          </aside>

          <section className="flex min-h-[min(60vh,720px)] flex-col overflow-hidden rounded-2xl border border-border-soft bg-surface shadow-[0_24px_80px_rgba(0,0,0,0.35)]">
            <div className="flex flex-wrap items-center justify-between gap-3 border-b border-border-soft bg-surface-muted/50 px-5 py-4 sm:px-6">
              <div>
                <h2
                  className="text-lg font-bold text-text-primary"
                  style={{ fontFamily: "var(--font-display)" }}
                >
                  All coaches
                </h2>
                <p className="mt-0.5 text-xs text-text-muted">
                  Manage passwords, activation, and deletion.
                </p>
              </div>
              <button
                type="button"
                onClick={() => void refresh()}
                disabled={loading}
                className="rounded-lg border border-border-soft px-3 py-1.5 text-xs font-medium text-text-secondary transition hover:border-primary/40 hover:text-text-primary disabled:opacity-50"
              >
                {loading ? "Refreshing…" : "Refresh"}
              </button>
            </div>

            <div className="flex-1 overflow-auto">
              <table className="w-full min-w-[640px] text-left text-sm">
                <thead className="sticky top-0 z-10 bg-surface text-text-muted">
                  <tr className="border-b border-border-soft">
                    <th className="px-5 py-3 font-medium sm:px-6">Coach</th>
                    <th className="px-5 py-3 font-medium sm:px-6">Handle</th>
                    <th className="px-5 py-3 font-medium sm:px-6">Password</th>
                    <th className="px-5 py-3 font-medium sm:px-6">Status</th>
                    <th className="px-5 py-3 font-medium sm:px-6">Actions</th>
                  </tr>
                </thead>
                <tbody>
                  {loading ? (
                    <tr>
                      <td colSpan={5}>
                        <EmptyState message="Loading coaches…" />
                      </td>
                    </tr>
                  ) : coaches.length === 0 ? (
                    <tr>
                      <td colSpan={5}>
                        <EmptyState message="No coaches yet. Create one using the form." />
                      </td>
                    </tr>
                  ) : (
                    coaches.map((c) => (
                      <tr
                        key={c.id}
                        className="border-b border-border-soft/60 transition last:border-0 hover:bg-surface-muted/30"
                      >
                        <td className="px-5 py-4 sm:px-6">
                          <div className="flex items-center gap-3">
                            <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-primary-soft text-xs font-bold text-primary-soft-text">
                              {coachInitials(c)}
                            </div>
                            <div className="min-w-0">
                              <div className="truncate font-semibold text-text-primary">
                                {c.name ?? "Unnamed"}
                              </div>
                              <div className="truncate text-xs text-text-muted">
                                {c.email ?? "—"}
                              </div>
                              {c.brand_name ? (
                                <div className="truncate text-xs text-text-secondary">
                                  {c.brand_name}
                                </div>
                              ) : null}
                            </div>
                          </div>
                        </td>
                        <td className="px-5 py-4 text-text-secondary sm:px-6">
                          {c.handle ? (
                            <span className="font-mono text-xs">@{c.handle}</span>
                          ) : (
                            <span className="text-text-muted">—</span>
                          )}
                        </td>
                        <td className="px-5 py-4 sm:px-6">
                          {c.has_password ? (
                            <span className="inline-flex items-center rounded-full bg-primary-soft px-2.5 py-1 text-xs font-semibold text-primary-soft-text">
                              Set
                            </span>
                          ) : (
                            <span className="inline-flex items-center rounded-full border border-border-soft px-2.5 py-1 text-xs text-text-muted">
                              Not set
                            </span>
                          )}
                        </td>
                        <td className="px-5 py-4 sm:px-6">
                          <span
                            className={`inline-flex items-center rounded-full px-2.5 py-1 text-xs font-semibold ${
                              c.active
                                ? "bg-emerald-500/15 text-emerald-400"
                                : "bg-surface-muted text-text-muted"
                            }`}
                          >
                            {c.active ? "Active" : "Inactive"}
                          </span>
                        </td>
                        <td className="px-5 py-4 sm:px-6">
                          <div className="flex flex-wrap gap-2">
                            <button
                              type="button"
                              onClick={() => openPasswordDialog(c)}
                              className="rounded-lg border border-border-soft px-2.5 py-1.5 text-xs font-medium text-text-secondary transition hover:border-primary/40 hover:text-text-primary"
                            >
                              Password
                            </button>
                            <button
                              type="button"
                              onClick={() => void toggleActive(c)}
                              className="rounded-lg border border-border-soft px-2.5 py-1.5 text-xs font-medium text-text-secondary transition hover:border-primary/40 hover:text-text-primary"
                            >
                              {c.active ? "Deactivate" : "Activate"}
                            </button>
                            <button
                              type="button"
                              disabled={deletingId === c.id}
                              onClick={() => void deleteCoach(c)}
                              className="rounded-lg border border-red-500/30 px-2.5 py-1.5 text-xs font-medium text-red-300 transition hover:border-red-400/50 hover:bg-red-500/10 disabled:cursor-not-allowed disabled:opacity-50"
                            >
                              {deletingId === c.id ? "Deleting…" : "Delete"}
                            </button>
                          </div>
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          </section>
        </div>
      </div>

      {passwordTarget ? (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 px-4 backdrop-blur-sm"
          onClick={() => !passwordSaving && setPasswordTarget(null)}
        >
          <div
            className="w-full max-w-md rounded-2xl border border-border-soft bg-surface p-6 shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            <h3
              className="text-lg font-bold text-text-primary"
              style={{ fontFamily: "var(--font-display)" }}
            >
              Set password
            </h3>
            <p className="mt-1 text-sm text-text-secondary">
              For {passwordTarget.name ?? passwordTarget.email}
            </p>
            <input
              className={`${inputCls} mt-4`}
              value={newPassword}
              onChange={(e) => setNewPassword(e.target.value)}
              placeholder="min 6 characters"
              autoFocus
              autoComplete="new-password"
            />
            <div className="mt-5 flex justify-end gap-2">
              <button
                type="button"
                disabled={passwordSaving}
                onClick={() => setPasswordTarget(null)}
                className="rounded-lg border border-border-soft px-4 py-2 text-sm text-text-secondary transition hover:text-text-primary disabled:opacity-50"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={passwordSaving || newPassword.trim().length < 6}
                onClick={() => void savePassword()}
                className="rounded-lg bg-primary px-4 py-2 text-sm font-bold text-black transition hover:bg-primary-bright disabled:opacity-50"
              >
                {passwordSaving ? "Saving…" : "Save"}
              </button>
            </div>
          </div>
        </div>
      ) : null}
    </div>
  );
}

const inputCls =
  "w-full rounded-xl border border-border-soft bg-surface-muted px-3 py-2.5 text-sm text-text-primary outline-none transition placeholder:text-text-muted focus:border-primary focus:ring-1 focus:ring-primary/30";

function Field({
  label,
  children,
  required,
  hint,
}: {
  label: string;
  children: ReactNode;
  required?: boolean;
  hint?: string;
}) {
  return (
    <label className="block">
      <span className="mb-1.5 flex items-center gap-1.5 text-xs font-medium text-text-secondary">
        {label}
        {required ? <span className="text-primary">*</span> : null}
      </span>
      {children}
      {hint ? <span className="mt-1 block text-[11px] text-text-muted">{hint}</span> : null}
    </label>
  );
}

function StatPill({ label, value }: { label: string; value: string }) {
  return (
    <div className="rounded-xl border border-border-soft bg-surface px-3 py-2 text-center">
      <div className="text-[10px] font-semibold uppercase tracking-wider text-text-muted">
        {label}
      </div>
      <div
        className="mt-0.5 text-lg font-bold text-text-primary"
        style={{ fontFamily: "var(--font-display)" }}
      >
        {value}
      </div>
    </div>
  );
}

function EmptyState({ message }: { message: string }) {
  return (
    <div className="flex flex-col items-center justify-center px-6 py-20 text-center">
      <div className="flex h-12 w-12 items-center justify-center rounded-full bg-surface-muted text-lg text-text-muted">
        ◎
      </div>
      <p className="mt-4 max-w-xs text-sm text-text-muted">{message}</p>
    </div>
  );
}
