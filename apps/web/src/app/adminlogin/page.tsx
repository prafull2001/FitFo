"use client";

import { useCallback, useState, type FormEvent } from "react";

type MagicLinkResponse = {
  url: string;
  expiresAt: string;
};

function formatExpiry(iso: string): string {
  try {
    return new Intl.DateTimeFormat(undefined, {
      dateStyle: "medium",
      timeStyle: "short",
    }).format(new Date(iso));
  } catch {
    return iso;
  }
}

export default function AdminLoginPage() {
  const [password, setPassword] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [link, setLink] = useState<MagicLinkResponse | null>(null);
  const [copied, setCopied] = useState(false);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (!password || loading) return;
    setLoading(true);
    setError(null);
    setCopied(false);
    try {
      const res = await fetch("/api/admin/magic-link", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ password }),
        cache: "no-store",
      });
      if (!res.ok) {
        const body = await res.json().catch(() => ({}));
        throw new Error(body.detail || "Invalid admin password.");
      }
      const body = (await res.json()) as MagicLinkResponse;
      setLink(body);
      setPassword("");
    } catch (err) {
      setLink(null);
      setError(err instanceof Error ? err.message : "Request failed.");
    } finally {
      setLoading(false);
    }
  };

  const copyLink = useCallback(async () => {
    if (!link?.url) return;
    try {
      await navigator.clipboard.writeText(link.url);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 2000);
    } catch {
      setError("Could not copy to clipboard.");
    }
  }, [link?.url]);

  return (
    <main className="flex min-h-dvh items-center justify-center bg-bg px-6">
      <div className="w-full max-w-md rounded-2xl border border-border-soft bg-surface p-7 shadow-2xl shadow-black/40">
        <p className="text-xs font-semibold uppercase tracking-[0.2em] text-primary">
          Fitfo admin
        </p>
        <h1
          className="mt-2 text-2xl font-bold text-text-primary"
          style={{ fontFamily: "var(--font-display)" }}
        >
          Dashboard access link
        </h1>
        <p className="mt-2 text-sm text-text-secondary">
          Enter the admin password to generate a one-hour access link. The link
          rotates on the hour and does not require typing a password again.
        </p>

        {!link ? (
          <form onSubmit={submit} className="mt-5">
            <input
              type="password"
              autoFocus
              autoComplete="current-password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              placeholder="Password"
              className="w-full rounded-xl border border-border-soft bg-surface-muted px-4 py-3 text-text-primary outline-none transition focus:border-primary"
            />
            {error ? <p className="mt-2 text-sm text-red-400">{error}</p> : null}
            <button
              type="submit"
              disabled={loading || !password}
              className="mt-4 w-full rounded-xl bg-primary px-4 py-3 font-semibold text-black transition hover:bg-primary-bright disabled:opacity-60"
            >
              {loading ? "Generating…" : "Generate link"}
            </button>
          </form>
        ) : (
          <div className="mt-5 space-y-4">
            <div>
              <p className="text-xs font-semibold uppercase tracking-[0.15em] text-text-muted">
                Valid until
              </p>
              <p className="mt-1 text-sm text-text-primary">
                {formatExpiry(link.expiresAt)} (rotates every hour)
              </p>
            </div>
            <div>
              <p className="text-xs font-semibold uppercase tracking-[0.15em] text-text-muted">
                Access link
              </p>
              <input
                readOnly
                value={link.url}
                className="mt-1 w-full rounded-xl border border-border-soft bg-surface-muted px-3 py-2.5 text-xs text-text-secondary outline-none"
                onFocus={(e) => e.target.select()}
              />
            </div>
            <div className="flex flex-col gap-2 sm:flex-row">
              <button
                type="button"
                onClick={copyLink}
                className="flex-1 rounded-xl border border-border-soft px-4 py-3 text-sm font-semibold text-text-primary transition hover:border-primary"
              >
                {copied ? "Copied" : "Copy link"}
              </button>
              <a
                href={link.url}
                className="flex-1 rounded-xl bg-primary px-4 py-3 text-center text-sm font-semibold text-black transition hover:bg-primary-bright"
              >
                Open admin
              </a>
            </div>
            <button
              type="button"
              onClick={() => {
                setLink(null);
                setError(null);
                setCopied(false);
              }}
              className="w-full text-sm text-text-muted transition hover:text-text-secondary"
            >
              Generate a new link
            </button>
          </div>
        )}
      </div>
    </main>
  );
}
