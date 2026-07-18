"use client";

import { useEffect, useState } from "react";
import { Copy, KeyRound, Loader2, Mail, Sparkles } from "lucide-react";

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

async function copyText(text: string): Promise<boolean> {
  if (typeof document !== "undefined") {
    const textArea = document.createElement("textarea");
    textArea.value = text;
    textArea.style.position = "fixed";
    textArea.style.left = "-9999px";
    document.body.appendChild(textArea);
    textArea.focus();
    textArea.select();
    try {
      if (document.execCommand("copy")) {
        document.body.removeChild(textArea);
        return true;
      }
    } catch {
      // fall through to clipboard API
    } finally {
      document.body.removeChild(textArea);
    }
  }
  if (!navigator.clipboard?.writeText) return false;
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    return false;
  }
}

export function tempCredentialsMessage(alias: string, password: string): string {
  return [
    "Yo, here's a temporary login credentials. I would recommend linking an email to your account in the app's settings.",
    "",
    `Username: @${alias}`,
    `Password: ${password}`,
  ].join("\n");
}

export async function recoveryApi<T>(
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

export function AccountRecoveryPanel({
  userId,
  profile,
  onUpdated,
}: {
  userId: string;
  profile: { email: string | null };
  onUpdated: () => void;
}) {
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [busy, setBusy] = useState<"temp" | "email" | "password" | "copy-email" | null>(
    null,
  );
  const [tempAccess, setTempAccess] = useState<TempAccess | null>(null);
  const [newPassword, setNewPassword] = useState("");

  useEffect(() => {
    const stored = readStoredTempAccess(userId);
    if (stored) setTempAccess(stored);
  }, [userId]);

  const hasEmail = Boolean(profile.email && profile.email.includes("@"));

  const generateTempAccess = async () => {
    setBusy("temp");
    setError(null);
    setNotice(null);
    try {
      const res = await recoveryApi<{
        temp_access?: TempAccess;
        login_hint?: string;
      }>("generate-temp-access", userId, { method: "POST" });
      const kit = res.temp_access;
      if (!kit) {
        throw new Error("No temp credentials returned.");
      }
      const withHint = { ...kit, login_hint: kit.login_hint ?? res.login_hint };
      setTempAccess(withHint);
      storeTempAccess(userId, withHint);
      onUpdated();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Request failed.");
    } finally {
      setBusy(null);
    }
  };

  const sendResetEmail = async () => {
    setBusy("email");
    setError(null);
    setNotice(null);
    try {
      const res = await recoveryApi<{ message?: string; email?: string }>(
        "send-password-reset",
        userId,
        { method: "POST" },
      );
      setNotice(res.message || `Reset link sent to ${res.email || profile.email}.`);
      onUpdated();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not send reset email.");
    } finally {
      setBusy(null);
    }
  };

  const setPassword = async () => {
    setBusy("password");
    setError(null);
    setNotice(null);
    if (newPassword.trim().length < 8) {
      setError("Password must be at least 8 characters.");
      setBusy(null);
      return;
    }
    try {
      await recoveryApi("set-password", userId, {
        method: "POST",
        body: JSON.stringify({ user_id: userId, password: newPassword.trim() }),
      });
      setNewPassword("");
      setNotice("Password updated. Share it with the user securely.");
      onUpdated();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not set password.");
    } finally {
      setBusy(null);
    }
  };

  const copyAndEmailTempCredentials = async () => {
    if (!tempAccess) return;
    setBusy("copy-email");
    setError(null);
    setNotice(null);
    const message = tempCredentialsMessage(tempAccess.alias, tempAccess.password);
    const copied = await copyText(message);
    const subject = "FitFo temporary login";
    const mailto = profile.email
      ? `mailto:${encodeURIComponent(profile.email)}?subject=${encodeURIComponent(subject)}&body=${encodeURIComponent(message)}`
      : `mailto:?subject=${encodeURIComponent(subject)}&body=${encodeURIComponent(message)}`;
    window.open(mailto, "_blank", "noopener,noreferrer");
    setNotice(
      copied
        ? profile.email
          ? "Message copied. Email draft opened — review and send."
          : "Message copied. Email draft opened — add the recipient and send."
        : profile.email
          ? "Email draft opened. Copy failed, so paste the credentials manually."
          : "Email draft opened. Copy failed — paste the credentials manually and add a recipient.",
    );
    setBusy(null);
  };

  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap gap-2">
        <button
          type="button"
          onClick={() => void generateTempAccess()}
          disabled={busy !== null}
          className="inline-flex h-9 items-center gap-2 rounded-lg bg-primary px-4 text-sm font-semibold text-black disabled:opacity-60"
        >
          {busy === "temp" ? (
            <Loader2 size={14} className="animate-spin" />
          ) : (
            <Sparkles size={14} />
          )}
          Generate temp login
        </button>
        <button
          type="button"
          onClick={() => void sendResetEmail()}
          disabled={busy !== null || !hasEmail}
          title={hasEmail ? undefined : "Account needs an email on file"}
          className="inline-flex h-9 items-center gap-2 rounded-lg border border-border-soft bg-surface-muted px-4 text-sm font-semibold text-text-primary disabled:opacity-60"
        >
          {busy === "email" ? (
            <Loader2 size={14} className="animate-spin" />
          ) : (
            <Mail size={14} />
          )}
          Email reset link
        </button>
      </div>

      <div className="flex flex-wrap items-end gap-2">
        <label className="min-w-[12rem] flex-1 text-xs font-semibold uppercase tracking-wide text-text-muted">
          Set password
          <input
            type="text"
            value={newPassword}
            onChange={(e) => setNewPassword(e.target.value)}
            placeholder="At least 8 characters"
            className="mt-1 h-9 w-full rounded-lg border border-border-soft bg-surface px-3 text-sm text-text-primary outline-none focus:border-primary/40"
          />
        </label>
        <button
          type="button"
          onClick={() => void setPassword()}
          disabled={busy !== null || newPassword.trim().length < 8}
          className="inline-flex h-9 items-center gap-2 rounded-lg border border-border-soft bg-surface-muted px-4 text-sm font-semibold text-text-primary disabled:opacity-60"
        >
          {busy === "password" ? (
            <Loader2 size={14} className="animate-spin" />
          ) : (
            <KeyRound size={14} />
          )}
          Save password
        </button>
      </div>

      {notice ? <p className="text-sm text-emerald-400">{notice}</p> : null}
      {error ? <p className="text-sm text-red-400">{error}</p> : null}

      {tempAccess ? (
        <div className="rounded-lg border border-border-soft bg-surface px-4 py-3 text-sm sm:max-w-md">
          <p className="font-mono text-primary">
            @{tempAccess.alias}
            <span className="mx-2 text-text-muted">/</span>
            <span className="text-text-primary">{tempAccess.password}</span>
          </p>
          {profile.email ? (
            <p className="mt-1 font-mono text-xs text-text-muted">or {profile.email}</p>
          ) : null}
          <div className="mt-3 flex flex-wrap gap-2">
            <button
              type="button"
              onClick={() => void copyAndEmailTempCredentials()}
              disabled={busy !== null}
              className="inline-flex h-8 items-center gap-2 rounded-lg bg-primary px-3 text-xs font-semibold text-black disabled:opacity-60"
            >
              {busy === "copy-email" ? (
                <Loader2 size={12} className="animate-spin" />
              ) : (
                <Copy size={12} />
              )}
              Copy &amp; email
            </button>
            <button
              type="button"
              onClick={() => {
                setTempAccess(null);
                clearStoredTempAccess(userId);
              }}
              className="inline-flex h-8 items-center rounded-lg border border-border-soft px-3 text-xs font-semibold text-text-muted hover:text-text-primary"
            >
              Dismiss
            </button>
          </div>
        </div>
      ) : null}
    </div>
  );
}
