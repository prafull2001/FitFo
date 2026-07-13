"use client";

import { useEffect, useState, type FormEvent } from "react";
import {
  Check,
  KeyRound,
  Link2,
  Loader2,
  Mail,
  Phone,
  Sparkles,
  UserRound,
  X,
} from "lucide-react";

export interface AuthSummary {
  has_password: boolean;
  password_set_at: string | null;
  password_reset_at: string | null;
  has_apple: boolean;
  has_google: boolean;
  has_phone: boolean;
  has_email: boolean;
  login_methods: string[];
}

export interface UsernameAlias {
  id: string;
  alias: string;
  created_at?: string | null;
  one_time?: boolean;
  consumed?: boolean;
  created_by_admin?: boolean;
}

export interface LoginCredential {
  id: string;
  email: string;
  one_time?: boolean;
  consumed?: boolean;
  created_by_admin?: boolean;
  created_at?: string | null;
}

interface RecoveryProfile {
  id: string;
  full_name: string | null;
  username: string | null;
  email: string | null;
  phone: string | null;
  apple_user_id: string | null;
  google_user_id?: string | null;
}

interface TempAccess {
  alias: string;
  password: string;
  login_hint?: string;
  login_handles?: string[];
}

function tempAccessStorageKey(userId: string) {
  return `fitfo-admin-recovery-temp:${userId}`;
}

function readStoredTempAccess(userId: string): TempAccess | null {
  if (typeof window === "undefined") return null;
  try {
    const raw = sessionStorage.getItem(tempAccessStorageKey(userId));
    if (!raw) return null;
    const parsed = JSON.parse(raw) as TempAccess;
    if (!parsed?.alias || !parsed?.password) return null;
    return parsed;
  } catch {
    return null;
  }
}

function storeTempAccess(userId: string, kit: TempAccess) {
  if (typeof window === "undefined") return;
  sessionStorage.setItem(tempAccessStorageKey(userId), JSON.stringify(kit));
}

function clearStoredTempAccess(userId: string) {
  if (typeof window === "undefined") return;
  sessionStorage.removeItem(tempAccessStorageKey(userId));
}

async function recoveryApi<T>(
  path: string,
  userId: string,
  init?: RequestInit,
): Promise<T> {
  const res = await fetch(`/api/admin/users/recovery/${path}`, {
    ...init,
    headers: {
      "Content-Type": "application/json",
      ...(init?.headers ?? {}),
    },
    body: init?.body ?? JSON.stringify({ user_id: userId }),
  });
  const body = await res.json().catch(() => ({ detail: `HTTP ${res.status}` }));
  if (!res.ok) {
    const detail = typeof body.detail === "string" ? body.detail : `HTTP ${res.status}`;
    throw new Error(detail);
  }
  return body as T;
}

const METHOD_LABELS: Record<string, string> = {
  phone_otp: "Phone OTP",
  apple: "Apple ID",
  google: "Google",
  username_password: "Username + password",
  email_password: "Email + password",
};

function MethodBadge({ label }: { label: string }) {
  return (
    <span className="rounded-full border border-border-soft bg-surface-muted px-2.5 py-1 text-[11px] font-medium text-text-secondary">
      {label}
    </span>
  );
}

export function AccountRecoveryPanel({
  userId,
  profile,
  auth,
  usernameAliases,
  onUpdated,
}: {
  userId: string;
  profile: RecoveryProfile;
  auth?: AuthSummary;
  usernameAliases?: UsernameAlias[];
  onUpdated: () => void;
}) {
  const [error, setError] = useState<string | null>(null);
  const [success, setSuccess] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);

  const [newPassword, setNewPassword] = useState("");
  const [email, setEmail] = useState(profile.email ?? "");
  const [phone, setPhone] = useState(profile.phone ?? "");
  const [username, setUsername] = useState(profile.username ?? "");
  const [newAlias, setNewAlias] = useState("");
  const [loginHint, setLoginHint] = useState<string | null>(null);
  const [issuedPassword, setIssuedPassword] = useState<string | null>(null);
  const [tempAccess, setTempAccess] = useState<TempAccess | null>(null);

  const aliases = usernameAliases ?? [];

  useEffect(() => {
    setEmail(profile.email ?? "");
    setPhone(profile.phone ?? "");
    setUsername(profile.username ?? "");
  }, [profile.email, profile.phone, profile.username, profile.id]);

  useEffect(() => {
    const stored = readStoredTempAccess(userId);
    if (!stored) return;
    setTempAccess(stored);
    setIssuedPassword(stored.password);
    setLoginHint(stored.login_hint ?? null);
  }, [userId]);

  const run = async (key: string, fn: () => Promise<void>) => {
    setBusy(key);
    setError(null);
    setSuccess(null);
    try {
      await fn();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Request failed.");
    } finally {
      setBusy(null);
    }
  };

  const setPassword = async (e: FormEvent) => {
    e.preventDefault();
    const pc = newPassword.trim();
    if (pc.length < 8) {
      setError("Password must be at least 8 characters.");
      return;
    }
    await run("password", async () => {
      const res = await recoveryApi<{ login_hint?: string }>("set-password", userId, {
        method: "POST",
        body: JSON.stringify({ user_id: userId, password: pc }),
      });
      setIssuedPassword(pc);
      setTempAccess(null);
      clearStoredTempAccess(userId);
      setNewPassword("");
      setLoginHint(res.login_hint ?? null);
      setSuccess("Password set. Share the credentials below with the user.");
      onUpdated();
    });
  };

  const generateTempAccess = async () => {
    await run("temp", async () => {
      const res = await recoveryApi<{
        temp_access?: TempAccess;
        login_hint?: string;
      }>("generate-temp-access", userId, { method: "POST" });
      const kit = res.temp_access;
      if (!kit) {
        throw new Error("No temp credentials returned.");
      }
      setTempAccess(kit);
      setIssuedPassword(kit.password);
      setLoginHint(kit.login_hint ?? res.login_hint ?? null);
      storeTempAccess(userId, kit);
      setSuccess(
        "One-time recovery credentials generated. Share them once — they expire after first login.",
      );
      onUpdated();
    });
  };

  const sendReset = async () => {
    await run("reset", async () => {
      const res = await recoveryApi<{ message?: string }>("send-password-reset", userId, {
        method: "POST",
      });
      setSuccess(res.message ?? "Password reset email sent.");
    });
  };

  const saveIdentity = async (e: FormEvent) => {
    e.preventDefault();
    const payload: Record<string, string> = { user_id: userId };
    const trimmedEmail = email.trim();
    const trimmedPhone = phone.trim();
    const trimmedUsername = username.trim().toLowerCase().replace(/^@+/, "");

    if (trimmedEmail && trimmedEmail !== (profile.email ?? "")) {
      payload.email = trimmedEmail;
    }
    if (trimmedPhone && trimmedPhone !== (profile.phone ?? "")) {
      payload.phone = trimmedPhone;
    }
    if (trimmedUsername && trimmedUsername !== (profile.username ?? "")) {
      payload.username = trimmedUsername;
    }
    if (Object.keys(payload).length === 1) {
      setError("Change at least one field before saving.");
      return;
    }

    await run("identity", async () => {
      const res = await recoveryApi<{ login_hint?: string }>("identity", userId, {
        method: "PATCH",
        body: JSON.stringify(payload),
      });
      setLoginHint(res.login_hint ?? null);
      setSuccess("Account identity updated.");
      onUpdated();
    });
  };

  const addAlias = async (e: FormEvent) => {
    e.preventDefault();
    const clean = newAlias.trim().toLowerCase().replace(/^@+/, "");
    if (!clean) return;
    await run("alias", async () => {
      await recoveryApi("add-alias", userId, {
        method: "POST",
        body: JSON.stringify({ user_id: userId, alias: clean }),
      });
      setNewAlias("");
      setSuccess(`Alias @${clean} added.`);
      onUpdated();
    });
  };

  const removeAlias = async (aliasId: string) => {
    await run(`alias-${aliasId}`, async () => {
      await recoveryApi("remove-alias", userId, {
        method: "POST",
        body: JSON.stringify({ user_id: userId, alias_id: aliasId }),
      });
      setSuccess("Alias removed.");
      onUpdated();
    });
  };

  const activeAliases = aliases.filter((a) => !a.consumed);
  const loginHandles = [
    profile.username ? `@${profile.username}` : null,
    ...activeAliases.map((a) => `@${a.alias}`),
  ].filter(Boolean) as string[];

  const shareHandles =
    tempAccess?.login_handles?.map((h) => (h.includes("@") ? h : `@${h}`)) ??
    loginHandles;

  return (
    <section className="rounded-lg border border-amber-500/25 bg-amber-500/5 p-5">
      <div className="flex items-center gap-2">
        <KeyRound size={16} className="text-amber-400" />
        <h3 className="text-xs font-bold uppercase tracking-[0.2em] text-amber-400">
          Account recovery
        </h3>
      </div>
      <p className="mt-2 text-sm text-text-muted">
        Restore access for locked-out users. Generate one-time credentials or set a permanent password.
      </p>

      {auth ? (
        <div className="mt-4 flex flex-wrap gap-2">
          {(auth.login_methods ?? []).map((method) => (
            <MethodBadge key={method} label={METHOD_LABELS[method] ?? method} />
          ))}
          {auth.has_password ? (
            <MethodBadge label={`Password set ${auth.password_set_at ? "✓" : ""}`} />
          ) : (
            <MethodBadge label="No password" />
          )}
        </div>
      ) : null}

      {success ? (
        <p className="mt-4 rounded-lg border border-emerald-500/30 bg-emerald-500/10 px-3 py-2 text-sm text-emerald-300">
          {success}
        </p>
      ) : null}
      {error ? (
        <p className="mt-4 rounded-lg border border-red-500/30 bg-red-500/10 px-3 py-2 text-sm text-red-300">
          {error}
        </p>
      ) : null}

      {(issuedPassword && shareHandles.length > 0) || tempAccess ? (
        <div className="mt-4 rounded-xl border border-primary/30 bg-primary/10 p-4">
          <p className="text-sm font-semibold text-text-primary">
            {tempAccess ? "One-time recovery credentials" : "Share these login credentials"}
          </p>
          <dl className="mt-3 space-y-2 text-sm">
            {tempAccess ? (
              <div>
                <dt className="text-text-muted">Username</dt>
                <dd className="font-mono text-primary">@{tempAccess.alias}</dd>
              </div>
            ) : (
              <div>
                <dt className="text-text-muted">Login with</dt>
                <dd className="font-mono text-primary">{shareHandles.join(" or ")}</dd>
              </div>
            )}
            <div>
              <dt className="text-text-muted">Password</dt>
              <dd className="font-mono text-text-primary">{issuedPassword}</dd>
            </div>
            {profile.email ? (
              <div>
                <dt className="text-text-muted">Or email</dt>
                <dd className="font-mono text-text-secondary">{profile.email}</dd>
              </div>
            ) : null}
          </dl>
          {loginHint ? <p className="mt-3 text-xs text-text-muted">{loginHint}</p> : null}
          {tempAccess ? (
            <button
              type="button"
              onClick={() => {
                setTempAccess(null);
                setIssuedPassword(null);
                setLoginHint(null);
                clearStoredTempAccess(userId);
              }}
              className="mt-3 text-xs font-medium text-text-muted underline-offset-2 hover:text-text-primary hover:underline"
            >
              Dismiss credentials
            </button>
          ) : null}
        </div>
      ) : null}

      <div className="mt-6 grid gap-6 lg:grid-cols-2">
        <div className="space-y-3 rounded-xl border border-primary/30 bg-surface p-4">
          <p className="text-sm font-semibold text-text-primary">Generate temp login</p>
          <p className="text-xs text-text-muted">
            Creates a random @alias and password for one-time use. User should fix sign-in in Settings after logging in.
          </p>
          <button
            type="button"
            onClick={() => void generateTempAccess()}
            disabled={busy === "temp"}
            className="inline-flex h-9 items-center gap-2 rounded-lg bg-primary px-4 text-sm font-semibold text-black disabled:opacity-60"
          >
            {busy === "temp" ? (
              <Loader2 size={14} className="animate-spin" />
            ) : (
              <Sparkles size={14} />
            )}
            Generate one-time access
          </button>
        </div>

        <form onSubmit={setPassword} className="space-y-3 rounded-xl border border-border-soft bg-surface p-4">
          <p className="text-sm font-semibold text-text-primary">Set password</p>
          <input
            type="password"
            value={newPassword}
            onChange={(e) => setNewPassword(e.target.value)}
            placeholder="New password (min 8 chars)"
            className="w-full rounded-lg border border-border-soft bg-surface-muted px-3 py-2 text-sm"
            autoComplete="new-password"
          />
          <button
            type="submit"
            disabled={busy === "password"}
            className="inline-flex h-9 items-center gap-2 rounded-lg border border-border-soft px-4 text-sm font-medium disabled:opacity-60"
          >
            {busy === "password" ? <Loader2 size={14} className="animate-spin" /> : <KeyRound size={14} />}
            Set password
          </button>
        </form>

        <div className="space-y-3 rounded-xl border border-border-soft bg-surface p-4 lg:col-span-2">
          <p className="text-sm font-semibold text-text-primary">Send reset email</p>
          <p className="text-xs text-text-muted">
            {profile.email
              ? `Sends a reset link to ${profile.email}.`
              : "Add an email below first — self-service reset needs an inbox."}
          </p>
          <button
            type="button"
            onClick={() => void sendReset()}
            disabled={busy === "reset" || !profile.email}
            className="inline-flex h-9 items-center gap-2 rounded-lg border border-border-soft px-4 text-sm font-medium text-text-primary disabled:opacity-50"
          >
            {busy === "reset" ? <Loader2 size={14} className="animate-spin" /> : <Mail size={14} />}
            Email reset link
          </button>
        </div>
      </div>

      <form onSubmit={saveIdentity} className="mt-6 space-y-3 rounded-xl border border-border-soft bg-surface p-4">
        <p className="text-sm font-semibold text-text-primary">Update identity</p>
        <div className="grid gap-3 sm:grid-cols-3">
          <label className="block text-xs text-text-muted">
            <span className="mb-1 flex items-center gap-1"><UserRound size={12} /> Username</span>
            <input
              value={username}
              onChange={(e) => setUsername(e.target.value)}
              placeholder="naenae_nate"
              className="w-full rounded-lg border border-border-soft bg-surface-muted px-3 py-2 text-sm"
            />
          </label>
          <label className="block text-xs text-text-muted">
            <span className="mb-1 flex items-center gap-1"><Mail size={12} /> Email</span>
            <input
              type="email"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              className="w-full rounded-lg border border-border-soft bg-surface-muted px-3 py-2 text-sm"
            />
          </label>
          <label className="block text-xs text-text-muted">
            <span className="mb-1 flex items-center gap-1"><Phone size={12} /> Phone</span>
            <input
              value={phone}
              onChange={(e) => setPhone(e.target.value)}
              placeholder="+15056298363"
              className="w-full rounded-lg border border-border-soft bg-surface-muted px-3 py-2 text-sm"
            />
          </label>
        </div>
        <button
          type="submit"
          disabled={busy === "identity"}
          className="inline-flex h-9 items-center gap-2 rounded-lg border border-border-soft px-4 text-sm font-medium"
        >
          {busy === "identity" ? <Loader2 size={14} className="animate-spin" /> : <Check size={14} />}
          Save identity
        </button>
      </form>

      <div className="mt-6 rounded-xl border border-border-soft bg-surface p-4">
        <p className="text-sm font-semibold text-text-primary">Username aliases</p>
        <p className="mt-1 text-xs text-text-muted">
          Backup @handles that log into this same account (useful when the user forgot their original username).
        </p>

        {activeAliases.length > 0 ? (
          <ul className="mt-3 space-y-2">
            {activeAliases.map((row) => (
              <li
                key={row.id}
                className="flex items-center justify-between rounded-lg border border-border-soft bg-surface-muted px-3 py-2 text-sm"
              >
                <span className="font-mono text-primary">
                  @{row.alias}
                  {row.one_time ? (
                    <span className="ml-2 text-[10px] uppercase text-amber-400">one-time</span>
                  ) : null}
                </span>
                <button
                  type="button"
                  onClick={() => void removeAlias(row.id)}
                  disabled={busy === `alias-${row.id}`}
                  className="text-text-muted hover:text-red-400"
                  aria-label={`Remove @${row.alias}`}
                >
                  {busy === `alias-${row.id}` ? (
                    <Loader2 size={14} className="animate-spin" />
                  ) : (
                    <X size={14} />
                  )}
                </button>
              </li>
            ))}
          </ul>
        ) : (
          <p className="mt-3 text-xs text-text-muted">No aliases yet.</p>
        )}

        <form onSubmit={addAlias} className="mt-3 flex gap-2">
          <input
            value={newAlias}
            onChange={(e) => setNewAlias(e.target.value)}
            placeholder="backup_handle"
            className="min-w-0 flex-1 rounded-lg border border-border-soft bg-surface-muted px-3 py-2 text-sm"
          />
          <button
            type="submit"
            disabled={busy === "alias"}
            className="inline-flex h-9 shrink-0 items-center gap-2 rounded-lg bg-primary px-4 text-sm font-semibold text-black disabled:opacity-60"
          >
            {busy === "alias" ? <Loader2 size={14} className="animate-spin" /> : <Link2 size={14} />}
            Add alias
          </button>
        </form>
      </div>
    </section>
  );
}
