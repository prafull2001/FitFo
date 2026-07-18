"use client";

import { useEffect, useState } from "react";
import {
  Loader2,
  Mail,
  Phone,
  Plus,
  Save,
  Trash2,
  UserRound,
} from "lucide-react";

import {
  recoveryApi,
  type AuthSummary,
  type LoginCredential,
  type UsernameAlias,
} from "@/components/admin/AccountRecoveryPanel";

const METHOD_LABELS: Record<string, string> = {
  phone_otp: "Phone OTP",
  apple: "Apple",
  google: "Google",
  username_password: "Username + password",
  email_password: "Email + password",
};

function formatDateTime(iso: string | null | undefined): string {
  if (!iso) return "—";
  const d = new Date(iso);
  return Number.isNaN(d.getTime())
    ? "—"
    : d.toLocaleString(undefined, {
        month: "short",
        day: "numeric",
        year: "numeric",
        hour: "numeric",
        minute: "2-digit",
      });
}

function MethodBadge({ label, active }: { label: string; active: boolean }) {
  return (
    <span
      className={`inline-flex rounded-full border px-2.5 py-0.5 text-[11px] font-semibold ${
        active
          ? "border-emerald-500/30 bg-emerald-500/10 text-emerald-300"
          : "border-border-soft bg-surface-muted text-text-muted"
      }`}
    >
      {label}
    </span>
  );
}

export function SignInMethodsPanel({
  userId,
  profile,
  auth,
  usernameAliases = [],
  loginCredentials = [],
  credentialsLimit = 5,
  onUpdated,
}: {
  userId: string;
  profile: {
    username: string | null;
    email: string | null;
    phone: string | null;
    apple_user_id: string | null;
    google_user_id?: string | null;
  };
  auth?: AuthSummary;
  usernameAliases?: UsernameAlias[];
  loginCredentials?: LoginCredential[];
  credentialsLimit?: number;
  onUpdated: () => void;
}) {
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [busy, setBusy] = useState<
    "identity" | "alias" | "remove-alias" | "remove-credential" | null
  >(null);
  const [busyAliasId, setBusyAliasId] = useState<string | null>(null);
  const [busyCredentialId, setBusyCredentialId] = useState<string | null>(null);

  const [username, setUsername] = useState(profile.username ?? "");
  const [email, setEmail] = useState(profile.email ?? "");
  const [phone, setPhone] = useState(profile.phone ?? "");
  const [newAlias, setNewAlias] = useState("");

  useEffect(() => {
    setUsername(profile.username ?? "");
    setEmail(profile.email ?? "");
    setPhone(profile.phone ?? "");
  }, [profile.username, profile.email, profile.phone, userId]);

  const loginMethods = auth?.login_methods ?? [];
  const activeAliases = usernameAliases.filter((alias) => !alias.consumed);
  const activeCredentials = loginCredentials.filter((cred) => !cred.consumed);

  const saveIdentity = async () => {
    setBusy("identity");
    setError(null);
    setNotice(null);
    const payload: Record<string, string> = { user_id: userId };
    const cleanUsername = username.trim().replace(/^@/, "").toLowerCase();
    const cleanEmail = email.trim();
    const cleanPhone = phone.trim();

    if (cleanUsername !== (profile.username ?? "").trim().toLowerCase()) {
      payload.username = cleanUsername;
    }
    if (cleanEmail !== (profile.email ?? "").trim()) {
      payload.email = cleanEmail;
    }
    if (cleanPhone !== (profile.phone ?? "").trim()) {
      payload.phone = cleanPhone;
    }

    if (Object.keys(payload).length === 1) {
      setNotice("No identity changes to save.");
      setBusy(null);
      return;
    }

    try {
      await recoveryApi("identity", userId, {
        method: "PATCH",
        body: JSON.stringify(payload),
      });
      setNotice("Identity updated.");
      onUpdated();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not update identity.");
    } finally {
      setBusy(null);
    }
  };

  const addAlias = async () => {
    setBusy("alias");
    setError(null);
    setNotice(null);
    try {
      const payload: Record<string, string> = { user_id: userId };
      const clean = newAlias.trim().replace(/^@/, "").toLowerCase();
      if (clean) payload.alias = clean;
      await recoveryApi("add-alias", userId, {
        method: "POST",
        body: JSON.stringify(payload),
      });
      setNewAlias("");
      setNotice(clean ? `Added alias @${clean}.` : "Added recovery alias.");
      onUpdated();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not add alias.");
    } finally {
      setBusy(null);
    }
  };

  const removeAlias = async (aliasId: string) => {
    setBusy("remove-alias");
    setBusyAliasId(aliasId);
    setError(null);
    setNotice(null);
    try {
      await recoveryApi("remove-alias", userId, {
        method: "POST",
        body: JSON.stringify({ user_id: userId, alias_id: aliasId }),
      });
      setNotice("Alias removed.");
      onUpdated();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not remove alias.");
    } finally {
      setBusy(null);
      setBusyAliasId(null);
    }
  };

  const removeCredential = async (credentialId: string) => {
    setBusy("remove-credential");
    setBusyCredentialId(credentialId);
    setError(null);
    setNotice(null);
    try {
      await recoveryApi("remove-login-credential", userId, {
        method: "POST",
        body: JSON.stringify({ user_id: userId, credential_id: credentialId }),
      });
      setNotice("Login credential removed.");
      onUpdated();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not remove credential.");
    } finally {
      setBusy(null);
      setBusyCredentialId(null);
    }
  };

  return (
    <div className="flex flex-col gap-5">
      <div>
        <p className="text-sm text-text-muted">
          Active sign-in methods on this account. Edit identity fields, manage
          recovery aliases, or remove extra login emails below.
        </p>
        <div className="mt-3 flex flex-wrap gap-2">
          {Object.entries(METHOD_LABELS).map(([key, label]) => (
            <MethodBadge
              key={key}
              label={label}
              active={loginMethods.includes(key)}
            />
          ))}
        </div>
        {auth?.has_password ? (
          <p className="mt-2 text-xs text-text-muted">
            Password set {formatDateTime(auth.password_set_at)}
            {auth.password_reset_at
              ? ` · last reset ${formatDateTime(auth.password_reset_at)}`
              : null}
          </p>
        ) : (
          <p className="mt-2 text-xs text-text-muted">No password set yet.</p>
        )}
      </div>

      <div className="grid gap-3 sm:grid-cols-2">
        <div className="rounded-lg border border-border-soft bg-surface-muted/40 p-3">
          <div className="flex items-center gap-2 text-xs font-semibold uppercase tracking-wide text-text-muted">
            <Phone size={14} />
            Phone OTP
          </div>
          <p className="mt-2 text-sm text-text-primary">
            {profile.phone || "Not linked"}
          </p>
        </div>
        <div className="rounded-lg border border-border-soft bg-surface-muted/40 p-3">
          <div className="flex items-center gap-2 text-xs font-semibold uppercase tracking-wide text-text-muted">
            <Mail size={14} />
            Apple / Google
          </div>
          <p className="mt-2 break-all font-mono text-xs text-text-secondary">
            {profile.apple_user_id ? `Apple: ${profile.apple_user_id}` : "Apple: not linked"}
          </p>
          <p className="mt-1 break-all font-mono text-xs text-text-secondary">
            {profile.google_user_id
              ? `Google: ${profile.google_user_id}`
              : "Google: not linked"}
          </p>
        </div>
      </div>

      <div className="rounded-lg border border-border-soft bg-surface px-4 py-4">
        <div className="flex items-center gap-2 text-xs font-bold uppercase tracking-[0.18em] text-primary">
          <UserRound size={14} />
          Identity
        </div>
        <div className="mt-3 grid gap-3 sm:grid-cols-3">
          <label className="text-xs font-semibold uppercase tracking-wide text-text-muted">
            Username
            <input
              value={username}
              onChange={(e) => setUsername(e.target.value)}
              placeholder="@username"
              className="mt-1 h-9 w-full rounded-lg border border-border-soft bg-surface-muted px-3 text-sm text-text-primary outline-none focus:border-primary/40"
            />
          </label>
          <label className="text-xs font-semibold uppercase tracking-wide text-text-muted">
            Email
            <input
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              placeholder="email@example.com"
              className="mt-1 h-9 w-full rounded-lg border border-border-soft bg-surface-muted px-3 text-sm text-text-primary outline-none focus:border-primary/40"
            />
          </label>
          <label className="text-xs font-semibold uppercase tracking-wide text-text-muted">
            Phone
            <input
              value={phone}
              onChange={(e) => setPhone(e.target.value)}
              placeholder="+1…"
              className="mt-1 h-9 w-full rounded-lg border border-border-soft bg-surface-muted px-3 text-sm text-text-primary outline-none focus:border-primary/40"
            />
          </label>
        </div>
        <button
          type="button"
          onClick={() => void saveIdentity()}
          disabled={busy !== null}
          className="mt-3 inline-flex h-9 items-center gap-2 rounded-lg border border-border-soft bg-surface-muted px-4 text-sm font-semibold text-text-primary disabled:opacity-60"
        >
          {busy === "identity" ? (
            <Loader2 size={14} className="animate-spin" />
          ) : (
            <Save size={14} />
          )}
          Save identity
        </button>
      </div>

      <div className="rounded-lg border border-border-soft bg-surface px-4 py-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <p className="text-xs font-bold uppercase tracking-[0.18em] text-primary">
            Username aliases
          </p>
          <span className="text-xs text-text-muted">
            {activeAliases.length} active
          </span>
        </div>
        {activeAliases.length > 0 ? (
          <ul className="mt-3 space-y-2">
            {activeAliases.map((alias) => (
              <li
                key={alias.id}
                className="flex items-center justify-between gap-3 rounded-lg border border-border-soft bg-surface-muted/40 px-3 py-2"
              >
                <div className="min-w-0">
                  <p className="font-mono text-sm text-text-primary">@{alias.alias}</p>
                  <p className="text-[11px] text-text-muted">
                    {alias.one_time ? "One-time" : "Permanent"}
                    {alias.created_by_admin ? " · admin" : ""}
                    {alias.created_at ? ` · ${formatDateTime(alias.created_at)}` : ""}
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => void removeAlias(alias.id)}
                  disabled={busy !== null}
                  className="inline-flex h-8 items-center gap-1 rounded-lg border border-red-500/30 px-2.5 text-xs font-semibold text-red-300 disabled:opacity-60"
                >
                  {busyAliasId === alias.id ? (
                    <Loader2 size={12} className="animate-spin" />
                  ) : (
                    <Trash2 size={12} />
                  )}
                  Remove
                </button>
              </li>
            ))}
          </ul>
        ) : (
          <p className="mt-3 text-sm text-text-muted">No active aliases.</p>
        )}
        <div className="mt-3 flex flex-wrap items-end gap-2">
          <label className="min-w-[12rem] flex-1 text-xs font-semibold uppercase tracking-wide text-text-muted">
            Add alias
            <input
              value={newAlias}
              onChange={(e) => setNewAlias(e.target.value)}
              placeholder="Leave blank for auto rcvr_…"
              className="mt-1 h-9 w-full rounded-lg border border-border-soft bg-surface-muted px-3 text-sm text-text-primary outline-none focus:border-primary/40"
            />
          </label>
          <button
            type="button"
            onClick={() => void addAlias()}
            disabled={busy !== null}
            className="inline-flex h-9 items-center gap-2 rounded-lg bg-primary px-4 text-sm font-semibold text-black disabled:opacity-60"
          >
            {busy === "alias" ? (
              <Loader2 size={14} className="animate-spin" />
            ) : (
              <Plus size={14} />
            )}
            Add alias
          </button>
        </div>
      </div>

      <div className="rounded-lg border border-border-soft bg-surface px-4 py-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <p className="text-xs font-bold uppercase tracking-[0.18em] text-primary">
            Extra login emails
          </p>
          <span className="text-xs text-text-muted">
            {activeCredentials.length}/{credentialsLimit}
          </span>
        </div>
        {activeCredentials.length > 0 ? (
          <ul className="mt-3 space-y-2">
            {activeCredentials.map((cred) => (
              <li
                key={cred.id}
                className="flex items-center justify-between gap-3 rounded-lg border border-border-soft bg-surface-muted/40 px-3 py-2"
              >
                <div className="min-w-0">
                  <p className="truncate text-sm text-text-primary">{cred.email}</p>
                  <p className="text-[11px] text-text-muted">
                    {cred.one_time ? "One-time" : "Permanent"}
                    {cred.created_by_admin ? " · admin" : ""}
                    {cred.created_at ? ` · ${formatDateTime(cred.created_at)}` : ""}
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => void removeCredential(cred.id)}
                  disabled={busy !== null}
                  className="inline-flex h-8 items-center gap-1 rounded-lg border border-red-500/30 px-2.5 text-xs font-semibold text-red-300 disabled:opacity-60"
                >
                  {busyCredentialId === cred.id ? (
                    <Loader2 size={12} className="animate-spin" />
                  ) : (
                    <Trash2 size={12} />
                  )}
                  Remove
                </button>
              </li>
            ))}
          </ul>
        ) : (
          <p className="mt-3 text-sm text-text-muted">No extra login emails.</p>
        )}
      </div>

      {notice ? <p className="text-sm text-emerald-400">{notice}</p> : null}
      {error ? <p className="text-sm text-red-400">{error}</p> : null}
    </div>
  );
}
