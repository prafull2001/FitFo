"use client";

import { useState } from "react";
import { Loader2, ShieldCheck } from "lucide-react";

import { AdminConfirmModal } from "@/components/admin/AdminConfirmModal";

type GrantKind = "pass" | "bonus";

type GrantProResult = {
  username?: string | null;
  granted_kind?: string;
  granted_days?: number;
  already_had_pass?: boolean;
  pro_access?: { has_fitfo_pro_access?: boolean; has_creator_pass?: boolean };
};

async function grantPro(body: {
  username?: string;
  user_id?: string;
  kind: GrantKind;
  days?: number;
}): Promise<GrantProResult> {
  const res = await fetch("/api/admin/users/subscription/grant-pro", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
  const payload = await res.json().catch(() => ({ detail: `HTTP ${res.status}` }));
  if (!res.ok) {
    const detail =
      typeof payload.detail === "string" ? payload.detail : `HTTP ${res.status}`;
    throw new Error(detail);
  }
  return payload as GrantProResult;
}

function normalizeUsername(raw: string) {
  return raw.trim().replace(/^@+/, "").toLowerCase();
}

export function GiveProByUsernamePanel({
  onGranted,
}: {
  onGranted?: () => void;
}) {
  const [username, setUsername] = useState("");
  const [kind, setKind] = useState<GrantKind>("pass");
  const [days, setDays] = useState(30);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [success, setSuccess] = useState<string | null>(null);
  const [confirmOpen, setConfirmOpen] = useState(false);

  const clean = normalizeUsername(username);
  const canSubmit = clean.length > 0 && !busy;

  const runGrant = async () => {
    setBusy(true);
    setError(null);
    setSuccess(null);
    try {
      const data = await grantPro({
        username: clean,
        kind,
        days: kind === "bonus" ? days : undefined,
      });
      const handle = data.username || clean;
      if (kind === "pass") {
        setSuccess(
          data.already_had_pass
            ? `@${handle} already has permanent FitFo Pro.`
            : `Gave permanent FitFo Pro to @${handle}.`,
        );
      } else {
        setSuccess(`Granted ${data.granted_days ?? days} days of Pro to @${handle}.`);
      }
      setUsername("");
      onGranted?.();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Grant failed.");
    } finally {
      setBusy(false);
      setConfirmOpen(false);
    }
  };

  return (
    <section className="rounded-lg border border-border bg-surface p-4">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
        <div className="min-w-0 flex-1">
          <h3 className="text-xs font-bold uppercase tracking-[0.2em] text-primary">
            Give FitFo Pro
          </h3>
          <p className="mt-1 text-sm text-text-muted">
            Look up a user by @username and grant Pro without opening their profile.
          </p>
          <div className="mt-3 flex flex-col gap-2 sm:flex-row sm:items-center">
            <label className="block w-full sm:max-w-xs">
              <span className="sr-only">Username</span>
              <input
                type="text"
                value={username}
                onChange={(e) => {
                  setUsername(e.target.value);
                  setError(null);
                  setSuccess(null);
                }}
                onKeyDown={(e) => {
                  if (e.key === "Enter" && canSubmit) setConfirmOpen(true);
                }}
                placeholder="@username"
                autoComplete="off"
                spellCheck={false}
                className="h-10 w-full rounded-lg border border-border bg-background px-3 text-sm text-text-primary outline-none placeholder:text-text-muted focus:border-primary-bright"
              />
            </label>
            <div className="flex flex-wrap items-center gap-2">
              <select
                value={kind}
                onChange={(e) => setKind(e.target.value as GrantKind)}
                className="h-10 rounded-lg border border-border bg-background px-3 text-sm text-text-primary"
              >
                <option value="pass">Permanent Pro</option>
                <option value="bonus">Timed Pro days</option>
              </select>
              {kind === "bonus" ? (
                <input
                  type="number"
                  min={1}
                  max={3650}
                  value={days}
                  onChange={(e) => setDays(Number(e.target.value) || 30)}
                  className="h-10 w-20 rounded-lg border border-border bg-background px-2 text-sm"
                  aria-label="Days of Pro"
                />
              ) : null}
              <button
                type="button"
                disabled={!canSubmit}
                onClick={() => setConfirmOpen(true)}
                className="inline-flex h-10 items-center gap-2 rounded-lg bg-primary px-4 text-sm font-semibold text-black disabled:opacity-50"
              >
                {busy ? (
                  <Loader2 size={14} className="animate-spin" />
                ) : (
                  <ShieldCheck size={14} />
                )}
                Give Pro
              </button>
            </div>
          </div>
          {error ? <p className="mt-2 text-sm text-red-400">{error}</p> : null}
          {success ? <p className="mt-2 text-sm text-emerald-400">{success}</p> : null}
        </div>
      </div>

      <AdminConfirmModal
        open={confirmOpen}
        title="Give FitFo Pro?"
        confirmLabel={kind === "pass" ? "Give permanent Pro" : "Grant days"}
        busy={busy}
        onCancel={() => !busy && setConfirmOpen(false)}
        onConfirm={() => void runGrant()}
      >
        {kind === "pass" ? (
          <p>
            Grant permanent FitFo Pro (creator pass) to{" "}
            <span className="font-semibold text-text-primary">@{clean}</span>?
          </p>
        ) : (
          <p>
            Grant{" "}
            <span className="font-semibold text-text-primary">{days} days</span> of
            Pro to{" "}
            <span className="font-semibold text-text-primary">@{clean}</span>?
          </p>
        )}
      </AdminConfirmModal>
    </section>
  );
}

export async function grantPermanentProByUsername(username: string) {
  return grantPro({ username: normalizeUsername(username), kind: "pass" });
}

export async function grantPermanentProByUserId(userId: string) {
  return grantPro({ user_id: userId, kind: "pass" });
}
