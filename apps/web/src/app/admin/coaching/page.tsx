"use client";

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
  has_passcode: boolean;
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

export default function AdminCoachingPage() {
  const [coaches, setCoaches] = useState<Coach[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [handle, setHandle] = useState("");
  const [brand, setBrand] = useState("");
  const [passcode, setPasscode] = useState("");
  const [saving, setSaving] = useState(false);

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

  const createCoach = async (e: FormEvent) => {
    e.preventDefault();
    if (!name.trim() || !email.trim() || saving) return;
    setSaving(true);
    setError(null);
    try {
      await api(BASE, {
        method: "POST",
        body: JSON.stringify({
          name: name.trim(),
          email: email.trim(),
          handle: handle.trim() || undefined,
          brand_name: brand.trim() || undefined,
          passcode: passcode.trim() || undefined,
        }),
      });
      setName("");
      setEmail("");
      setHandle("");
      setBrand("");
      setPasscode("");
      await refresh();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Failed to create coach.");
    } finally {
      setSaving(false);
    }
  };

  const setCoachPasscode = async (c: Coach) => {
    const pc = window.prompt(`Set a new passcode for ${c.name ?? c.email}:`);
    if (!pc || pc.trim().length < 4) {
      if (pc !== null) window.alert("Passcode must be at least 4 characters.");
      return;
    }
    try {
      await api(`${BASE}/${c.id}/passcode`, {
        method: "POST",
        body: JSON.stringify({ passcode: pc.trim() }),
      });
      await refresh();
    } catch (e) {
      window.alert(e instanceof Error ? e.message : "Failed to set passcode.");
    }
  };

  const toggleActive = async (c: Coach) => {
    try {
      await api(`${BASE}/${c.id}`, {
        method: "PATCH",
        body: JSON.stringify({ active: !c.active }),
      });
      await refresh();
    } catch (e) {
      window.alert(e instanceof Error ? e.message : "Failed to update coach.");
    }
  };

  return (
    <main className="mx-auto max-w-4xl px-6 py-12">
      <h1
        className="text-3xl font-bold text-text-primary"
        style={{ fontFamily: "var(--font-display)" }}
      >
        Coaches
      </h1>
      <p className="mt-2 text-sm text-text-secondary">
        Create coaches and set their dashboard passcode. The passcode is what a
        coach enters at <code className="rounded bg-surface-muted px-1">/coaching/dashboard</code>.
      </p>

      {/* Create */}
      <form
        onSubmit={createCoach}
        className="mt-6 grid grid-cols-1 gap-3 rounded-2xl border border-border-soft bg-surface p-5 sm:grid-cols-2"
      >
        <Field label="Name *">
          <input className={inputCls} value={name} onChange={(e) => setName(e.target.value)} />
        </Field>
        <Field label="Email *">
          <input className={inputCls} value={email} onChange={(e) => setEmail(e.target.value)} />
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
          <input className={inputCls} value={brand} onChange={(e) => setBrand(e.target.value)} />
        </Field>
        <Field label="Passcode (optional now)">
          <input
            className={inputCls}
            value={passcode}
            onChange={(e) => setPasscode(e.target.value)}
            placeholder="min 4 chars"
          />
        </Field>
        <div className="flex items-end">
          <button
            type="submit"
            disabled={saving}
            className="w-full rounded-xl bg-primary px-4 py-3 font-semibold text-black transition hover:bg-primary-bright disabled:opacity-50"
          >
            {saving ? "Creating…" : "Create coach"}
          </button>
        </div>
      </form>

      {error ? <p className="mt-4 text-sm text-red-400">{error}</p> : null}

      {/* List */}
      <section className="mt-6 overflow-hidden rounded-2xl border border-border-soft bg-surface">
        <table className="w-full text-left text-sm">
          <thead className="text-text-muted">
            <tr className="border-b border-border-soft">
              <th className="px-5 py-3 font-medium">Coach</th>
              <th className="px-5 py-3 font-medium">Handle</th>
              <th className="px-5 py-3 font-medium">Passcode</th>
              <th className="px-5 py-3 font-medium">Active</th>
              <th className="px-5 py-3 font-medium">Actions</th>
            </tr>
          </thead>
          <tbody>
            {loading ? (
              <tr>
                <td colSpan={5} className="px-5 py-10 text-center text-text-muted">
                  Loading…
                </td>
              </tr>
            ) : coaches.length === 0 ? (
              <tr>
                <td colSpan={5} className="px-5 py-10 text-center text-text-muted">
                  No coaches yet.
                </td>
              </tr>
            ) : (
              coaches.map((c) => (
                <tr key={c.id} className="border-b border-border-soft/60 last:border-0">
                  <td className="px-5 py-3">
                    <div className="font-medium text-text-primary">{c.name}</div>
                    <div className="text-xs text-text-muted">{c.email}</div>
                  </td>
                  <td className="px-5 py-3 text-text-secondary">{c.handle ?? "—"}</td>
                  <td className="px-5 py-3">
                    {c.has_passcode ? (
                      <span className="rounded-full bg-primary-soft px-2 py-0.5 text-xs text-primary-soft-text">
                        set
                      </span>
                    ) : (
                      <span className="text-text-muted">none</span>
                    )}
                  </td>
                  <td className="px-5 py-3 text-text-secondary">{c.active ? "yes" : "no"}</td>
                  <td className="px-5 py-3">
                    <div className="flex gap-2">
                      <button
                        onClick={() => setCoachPasscode(c)}
                        className="rounded-lg border border-border-soft px-2.5 py-1 text-xs text-text-secondary hover:text-text-primary"
                      >
                        Set passcode
                      </button>
                      <button
                        onClick={() => toggleActive(c)}
                        className="rounded-lg border border-border-soft px-2.5 py-1 text-xs text-text-secondary hover:text-text-primary"
                      >
                        {c.active ? "Deactivate" : "Activate"}
                      </button>
                    </div>
                  </td>
                </tr>
              ))
            )}
          </tbody>
        </table>
      </section>
    </main>
  );
}

const inputCls =
  "w-full rounded-xl border border-border-soft bg-surface-muted px-3 py-2.5 text-text-primary outline-none transition focus:border-primary";

function Field({ label, children }: { label: string; children: ReactNode }) {
  return (
    <label className="block">
      <span className="mb-1 block text-xs font-medium text-text-muted">{label}</span>
      {children}
    </label>
  );
}
