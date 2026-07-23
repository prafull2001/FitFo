"use client";

import { useEffect, useState } from "react";
import { Check, Copy, KeyRound, Loader2, X } from "lucide-react";

import {
  issueClientAccessCode,
  type ClientAccessCodeResult,
  type CoachingTier,
  type CohortClient,
} from "@/lib/coachingApi";
import { clientLabel } from "./profileFormat";
import { CoachingTierPicker } from "../CoachingTierPicker";

function isPlaceholderEmail(email: string | null | undefined): boolean {
  const e = (email || "").trim().toLowerCase();
  return !e || e.includes("@import.fitfo");
}

export function InviteClientAccessModal({
  client,
  onClose,
  onEmailSaved,
}: {
  client: CohortClient;
  onClose: () => void;
  onEmailSaved?: (email: string) => void;
}) {
  const label = clientLabel(client);
  const needsEmail = isPlaceholderEmail(client.email);

  const [email, setEmail] = useState(needsEmail ? "" : (client.email || "").trim());
  const [result, setResult] = useState<ClientAccessCodeResult | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  // Which coaching flow the code opens once redeemed. Defaults to high tier.
  const [tier, setTier] = useState<CoachingTier>("high_tier");

  // Auto-mint when they already have a real email on file.
  useEffect(() => {
    if (needsEmail) return;
    let cancelled = false;
    setLoading(true);
    setError(null);
    void issueClientAccessCode(client.id, { tier })
      .then((res) => {
        if (!cancelled) setResult(res);
      })
      .catch((e) => {
        if (!cancelled) {
          setError(e instanceof Error ? e.message : "Could not create an access code.");
        }
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
    // Re-mint (retargeting the unclaimed code) when the coach flips the tier.
  }, [client.id, needsEmail, tier]);

  const generate = async () => {
    if (loading) return;
    const trimmed = email.trim();
    setLoading(true);
    setError(null);
    try {
      const res = await issueClientAccessCode(client.id, {
        email: trimmed || undefined,
        tier,
      });
      setResult(res);
      if (trimmed && onEmailSaved) onEmailSaved(trimmed);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not create an access code.");
    } finally {
      setLoading(false);
    }
  };

  const copyCode = async () => {
    const code = result?.claim_code_display || result?.claim_code;
    if (!code) return;
    try {
      await navigator.clipboard.writeText(code);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 2000);
    } catch {
      setError("Could not copy — select the code manually.");
    }
  };

  const displayCode = result?.claim_code_display || result?.claim_code;

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="invite-access-title"
    >
      <div className="w-full max-w-md overflow-hidden rounded-2xl border border-border-soft bg-bg shadow-2xl">
        <div className="flex items-start justify-between gap-3 border-b border-border-soft px-5 py-4">
          <div>
            <h2
              id="invite-access-title"
              className="text-[17px] font-semibold text-text-primary"
            >
              Invite to link account
            </h2>
            <p className="mt-0.5 text-[13px] text-text-secondary">
              Share an access code so {label} can join you in the FitFo app.
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="rounded-md p-1 text-text-muted transition hover:bg-surface-muted hover:text-text-primary"
            aria-label="Close"
          >
            <X size={18} />
          </button>
        </div>

        <div className="space-y-4 px-5 py-5">
          {error ? <p className="text-sm text-red-400">{error}</p> : null}

          <CoachingTierPicker value={tier} onChange={setTier} />

          {displayCode ? (
            <div className="rounded-xl border border-border-soft bg-surface px-4 py-4 text-center">
              <p className="text-[11px] font-bold uppercase tracking-wide text-text-muted">
                Access code
              </p>
              <button
                type="button"
                onClick={() => void copyCode()}
                className="mt-2 inline-flex items-center gap-2 font-mono text-[22px] font-bold tracking-[0.18em] text-text-primary transition hover:text-primary"
              >
                {displayCode}
                {copied ? (
                  <Check size={18} className="text-primary" />
                ) : (
                  <Copy size={18} className="text-text-muted" />
                )}
              </button>
              <p className="mt-3 text-[13px] leading-snug text-text-secondary">
                In the app: Community → Join with access code.
              </p>
              {result?.email_sent ? (
                <p className="mt-2 text-[12px] text-primary">
                  Also emailed to {result.email}.
                </p>
              ) : result?.email ? (
                <p className="mt-2 text-[12px] text-text-muted">
                  Couldn’t email {result.email} — share the code directly.
                </p>
              ) : null}
            </div>
          ) : null}

          {!displayCode ? (
            <>
              {needsEmail ? (
                <div>
                  <label className="mb-1 block text-[12.5px] font-medium text-text-secondary">
                    Their email <span className="text-text-muted">(optional)</span>
                  </label>
                  <input
                    type="email"
                    value={email}
                    onChange={(e) => setEmail(e.target.value)}
                    placeholder="client@email.com"
                    className="w-full rounded-xl border border-border-soft bg-surface px-3.5 py-2.5 text-[14px] text-text-primary outline-none placeholder:text-text-muted focus:border-primary/50"
                  />
                  <p className="mt-1.5 text-[12px] text-text-muted">
                    We’ll email the code when possible. You can always copy it instead.
                  </p>
                </div>
              ) : null}

              <button
                type="button"
                disabled={loading}
                onClick={() => void generate()}
                className="inline-flex w-full items-center justify-center gap-2 rounded-[10px] bg-primary px-4 py-2.5 text-sm font-bold text-black transition hover:bg-primary-bright disabled:opacity-60"
              >
                {loading ? (
                  <Loader2 size={16} className="animate-spin" />
                ) : (
                  <KeyRound size={16} />
                )}
                {loading ? "Creating code…" : "Create access code"}
              </button>
            </>
          ) : (
            <div className="flex flex-wrap gap-2">
              <button
                type="button"
                onClick={() => void copyCode()}
                className="inline-flex flex-1 items-center justify-center gap-2 rounded-[10px] bg-primary px-4 py-2.5 text-sm font-bold text-black transition hover:bg-primary-bright"
              >
                {copied ? <Check size={16} /> : <Copy size={16} />}
                {copied ? "Copied" : "Copy code"}
              </button>
              {needsEmail && !result?.email_sent ? (
                <button
                  type="button"
                  disabled={loading || !email.trim()}
                  onClick={() => void generate()}
                  className="inline-flex flex-1 items-center justify-center gap-2 rounded-[10px] border border-border-soft bg-surface-muted px-4 py-2.5 text-sm font-bold text-text-primary transition hover:border-primary/40 disabled:opacity-50"
                >
                  {loading ? <Loader2 size={16} className="animate-spin" /> : null}
                  Email code
                </button>
              ) : null}
            </div>
          )}

          {loading && !displayCode && !needsEmail ? (
            <div className="flex items-center justify-center gap-2 py-6 text-sm text-text-muted">
              <Loader2 size={16} className="animate-spin" />
              Creating access code…
            </div>
          ) : null}
        </div>
      </div>
    </div>
  );
}
