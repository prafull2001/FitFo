"use client";

import { useEffect, useState } from "react";
import { Loader2, Sparkles } from "lucide-react";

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
  const [busy, setBusy] = useState(false);
  const [tempAccess, setTempAccess] = useState<TempAccess | null>(null);

  useEffect(() => {
    const stored = readStoredTempAccess(userId);
    if (stored) setTempAccess(stored);
  }, [userId]);

  const generateTempAccess = async () => {
    setBusy(true);
    setError(null);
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
      setBusy(false);
    }
  };

  return (
    <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
      <div className="min-w-0">
        <button
          type="button"
          onClick={() => void generateTempAccess()}
          disabled={busy}
          className="inline-flex h-9 items-center gap-2 rounded-lg bg-primary px-4 text-sm font-semibold text-black disabled:opacity-60"
        >
          {busy ? <Loader2 size={14} className="animate-spin" /> : <Sparkles size={14} />}
          Generate temp login
        </button>
        {error ? <p className="mt-2 text-sm text-red-400">{error}</p> : null}
      </div>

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
          <button
            type="button"
            onClick={() => {
              setTempAccess(null);
              clearStoredTempAccess(userId);
            }}
            className="mt-2 text-xs text-text-muted hover:text-text-primary"
          >
            Dismiss
          </button>
        </div>
      ) : null}
    </div>
  );
}
